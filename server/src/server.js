const { getEnv } = require("./config/env");
const { connectDatabase } = require("./config/db");
const { createApp } = require("./app");

async function start() {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);
  const app = createApp();
  app.listen(env.PORT, () => console.log(`Krikbuzz API listening on port ${env.PORT}`));
}

start().catch((error) => {
  console.error("Server startup failed:", error);
  process.exitCode = 1;
});
