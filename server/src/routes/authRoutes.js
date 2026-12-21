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

router.post("/signup", authLimiter, signup);
router.post("/login", authLimiter, login);
router.get("/me", authenticate, me);

module.exports = router;
