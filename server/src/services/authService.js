const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { signToken } = require("../utils/jwt");
const { getEnv } = require("../config/env");

function publicUser(user) {
  return {
    id: user.id || user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt
  };
}

async function createAccount({ name, email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    const error = new Error("An account with this email already exists.");
    error.status = 409;
    throw error;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash, role: "fan" });
  return issueCredentials(user);
}

async function login({ email, password }) {
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    const error = new Error("Email or password is incorrect.");
    error.status = 401;
    throw error;
  }
  return issueCredentials(user);
}

function issueCredentials(user) {
  const env = getEnv();
  return {
    token: signToken(user.id || user._id.toString(), env.JWT_SECRET, env.JWT_EXPIRES_IN),
    user: publicUser(user)
  };
}

async function verifyToken(token) {
  const env = getEnv();
  const payload = jwt.verify(token, env.JWT_SECRET);
  return User.findById(payload.sub);
}

module.exports = { createAccount, login, publicUser, verifyToken };
