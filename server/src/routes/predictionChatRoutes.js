const express = require("express");
const crypto = require("crypto");
const { z } = require("zod");
const { authenticate } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");
const matchService = require("../services/matchService");
const predictionService = require("../services/predictionService");
const ChatMessage = require("../models/ChatMessage");
const Match = require("../models/Match");
const { moderateChat } = require("../services/moderationService");
const { ChatRateLimiter } = require("../services/chatRateLimiter");

const router = express.Router();
const chatLimiter = new ChatRateLimiter();
setInterval(() => chatLimiter.cleanup(), 30_000).unref();

const predictionSchema = z.object({
  innings: z.number().int().min(1),
  over: z.number().int().min(1),
  bucket: z.enum(["0-5", "6-10", "11+"])
});

const chatSchema = z.object({
  text: z.string().trim().min(1, "Message cannot be empty").max(500, "Message cannot exceed 500 characters")
});

async function requireMatch(matchId) {
  const match = await matchService.getMatch(matchId);
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  return match;
}

router.post("/:id/predictions", authenticate, asyncHandler(async (req, res) => {
  const parsed = predictionSchema.safeParse(req.body);
  if (!parsed.success) {
    const error = new Error("Invalid prediction.");
    error.status = 400;
    error.issues = parsed.error.issues;
    throw error;
  }

  const result = await matchService.withMatchMutation(req.params.id, async () => {
    const match = await requireMatch(req.params.id);
    if (parsed.data.innings !== match.inningsIdentifier) {
      const error = new Error("The prediction innings is invalid.");
      error.status = 400;
      throw error;
    }
    const prediction = await predictionService.createPrediction(
      match,
      req.user._id,
      parsed.data.bucket,
      parsed.data.over
    );
    return prediction;
  });

  res.status(201).json({
    prediction: {
      id: result._id,
      matchId: result.matchId,
      matchCycle: result.matchCycle,
      innings: result.innings,
      over: result.over,
      bucket: result.bucket,
      status: result.status
    },
    message: "Prediction submitted."
  });
}));

router.get("/:id/predictions/me", authenticate, asyncHandler(async (req, res) => {
  await requireMatch(req.params.id);
  const Prediction = require("../models/Prediction");
  const predictions = await Prediction.find({ matchId: req.params.id, userId: req.user._id })
    .sort({ matchCycle: -1, innings: -1, over: -1, createdAt: -1 })
    .limit(100)
    .lean();
  res.json({ predictions });
}));

router.get("/:id/predictions/status", asyncHandler(async (req, res) => {
  const match = await requireMatch(req.params.id);
  res.json(await predictionService.getPredictionWindow(match));
}));

router.get("/:id/leaderboard", asyncHandler(async (req, res) => {
  await requireMatch(req.params.id);
  const limit = Number(req.query.limit || 100);
  const leaderboard = await predictionService.getLeaderboard(req.params.id, limit);
  const currentUserId = req.user?._id ? String(req.user._id) : null;
  res.json({
    leaderboard,
    currentUser: currentUserId ? leaderboard.find((row) => row.userId === currentUserId) || null : null
  });
}));

router.post("/:id/chat", authenticate, asyncHandler(async (req, res) => {
  const match = await requireMatch(req.params.id);
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    const error = new Error(parsed.error.issues[0]?.message || "Invalid chat message.");
    error.status = 400;
    throw error;
  }

  const limiter = chatLimiter.check(req.user._id);
  if (!limiter.allowed) {
    res.set("Retry-After", String(limiter.retryAfterSeconds));
    const error = new Error("You are sending messages too quickly. Please wait before trying again.");
    error.status = 429;
    error.retryAfter = limiter.retryAfterSeconds;
    throw error;
  }

  const recent = await ChatMessage.find({ matchId: req.params.id, userId: req.user._id })
    .sort({ createdAt: -1 }).limit(3).select("text").lean();
  const moderation = moderateChat(parsed.data.text, { recentTexts: recent.map((message) => message.text) });
  if (!moderation.allowed) {
    const error = new Error("Message rejected by community moderation.");
    error.status = 422;
    error.reason = moderation.reason;
    throw error;
  }

  const allocated = await Match.findOneAndUpdate(
    { matchId: req.params.id },
    { $inc: { chatSeq: 1 } },
    { returnDocument: "after", runValidators: true }
  );
  const message = await ChatMessage.create({
    matchId: req.params.id,
    userId: req.user._id,
    displayName: req.user.name,
    text: parsed.data.text,
    messageId: crypto.randomUUID(),
    messageSeq: allocated.chatSeq,
    moderationStatus: moderation.moderationStatus,
    moderationReason: moderation.reason
  });

  const publicMessage = {
    type: "chat_message",
    matchId: message.matchId,
    messageId: message.messageId,
    messageSeq: message.messageSeq,
    displayName: message.displayName,
    text: message.text,
    createdAt: message.createdAt
  };
  if (req.app.locals.webSocketServer) await req.app.locals.webSocketServer.broadcast(publicMessage);
  res.status(201).json({ message: publicMessage });
}));

router.get("/:id/chat", asyncHandler(async (req, res) => {
  await requireMatch(req.params.id);
  const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 100);
  const before = req.query.before ? Number(req.query.before) : null;
  const query = { matchId: req.params.id };
  if (Number.isSafeInteger(before) && before > 0) query.messageSeq = { $lt: before };
  const messages = await ChatMessage.find(query)
    .sort({ messageSeq: -1 })
    .limit(limit)
    .lean();
  const ordered = messages.reverse();
  res.json({
    messages: ordered.map((message) => ({
      type: "chat_message",
      matchId: message.matchId,
      messageId: message.messageId,
      messageSeq: message.messageSeq,
      displayName: message.displayName,
      text: message.text,
      createdAt: message.createdAt
    })),
    nextCursor: messages.length === limit ? ordered[0]?.messageSeq || null : null
  });
}));

module.exports = router;
