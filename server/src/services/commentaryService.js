const Ball = require("../models/Ball");
const Match = require("../models/Match");
const { aiService } = require("./aiService");
const { generateCommentary, generateCommentaryBatch, fallbackCommentary } = require("./aiContentService");

function commentaryFacts(ball, match) {
  const team = match?.teams?.[(ball.innings - 1) % 2]?.name || "Batting side";
  return {
    delivery: {
      batsman: ball.batsman,
      bowler: ball.bowler,
      runs: ball.runs,
      extras: ball.extras,
      extraType: ball.extraType,
      wicket: ball.wicket,
      dismissalType: ball.dismissalType,
      over: ball.over + 1,
      ball: ball.ball
    },
    score: {
      team,
      runs: ball.scoreAfterBall.runs,
      wickets: ball.scoreAfterBall.wickets,
      legalBalls: ball.scoreAfterBall.legalBalls,
      overs: `${Math.floor(ball.scoreAfterBall.legalBalls / 6)}.${ball.scoreAfterBall.legalBalls % 6}`
    }
  };
}

async function processBall(matchId, seq, webSocketServer) {
  const ball = await Ball.findOne({ matchId, seq }).lean();
  if (!ball || ball.commentaryStatus !== "pending") return;
  const match = await Match.findOne({ matchId }).select("teams").lean();
  const facts = commentaryFacts(ball, match);
  let commentary;
  let status = "ready";
  let provider = aiService.status().lastProviderUsed || aiService.env.AI_PRIMARY_PROVIDER;
  let model = aiService.env.GROQ_MODEL;
  try {
    commentary = await generateCommentary(facts);
  } catch (error) {
    commentary = fallbackCommentary(facts);
    status = "fallback";
    provider = "deterministic";
    model = null;
    if (aiService.isConfigured() && !["AI_BUDGET", "AI_RATE_LIMITED"].includes(error.code)) {
      console.error("AI commentary used deterministic fallback:", error.message);
    }
  }

  const updated = await Ball.findOneAndUpdate(
    { matchId, seq, commentaryStatus: "pending" },
    { $set: { commentary, commentaryStatus: status, commentaryProvider: provider, commentaryModel: model, commentaryUpdatedAt: new Date() } },
    { returnDocument: "after" }
  ).lean();
  if (updated && webSocketServer) {
    await webSocketServer.broadcast({
      type: "commentary_update",
      matchId,
      seq,
      matchCycle: updated.matchCycle,
      innings: updated.innings,
      commentary: updated.commentary,
      commentaryStatus: updated.commentaryStatus,
      provider: updated.commentaryProvider
    });
  }
}

function enqueueCommentary(delivery, webSocketServer) {
  if (!delivery || delivery.type !== "ball" || !aiService.commentaryActive()) return;
  setImmediate(() => {
    processBatch(delivery.matchId, webSocketServer)
      .catch((error) => console.error("Commentary processing failed:", error.message));
  });
}

async function recoverPendingCommentary(webSocketServer) {
  const pending = await Ball.find({ commentaryStatus: "pending" }).select("matchId seq").sort({ seq: 1 }).lean();
  const matchIds = [...new Set(pending.map((ball) => ball.matchId))];
  for (const matchId of matchIds) {
    await processBatch(matchId, webSocketServer);
  }
  return pending.length;
}

// One batch per match at a time: a delivery that arrives while a batch is in flight is picked up
// by a follow-up batch, instead of a second concurrent request for the same pending balls.
const batchState = new Map();

async function processBatch(matchId, webSocketServer) {
  const state = batchState.get(matchId);
  if (state) {
    state.again = true;
    return state.promise;
  }
  const entry = { again: false, promise: null };
  batchState.set(matchId, entry);
  entry.promise = (async () => {
    try {
      let processed = await runBatch(matchId, webSocketServer);
      while (entry.again) {
        entry.again = false;
        processed = processed.concat(await runBatch(matchId, webSocketServer));
      }
      return processed;
    } finally {
      batchState.delete(matchId);
    }
  })();
  return entry.promise;
}

async function runBatch(matchId, webSocketServer) {
  const pending = await Ball.find({ matchId, commentaryStatus: "pending" }).sort({ seq: 1 }).limit(20).lean();
  if (!pending.length) return [];
  const match = await Match.findOne({ matchId }).select("teams").lean();
  const batch = pending.map((ball) => ({ seq: ball.seq, facts: commentaryFacts(ball, match) }));
  let lines;
  try {
    lines = await generateCommentaryBatch(batch);
  } catch (error) {
    if (aiService.isConfigured() && !["AI_BUDGET", "AI_RATE_LIMITED"].includes(error.code)) {
      console.error("AI commentary batch used deterministic fallback:", error.message);
    }
    lines = batch.map((item) => ({
      seq: item.seq,
      commentary: fallbackCommentary(item.facts),
      fallback: true
    }));
  }
  const processed = [];
  for (const line of lines) {
    const original = pending.find((ball) => ball.seq === line.seq);
    if (!original) continue;
    const fallback = Boolean(line.fallback);
    const provider = fallback ? "deterministic" : (aiService.status().lastProviderUsed || aiService.env.AI_PRIMARY_PROVIDER);
    const model = fallback ? null : aiService.taskModel("commentary") || aiService.providerConfig(aiService.env.AI_PRIMARY_PROVIDER)?.model || null;
    const updated = await Ball.findOneAndUpdate(
      { matchId, seq: line.seq, commentaryStatus: "pending" },
      { $set: { commentary: line.commentary, commentaryStatus: fallback ? "fallback" : "ready", commentaryProvider: provider, commentaryModel: model, commentaryUpdatedAt: new Date() } },
      { returnDocument: "after" }
    ).lean();
    if (updated && webSocketServer) {
      await webSocketServer.broadcast({
        type: "commentary_update",
        matchId,
        seq: updated.seq,
        matchCycle: updated.matchCycle,
        innings: updated.innings,
        commentary: updated.commentary,
        commentaryStatus: updated.commentaryStatus,
        provider: updated.commentaryProvider
      });
    }
    processed.push(updated || original);
  }
  return processed;
}

module.exports = { enqueueCommentary, recoverPendingCommentary, processBall, processBatch };
