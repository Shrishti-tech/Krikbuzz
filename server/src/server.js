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

async function start() {
  const env = getEnv();
  if (!env.REDIS_URL) throw new Error("REDIS_URL is required for the distributed server runtime.");
  await connectDatabase(env.MONGODB_URI);
  const redisService = new RedisService({ url: env.REDIS_URL });
  await redisService.connect();
  const leaseManager = new RedisLeaseManager(redisService.publisher);
  const rateLimiter = new RedisRateLimiter(redisService.publisher);
  aiService.setCoordinator(new RedisAiCoordinator(redisService.publisher, {
    rpm: env.AI_REQUESTS_PER_MINUTE,
    dailyReserve: env.AI_DAILY_RESERVE,
    maxConcurrency: env.AI_MAX_CONCURRENCY
  }));
  matchService.setDistributedLockManager(leaseManager);
  const app = createApp();
  await initializeDemoMatch();
  const server = http.createServer(app);
  const webSocketServer = new MatchWebSocketServer(server);
  await InningsSummary.init();
  await require("./models/RealtimeEvent").init();
  const eventBus = new RealtimeEventBus({ redisService, webSocketServer });
  await eventBus.start();
  app.locals.webSocketServer = webSocketServer;
  app.locals.eventBus = eventBus;
  app.locals.redisService = redisService;
  app.locals.redisRateLimiter = rateLimiter;
  webSocketServer.startHeartbeat();
  const leadership = new SimulatorLeadership(leaseManager, {
    onChange(isLeader) {
      if (!isLeader) return;
      setImmediate(() => {
        commentaryService.recoverPendingCommentary(eventBus)
          .catch((error) => console.error("Commentary recovery failed:", error.code || error.name || "ERROR"));
        inningsSummaryService.recoverCompletedInnings(eventBus)
          .catch((error) => console.error("Innings summary recovery failed:", error.code || error.name || "ERROR"));
      });
    }
  });
  const simulator = new MatchSimulator(eventBus, { leadership });
  app.locals.matchRuntime = simulator;
  app.locals.simulatorLeadership = leadership;
  await predictionService.recoverUnsettledPredictions();
  await simulator.start();
  server.listen(env.PORT, () => {
    console.log(`Krikbuzz API listening on port ${env.PORT}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down gracefully`);
    webSocketServer.close();
    await simulator.stop();
    await redisService.close();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((error) => {
  console.error("Server startup failed:", error.name || "Error", error.code || "CHECK_CONFIGURATION");
  process.exitCode = 1;
});
