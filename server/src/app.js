const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { getEnv } = require("./config/env");
const authRoutes = require("./routes/authRoutes");
const matchRoutes = require("./routes/matchRoutes");
const predictionChatRoutes = require("./routes/predictionChatRoutes");
const adminRoutes = require("./routes/adminRoutes");
const pushRoutes = require("./routes/pushRoutes");
const { notFound, errorHandler } = require("./middleware/errorHandler");

function createApp() {
  const app = express();
  const env = getEnv();

  // Behind a hosting proxy req.ip would otherwise be the proxy address for every user.
  app.set("trust proxy", env.TRUST_PROXY);
  app.use(helmet());
  const origins = env.allowedOrigins;
  app.use(cors({
    origin(origin, callback) {
      if (!origin || origins.includes("*") || origins.includes(origin)) return callback(null, true);
      const error = new Error("Origin is not allowed");
      error.status = 403;
      return callback(error);
    }
  }));
  app.use(express.json({ limit: "10kb" }));

  app.get("/api/health", (req, res) => res.json({ status: "ok" }));
  app.use("/api/auth", authRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/push", pushRoutes);
  app.use("/api/matches", matchRoutes);
  app.use("/api/matches", predictionChatRoutes);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
