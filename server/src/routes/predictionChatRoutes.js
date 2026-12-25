const express = require("express");
const crypto = require("crypto");
const { z } = require("zod");
const { authenticate, optionalAuthenticate } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");
const matchService = require("../services/matchService");
const predictionService = require("../services/predictionService");
const ChatMessage = require("../models/ChatMessage");
const Match = require("../models/Match");
const { moderateChat } = require("../services/moderationService");
const { ChatRateLimiter } = require("../services/chatRateLimiter");
const { aiService } = require("../services/aiService");
const { moderateWithAI } = require("../services/chatModerationService");

const router = express.Router();
const chatLimiter = new ChatRateLimiter();
setInterval(() => chatLimiter.cleanup(), 30_000).unref();

const predictionSchema = z.object({
  innings: z.number().int().min(1),
  over: z.number().int().min(1),
  bucket: z.enum(["0-5", "6-10", "11+"])
});

const chatSchema = z.object({
  text: z.string().trim().min(1, "Message cannot be empty").max(500, "Message cannot exceed 500 characters"),
  clientMessageId: z.string().trim().min(1).max(64).optional()
});

function toPublicMessage(message) {
  return {
    type: "chat_message",
    matchId: message.matchId,
    messageId: message.messageId,
    messageSeq: message.messageSeq,
    displayName: message.displayName,
    text: message.text,
    moderationProvider: message.moderationProvider || "deterministic",
    createdAt: message.createdAt
  };
}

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

router.get("/:id/leaderboard", optionalAuthenticate, asyncHandler(async (req, res) => {
  await requireMatch(req.params.id);
  const pageSize = Math.min(Math.max(Number(req.query.limit) || 100, 1), 100);
  const matchCycle = req.query.matchCycle !== undefined ? Number(req.query.matchCycle) : undefined;
  if (matchCycle !== undefined && !(Number.isSafeInteger(matchCycle) && matchCycle > 0)) {
    const error = new Error("matchCycle must be a positive integer.");
    error.status = 400;
    throw error;
  }
  const ranked = await predictionService.rankLeaderboard(req.params.id, { matchCycle });
  const currentUserId = req.user?._id ? String(req.user._id) : null;
  res.json({
    scope: matchCycle ? "match_cycle" : "cumulative",
    matchCycle: matchCycle || null,
    leaderboard: ranked.slice(0, pageSize),
    // The signed-in user's own row, even when they rank outside the returned page.
    currentUser: currentUserId ? ranked.find((row) => row.userId === currentUserId) || null : null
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

  const { clientMessageId } = parsed.data;
  if (clientMessageId) {
    const existing = await ChatMessage.findOne({ userId: req.user._id, clientMessageId }).lean();
    if (existing) return res.status(200).json({ message: toPublicMessage(existing), duplicate: true });
  }

  let limiter;
  if (req.app.locals.redisRateLimiter) {
    try {
      limiter = await req.app.locals.redisRateLimiter.check(
        "chat",
        req.user._id,
        { limit: 5, windowMs: 10_000 }
      );
    } catch (cause) {
      console.error("Distributed chat limit failed:", cause.code || cause.name || "ERROR");
      const error = new Error("Distributed chat protection is temporarily unavailable.");
      error.status = 503;
      error.code = "DISTRIBUTED_RATE_LIMIT_UNAVAILABLE";
      throw error;
    }
  } else {
    limiter = chatLimiter.check(req.user._id);
  }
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
  let moderationProvider = "deterministic";
  if (aiService.env.AI_CHAT_MODERATION_ENABLED && aiService.isConfigured()) {
    try {
      const aiModeration = await moderateWithAI(parsed.data.text);
      if (!aiModeration.allowed) {
        const error = new Error("Message rejected by community moderation.");
        error.status = 422;
        error.reason = aiModeration.reason || "other";
        throw error;
      }
      moderationProvider = aiService.status().lastProviderUsed || aiService.env.AI_PRIMARY_PROVIDER;
    } catch (error) {
      if (error.status === 422) throw error;
      const unavailable = new Error("Chat moderation is temporarily unavailable. Please try again.");
      unavailable.status = 503;
      if (error.retryAfter) {
        res.set("Retry-After", String(error.retryAfter));
        unavailable.retryAfter = error.retryAfter;
      }
      throw unavailable;
    }
  }

  const allocated = await Match.findOneAndUpdate(
    { matchId: req.params.id },
    { $inc: { chatSeq: 1 } },
    { returnDocument: "after", runValidators: true }
  );
  let message;
  try {
    message = await ChatMessage.create({
      matchId: req.params.id,
      userId: req.user._id,
      displayName: req.user.name,
      text: parsed.data.text,
      messageId: crypto.randomUUID(),
      messageSeq: allocated.chatSeq,
      clientMessageId,
      moderationStatus: moderation.moderationStatus,
      moderationReason: moderation.reason,
      moderationProvider
    });
  } catch (error) {
    // Two concurrent retries with the same clientMessageId: the loser returns the winner.
    if (error.code === 11000 && clientMessageId) {
      const existing = await ChatMessage.findOne({ userId: req.user._id, clientMessageId }).lean();
      if (existing) return res.status(200).json({ message: toPublicMessage(existing), duplicate: true });
    }
    throw error;
  }

  const publicMessage = toPublicMessage(message);
  if (req.app.locals.eventBus) await req.app.locals.eventBus.broadcast(publicMessage);
  else if (req.app.locals.webSocketServer) await req.app.locals.webSocketServer.broadcast(publicMessage);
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
    messages: ordered.map(toPublicMessage),
    nextCursor: messages.length === limit ? ordered[0]?.messageSeq || null : null
  });
}));

router.get("/:id/chat/status", asyncHandler(async (req, res) => {
  await requireMatch(req.params.id);
  const aiModerationActive = aiService.env.AI_CHAT_MODERATION_ENABLED && aiService.isConfigured();
  res.json({ mode: aiModerationActive ? "groq" : "deterministic" });
}));

module.exports = router;
