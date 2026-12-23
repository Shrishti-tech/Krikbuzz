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

async function start() {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);
  const app = createApp();
  await initializeDemoMatch();
  const server = http.createServer(app);
  const webSocketServer = new MatchWebSocketServer(server);
  app.locals.webSocketServer = webSocketServer;
  webSocketServer.startHeartbeat();
  const simulator = new MatchSimulator(webSocketServer);
  app.locals.matchRuntime = simulator;
  await InningsSummary.init();
  await predictionService.recoverUnsettledPredictions();
  await simulator.start();
  server.listen(env.PORT, () => {
    console.log(`Krikbuzz API listening on port ${env.PORT}`);
    commentaryService.recoverPendingCommentary(webSocketServer)
      .catch((error) => console.error("Commentary recovery failed:", error.message));
    inningsSummaryService.recoverCompletedInnings()
      .catch((error) => console.error("Innings summary recovery failed:", error.message));
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down gracefully`);
    webSocketServer.close();
    simulator.stop();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((error) => {
  console.error("Server startup failed:", error);
  process.exitCode = 1;
});
