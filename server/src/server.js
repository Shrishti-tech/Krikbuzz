const { randomUUID } = require("crypto");
const { getEnv } = require("./config/env");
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

async function start() {
  const env = getEnv();
  const distributed = env.RUNTIME_MODE === "distributed";
  if (distributed && !env.REDIS_URL) {
    throw new Error("REDIS_URL is required in distributed runtime mode; choose single-instance explicitly to run without Redis.");
  }
  await connectDatabase(env.MONGODB_URI);
  const instanceId = env.INSTANCE_ID || randomUUID();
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
  const webSocketServer = new MatchWebSocketServer(server);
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
  server.listen(env.PORT, () => {
    console.log(`Krikbuzz API listening on port ${env.PORT}`);
    console.log([
      `instance=${instanceId}`,
      "mongodb=connected",
      `runtime=${env.RUNTIME_MODE}`,
      `redis=${distributed ? (redisService.status().ready ? "connected" : "unavailable") : "disabled"}${distributed ? ` (TLS, prefix ${prefix})` : ""}`,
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
    webSocketServer.close();
    await simulator.stop();
    pushService.stop();
    await redisService?.close();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((error) => {
  // Mask any credentials that a connection error message might echo back.
  const detail = String(error.message || "").replace(/\/\/[^\s@/]*@/g, "//***@").slice(0, 200);
  console.error("Server startup failed:", error.name || "Error", error.code || "CHECK_CONFIGURATION", detail);
  // Open database or Redis handles would otherwise keep a failed process alive.
  process.exit(1);
});
