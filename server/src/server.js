const { getEnv } = require("./config/env");
const { connectDatabase } = require("./config/db");
const { createApp } = require("./app");
const http = require("http");
const { MatchWebSocketServer } = require("./services/webSocketService");
const { MatchSimulator } = require("./services/simulatorService");
const { initializeDemoMatch } = require("./services/matchService");

async function start() {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);
  const app = createApp();
  await initializeDemoMatch();
  const server = http.createServer(app);
  const webSocketServer = new MatchWebSocketServer(server);
  webSocketServer.startHeartbeat();
  const simulator = new MatchSimulator(webSocketServer);
  app.locals.matchRuntime = simulator;
  await simulator.start();
  server.listen(env.PORT, () => console.log(`Krikbuzz API listening on port ${env.PORT}`));
}

start().catch((error) => {
  console.error("Server startup failed:", error);
  process.exitCode = 1;
});
