const express = require("express");
const { authenticate, authorize } = require("../middleware/auth");
const { aiService } = require("../services/aiService");
const mongoose = require("mongoose");

const router = express.Router();
router.get("/ai/status", authenticate, authorize("admin"), (req, res) => {
  res.json(aiService.status());
});

router.get("/redis/status", authenticate, authorize("admin"), async (req, res) => {
  try {
    const redis = req.app.locals.redisService;
    if (!redis) return res.status(503).json({ configured: false, ready: false });
    const verification = redis.status().lastVerification || {};
    res.json({
      ...redis.status(),
      ping: verification.ping || "NOT_VERIFIED",
      subscriberPing: verification.subscriberPing || "NOT_VERIFIED",
      setGetDelete: Boolean(verification.setGetDelete),
      verificationAt: verification.verifiedAt || null,
      simulator: req.app.locals.simulatorLeadership?.status() || { leader: false }
    });
  } catch (error) {
    console.error("Redis status failed:", error.code || error.name || "ERROR");
    res.status(503).json({ configured: true, ready: false });
  }
});

router.post("/redis/verify", authenticate, authorize("admin"), async (req, res) => {
  try {
    const redis = req.app.locals.redisService;
    if (!redis) return res.status(503).json({ configured: false, ready: false });
    const verification = await redis.verifyCommands();
    res.json({ ...verification, verifiedAt: new Date().toISOString() });
  } catch (error) {
    console.error("Redis verification failed:", error.code || error.name || "ERROR");
    res.status(503).json({ configured: true, ready: false, ping: "FAILED" });
  }
});

router.get("/operations", authenticate, authorize("admin"), (req, res) => {
  const memory = process.memoryUsage();
  const redis = req.app.locals.redisService;
  const clients = req.app.locals.webSocketServer?.clients;
  res.json({
    instance: req.app.locals.runtimeInfo || { instanceId: "unknown" },
    uptimeSeconds: Math.floor(process.uptime()),
    memory: {
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      heapTotalBytes: memory.heapTotal
    },
    database: { connected: mongoose.connection.readyState === 1, readyState: mongoose.connection.readyState },
    websocket: { connectedClients: clients?.size || 0 },
    redis: redis?.status() || { configured: false, ready: false },
    simulator: req.app.locals.simulatorLeadership?.status() || {
      leader: req.app.locals.runtimeInfo?.mode === "single-instance",
      mode: req.app.locals.runtimeInfo?.mode || "unknown"
    },
    ai: aiService.status(),
    push: { enabled: Boolean(req.app.locals.pushService?.config().enabled) }
  });
});

module.exports = router;
