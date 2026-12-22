const express = require("express");
const { authenticate, authorize } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");
const matchService = require("../services/matchService");

const router = express.Router();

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
  const data = await matchService.getCommentary(req.params.id, {
    cursor: Number(req.query.cursor || 0),
    limit: Number(req.query.limit || 20),
    filter: req.query.filter || "all",
    matchCycle: req.query.matchCycle
  });
  res.json(data);
}));

router.post("/:id/simulate", authenticate, authorize("admin"), asyncHandler(async (req, res) => {
  const runtime = req.app.locals.matchRuntime;
  const delivery = await runtime.generateDelivery(req.params.id);
  if (runtime.webSocketServer) await runtime.webSocketServer.broadcast(delivery);
  res.status(201).json({ delivery });
}));

module.exports = router;
