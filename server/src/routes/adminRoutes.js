const express = require("express");
const { authenticate, authorize } = require("../middleware/auth");
const { aiService } = require("../services/aiService");

const router = express.Router();
router.get("/ai/status", authenticate, authorize("admin"), (req, res) => {
  res.json(aiService.status());
});

router.get("/redis/status", authenticate, authorize("admin"), async (req, res) => {
  try {
    const redis = req.app.locals.redisService;
    if (!redis) return res.status(503).json({ configured: false, ready: false });
    const verification = await redis.verifyCommands();
    res.json({
      ...redis.status(),
      ping: verification.ping,
      subscriberPing: verification.subscriberPing,
      setGetDelete: verification.setGetDelete,
      separateConnections: verification.separateConnections,
      simulator: req.app.locals.simulatorLeadership?.status() || { leader: false }
    });
  } catch (error) {
    console.error("Redis verification failed:", error.code || "REDIS_UNAVAILABLE");
    res.status(503).json({ configured: true, ready: false, ping: "FAILED" });
  }
});

module.exports = router;
