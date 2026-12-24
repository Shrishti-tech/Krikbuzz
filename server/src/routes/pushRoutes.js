const express = require("express");
const { z } = require("zod");
const { authenticate } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");
const matchService = require("../services/matchService");
const { isAllowedPushEndpoint } = require("../services/pushNotificationService");

const router = express.Router();
const subscriptionSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(2048),
    // PushSubscription.toJSON() includes expirationTime (usually null) in all major browsers.
    expirationTime: z.number().int().nonnegative().nullable().optional(),
    keys: z.object({
      p256dh: z.string().min(40).max(200),
      auth: z.string().min(16).max(100)
    }).strict()
  }).strict()
}).strict();
const unsubscribeSchema = z.object({ endpoint: z.string().url().max(2048) }).strict();

function getService(req) {
  const service = req.app.locals.pushService;
  if (!service) {
    const error = new Error("Push notifications are not configured.");
    error.status = 503;
    throw error;
  }
  return service;
}

async function assertMatchExists(matchId) {
  if (await matchService.getMatch(matchId)) return;
  const error = new Error("Match not found.");
  error.status = 404;
  throw error;
}

router.get("/config", authenticate, (req, res) => {
  res.json(req.app.locals.pushService?.config() || { enabled: false, publicKey: null });
});

router.get("/matches/:matchId/subscription", authenticate, asyncHandler(async (req, res) => {
  const service = getService(req);
  res.json(await service.subscriptionStatus({ userId: req.user._id, matchId: req.params.matchId }));
}));

router.put("/matches/:matchId/subscription", authenticate, asyncHandler(async (req, res) => {
  const service = getService(req);
  const parsed = subscriptionSchema.safeParse(req.body);
  if (!parsed.success || !isAllowedPushEndpoint(parsed.data?.subscription?.endpoint)) {
    const error = new Error("A valid subscription from a supported push provider is required.");
    error.status = 400;
    throw error;
  }
  await assertMatchExists(req.params.matchId);
  await service.subscribe({
    userId: req.user._id,
    matchId: req.params.matchId,
    subscription: parsed.data.subscription
  });
  res.status(204).end();
}));

router.delete("/matches/:matchId/subscription", authenticate, asyncHandler(async (req, res) => {
  const service = getService(req);
  const parsed = unsubscribeSchema.safeParse(req.body);
  if (!parsed.success || !isAllowedPushEndpoint(parsed.data?.endpoint)) {
    const error = new Error("A valid subscription endpoint is required.");
    error.status = 400;
    throw error;
  }
  res.json(await service.unsubscribe({
    userId: req.user._id,
    matchId: req.params.matchId,
    endpoint: parsed.data.endpoint
  }));
}));

module.exports = router;
