const express = require("express");
const { authenticate, authorize } = require("../middleware/auth");
const { aiService } = require("../services/aiService");
const mongoose = require("mongoose");
const Ball = require("../models/Ball");
const InningsSummary = require("../models/InningsSummary");
const asyncHandler = require("../utils/asyncHandler");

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

router.get("/operations", authenticate, authorize("admin"), asyncHandler(async (req, res) => {
  const memory = process.memoryUsage();
  const redis = req.app.locals.redisService;
  const clients = req.app.locals.webSocketServer?.clients;
  let commentaryReady = 0, commentaryFallback = 0, commentaryPending = 0;
  let summariesReady = 0, summariesFallback = 0, summariesPending = 0;
  if (mongoose.connection.readyState === 1) {
    [commentaryReady, commentaryFallback, commentaryPending, summariesReady, summariesFallback, summariesPending] = await Promise.all([
      Ball.countDocuments({ commentaryStatus: "ready" }),
      Ball.countDocuments({ commentaryStatus: "fallback" }),
      Ball.countDocuments({ commentaryStatus: "pending" }),
      InningsSummary.countDocuments({ status: "ready" }),
      InningsSummary.countDocuments({ status: "fallback" }),
      InningsSummary.countDocuments({ status: "pending" })
    ]);
  }
  const commentaryTotal = commentaryReady + commentaryFallback + commentaryPending;
  const aiStatus = aiService.status();
  aiStatus.commentaryCoverage = commentaryTotal ? Number(((commentaryReady / commentaryTotal) * 100).toFixed(2)) : 0;
  aiStatus.commentaryFallbackPercentage = commentaryTotal ? Number(((commentaryFallback / commentaryTotal) * 100).toFixed(2)) : 0;
  aiStatus.commentaryJobs = { ready: commentaryReady, fallback: commentaryFallback, pending: commentaryPending, total: commentaryTotal };
  aiStatus.summaryJobs = { ready: summariesReady, fallback: summariesFallback, pending: summariesPending };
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
    ai: aiStatus,
    push: { enabled: Boolean(req.app.locals.pushService?.config().enabled) }
  });
}));

module.exports = router;
