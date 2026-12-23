const jwt = require("jsonwebtoken");
const User = require("../models/User");
const asyncHandler = require("../utils/asyncHandler");
const { getEnv } = require("../config/env");

const authenticate = asyncHandler(async (req, res, next) => {
  const authorization = req.get("authorization");
  if (!authorization || !authorization.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication required." });
  }

  let payload;
  try {
    payload = jwt.verify(authorization.slice(7), getEnv().JWT_SECRET);
  } catch {
    return res.status(401).json({ message: "Invalid or expired token." });
  }

  const user = await User.findById(payload.sub);
  if (!user) return res.status(401).json({ message: "Authentication required." });
  req.user = user;
  next();
});

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: "You do not have permission to access this resource." });
    }
    next();
  };
}

// Attaches req.user when a valid token is sent; otherwise continues anonymously.
const optionalAuthenticate = asyncHandler(async (req, res, next) => {
  const authorization = req.get("authorization");
  if (!authorization || !authorization.startsWith("Bearer ")) return next();
  try {
    const payload = jwt.verify(authorization.slice(7), getEnv().JWT_SECRET);
    req.user = await User.findById(payload.sub);
  } catch {
    req.user = null;
  }
  next();
});

module.exports = { authenticate, authorize, optionalAuthenticate };
