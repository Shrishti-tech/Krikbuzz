const express = require("express");
const rateLimit = require("express-rate-limit");
const { signup, login, me } = require("../controllers/authController");
const { authenticate } = require("../middleware/auth");

const router = express.Router();
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many authentication attempts. Please try again later." }
});

const AUTH_LIMIT = { limit: 30, windowMs: 15 * 60 * 1000 };

// With the Redis runtime, the limit is shared by every API instance so a client cannot reset it
// by switching instances; the in-memory limiter remains for the Redis-less test app.
async function distributedAuthLimiter(req, res, next) {
  const limiter = req.app.locals.redisRateLimiter;
  if (!limiter) return authLimiter(req, res, next);
  try {
    const rate = await limiter.check("auth", req.ip || req.socket.remoteAddress || "unknown", AUTH_LIMIT);
    if (rate.allowed) return next();
    res.set("Retry-After", String(rate.retryAfterSeconds));
    return res.status(429).json({
      message: "Too many authentication attempts. Please try again later.",
      retryAfterSeconds: rate.retryAfterSeconds
    });
  } catch (cause) {
    console.error("Distributed authentication limit failed:", cause.code || cause.name || "ERROR");
    return res.status(503).json({ message: "Authentication is temporarily unavailable. Please try again." });
  }
}

router.post("/signup", distributedAuthLimiter, signup);
router.post("/login", distributedAuthLimiter, login);
router.get("/me", authenticate, me);

module.exports = router;
