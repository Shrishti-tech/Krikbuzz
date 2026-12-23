const { getEnv } = require("./config/env");
const { connectDatabase } = require("./config/db");
const { createApp } = require("./app");
const http = require("http");
const { MatchWebSocketServer } = require("./services/webSocketService");
const { MatchSimulator } = require("./services/simulatorService");
const { initializeDemoMatch } = require("./services/matchService");
const predictionService = require("./services/predictionService");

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
  await simulator.start();
  await predictionService.recoverUnsettledPredictions();
  server.listen(env.PORT, () => console.log(`Krikbuzz API listening on port ${env.PORT}`));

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
