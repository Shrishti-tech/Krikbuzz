const express = require("express");
const { authenticate, authorize } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");
const matchService = require("../services/matchService");
const { z } = require("zod");
const { createHash } = require("crypto");
const { ask } = require("../services/matchAssistantService");
const { AskRateLimiter } = require("../services/askRateLimiter");
const inningsSummaryService = require("../services/inningsSummaryService");

const router = express.Router();
const askLimiter = new AskRateLimiter();
setInterval(() => askLimiter.cleanup(), 30_000).unref();
const askSchema = z.object({
  question: z.string().trim().min(3).max(300)
});

router.get("/", asyncHandler(async (req, res) => {
  res.json({ matches: await matchService.getMatches() });
}));

router.get("/:id", asyncHandler(async (req, res) => {
  const match = await matchService.getMatch(req.params.id);
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  res.json({ match, scoreboard: matchService.buildScoreboard(match) });
}));

router.get("/:id/balls", asyncHandler(async (req, res) => {
  if (typeof req.query.since === "undefined") {
    const error = new Error("since query parameter is required.");
    error.status = 400;
    throw error;
  }
  if (!/^\d+$/.test(req.query.since)) {
    const error = new Error("since must be a non-negative integer.");
    error.status = 400;
    throw error;
  }
  const since = Number(req.query.since);
  if (!Number.isSafeInteger(since)) {
    const error = new Error("since must be a valid sequence number.");
    error.status = 400;
    throw error;
  }
  const balls = await matchService.getBalls(req.params.id, since);
  res.json({ balls });
}));

router.get("/:id/scorecard", asyncHandler(async (req, res) => {
  res.json(await matchService.getScorecard(req.params.id));
}));

router.get("/:id/analytics", asyncHandler(async (req, res) => {
  res.json(await matchService.getAnalytics(req.params.id));
}));

router.get("/:id/commentary", asyncHandler(async (req, res) => {
  const since = req.query.since === undefined ? 0 : Number(req.query.since);
  if (!Number.isSafeInteger(since) || since < 0) {
    const error = new Error("since must be a non-negative integer.");
    error.status = 400;
    throw error;
  }
  const data = await matchService.getCommentary(req.params.id, {
    since,
    cursor: Number(req.query.cursor || 0),
    limit: Number(req.query.limit || 20),
    filter: req.query.filter || "all",
    matchCycle: req.query.matchCycle
  });
  res.json(data);
}));

router.get("/:id/summaries", asyncHandler(async (req, res) => {
  const match = await matchService.getMatch(req.params.id);
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  let matchCycle;
  if (req.query.matchCycle !== undefined) {
    matchCycle = Number(req.query.matchCycle);
    if (!Number.isSafeInteger(matchCycle) || matchCycle < 1) {
      const error = new Error("matchCycle must be a positive integer.");
      error.status = 400;
      throw error;
    }
  }
  res.json({ summaries: await inningsSummaryService.getSummaries(req.params.id, matchCycle) });
}));

router.post("/:id/ask", asyncHandler(async (req, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    const error = new Error("A question between 3 and 300 characters is required.");
    error.status = 400;
    throw error;
  }
  const match = await matchService.getMatch(req.params.id);
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  const key = createHash("sha256").update(String(req.ip || req.socket.remoteAddress || "unknown")).digest("hex");
  let rate;
  if (req.app.locals.redisRateLimiter) {
    try {
      rate = await req.app.locals.redisRateLimiter.check("ask", key, { limit: 10, windowMs: 60_000 });
    } catch (cause) {
      console.error("Distributed Ask limit failed:", cause.code || cause.name || "ERROR");
      const error = new Error("Distributed request protection is temporarily unavailable.");
      error.status = 503;
      error.code = "DISTRIBUTED_RATE_LIMIT_UNAVAILABLE";
      throw error;
    }
  } else {
    rate = askLimiter.check(key);
  }
  if (!rate.allowed) {
    res.set("Retry-After", String(rate.retryAfterSeconds));
    const error = new Error("Too many match questions. Please try again later.");
    error.status = 429;
    error.retryAfter = rate.retryAfterSeconds;
    throw error;
  }
  try {
    res.json(await ask(req.params.id, parsed.data.question));
  } catch (error) {
    if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
    throw error;
  }
}));

router.post("/:id/simulate", authenticate, authorize("admin"), asyncHandler(async (req, res) => {
  const runtime = req.app.locals.matchRuntime;
  const delivery = await runtime.generateDelivery(req.params.id);
  if (req.app.locals.eventBus) await req.app.locals.eventBus.broadcast(delivery);
  else if (runtime.webSocketServer) await runtime.webSocketServer.broadcast(delivery);
  res.status(201).json({ delivery });
}));

module.exports = router;
