const { getEnv } = require("./config/env");

function failStartup(error) {
  // Mask any credentials that a connection error message might echo back.
  const detail = String(error.message || "").replace(/\/\/[^\s@/]*@/g, "//***@").slice(0, 300);
  console.error("Server startup failed:", error.name || "Error", error.code || "CHECK_CONFIGURATION", detail);
  // Open database or Redis handles would otherwise keep a failed process alive.
  process.exit(1);
}

// Validate configuration before loading services: some read it at module load,
// and an invalid value must end in a clear one-line message, not a stack trace.
try {
  getEnv();
} catch (error) {
  failStartup(error);
}

const { connectDatabase } = require("./config/db");
const { createApp } = require("./app");
const http = require("http");
const { MatchWebSocketServer } = require("./services/webSocketService");
const { MatchSimulator } = require("./services/simulatorService");
const { initializeDemoMatch } = require("./services/matchService");
const predictionService = require("./services/predictionService");
const commentaryService = require("./services/commentaryService");
const inningsSummaryService = require("./services/inningsSummaryService");
const InningsSummary = require("./models/InningsSummary");
const { RedisService } = require("./services/redisService");
const { RedisLeaseManager, RedisRateLimiter, RedisAiCoordinator } = require("./services/redisCoordinationService");
const { RealtimeEventBus } = require("./services/realtimeEventBus");
const { SimulatorLeadership } = require("./services/simulatorLeadership");
const matchService = require("./services/matchService");
const { aiService } = require("./services/aiService");
const { PushNotificationService } = require("./services/pushNotificationService");
const PushSubscription = require("./models/PushSubscription");
const PushNotificationJob = require("./models/PushNotificationJob");
const { resolveInstanceId } = require("./utils/instanceId");

async function start() {
  const env = getEnv();
  const distributed = env.RUNTIME_MODE === "distributed";
  if (distributed && !env.REDIS_URL) {
    throw new Error("REDIS_URL is required in distributed runtime mode; choose single-instance explicitly to run without Redis.");
  }
  await connectDatabase(env.MONGODB_URI);
  const instanceId = resolveInstanceId(env.INSTANCE_ID);
  const prefix = env.REDIS_KEY_PREFIX;
  let redisService = null;
  let leaseManager = null;
  let rateLimiter = null;
  if (distributed) {
    redisService = new RedisService({ url: env.REDIS_URL, prefix });
    await redisService.connect();
    leaseManager = new RedisLeaseManager(redisService.publisher, { prefix });
    rateLimiter = new RedisRateLimiter(redisService.publisher, { prefix });
    aiService.setCoordinator(new RedisAiCoordinator(redisService.publisher, {
      prefix,
      rpm: env.AI_REQUESTS_PER_MINUTE,
      dailyReserve: env.AI_DAILY_RESERVE,
      maxConcurrency: env.AI_MAX_CONCURRENCY
    }));
    matchService.setDistributedLockManager(leaseManager);
  } else {
    aiService.setCoordinator(null);
    matchService.setDistributedLockManager(null);
  }
  const app = createApp();
  await initializeDemoMatch();
  const server = http.createServer(app);
  const webSocketServer = new MatchWebSocketServer(server, { allowedOrigins: env.allowedOrigins });
  await InningsSummary.init();
  await require("./models/RealtimeEvent").init();
  await PushSubscription.init();
  await PushNotificationJob.init();
  const pushService = new PushNotificationService({ env });
  await pushService.start();
  const eventBus = new RealtimeEventBus({ redisService, webSocketServer, pushService, instanceId, prefix });
  await eventBus.start();
  app.locals.webSocketServer = webSocketServer;
  app.locals.eventBus = eventBus;
  app.locals.redisService = redisService;
  app.locals.redisRateLimiter = rateLimiter;
  app.locals.pushService = pushService;
  app.locals.runtimeInfo = { instanceId, mode: env.RUNTIME_MODE, startedAt: new Date().toISOString() };
  webSocketServer.startHeartbeat();
  const leadership = distributed
    ? new SimulatorLeadership(leaseManager, {
      instanceId,
      leaseMs: env.SIMULATOR_LEASE_MS,
      pollMs: env.SIMULATOR_LEADER_POLL_MS,
      onChange(isLeader, fence) {
        console.log(isLeader
          ? `Simulator leadership acquired by instance ${instanceId} (fence ${fence})`
          : `Simulator leadership released by instance ${instanceId}`);
        if (!isLeader) return;
        setImmediate(() => {
          commentaryService.recoverPendingCommentary(eventBus)
            .catch((error) => console.error("Commentary recovery failed:", error.code || error.name || "ERROR"));
          inningsSummaryService.recoverCompletedInnings(eventBus)
            .catch((error) => console.error("Innings summary recovery failed:", error.code || error.name || "ERROR"));
        });
      }
    })
    : null;
  const simulator = new MatchSimulator(eventBus, { leadership });
  app.locals.matchRuntime = simulator;
  app.locals.simulatorLeadership = leadership;
  await predictionService.recoverUnsettledPredictions();
  await simulator.start();
  if (env.NODE_ENV === "production") {
    if (!aiService.isConfigured()) console.warn("Production warning: GROQ_API_KEY is not set; AI features will use labelled fallbacks.");
    if (!pushService.config().enabled) console.warn("Production warning: VAPID keys are not set; wicket push notifications are disabled.");
  }
  server.listen(env.PORT, () => {
    console.log(`Krikbuzz API listening on port ${env.PORT} (${env.NODE_ENV})`);
    console.log([
      `instance=${instanceId}`,
      "mongodb=connected",
      `runtime=${env.RUNTIME_MODE}`,
      `redis=${distributed ? (redisService.status().ready ? "connected" : "unavailable") : "disabled"}${distributed ? ` (${env.REDIS_URL.startsWith("rediss:") ? "TLS" : "Railway private network"}, prefix ${prefix})` : ""}`,
      `groq=${aiService.isConfigured() ? `configured (${env.GROQ_MODEL})` : "not configured"}`,
      "websocket=/ws",
      `simulatorLeader=${leadership ? leadership.isLeader() : "single-instance"}`
    ].join(" | "));
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down gracefully`);
    // Hosting platforms send SIGTERM before a hard kill; never hang past this.
    setTimeout(() => process.exit(1), 10000).unref();
    try {
      webSocketServer.close();
      await simulator.stop();
      pushService.stop();
      await redisService?.close();
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeIdleConnections?.();
      });
      await require("mongoose").disconnect();
      process.exit(0);
    } catch (error) {
      console.error("Graceful shutdown failed:", error.code || error.name || "ERROR");
      process.exit(1);
    }
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(failStartup);
