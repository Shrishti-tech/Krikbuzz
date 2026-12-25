const Ball = require("../models/Ball");
const InningsSummary = require("../models/InningsSummary");
const Match = require("../models/Match");
const { aiService } = require("./aiService");
const { generateInningsSummary } = require("./aiContentService");

function buildSummaryFacts(balls, match) {
  const first = balls[0];
  const final = balls[balls.length - 1];
  const runs = balls.reduce((total, ball) => total + ball.runs, 0);
  const wickets = balls.filter((ball) => ball.wicket).length;
  const batters = new Map();
  const bowlers = new Map();
  const overs = new Map();
  for (const ball of balls) {
    const batter = batters.get(ball.batsman) || { name: ball.batsman, runs: 0 };
    batter.runs += Math.max(ball.runs - (ball.extras || 0), 0);
    batters.set(ball.batsman, batter);
    const bowler = bowlers.get(ball.bowler) || { name: ball.bowler, wickets: 0, runs: 0 };
    bowler.wickets += ball.bowlerWicket ? 1 : 0;
    if (!["bye", "legbye"].includes(ball.extraType)) bowler.runs += ball.runs;
    bowlers.set(ball.bowler, bowler);
    const over = overs.get(ball.over) || { over: ball.over + 1, runs: 0 };
    over.runs += ball.runs;
    overs.set(ball.over, over);
  }
  const topBatter = [...batters.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))[0];
  const bestBowler = [...bowlers.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs || a.name.localeCompare(b.name))[0];
  const highestOver = [...overs.values()].sort((a, b) => b.runs - a.runs || a.over - b.over)[0];
  const bestBowlerWording = bestBowler
    ? `${bestBowler.name} took ${bestBowler.wickets} ${bestBowler.wickets === 1 ? "wicket" : "wickets"} and conceded ${bestBowler.runs} runs`
    : "No bowler recorded";
  return {
    team: match?.teams?.[(first.innings - 1) % 2]?.name || "Batting side",
    runs,
    wickets,
    legalBalls: balls.filter((ball) => ball.isLegal).length,
    overs: `${Math.floor(balls.filter((ball) => ball.isLegal).length / 6)}.${balls.filter((ball) => ball.isLegal).length % 6}`,
    facts: {
      innings_total: `${runs}/${wickets} in ${Math.floor(balls.filter((ball) => ball.isLegal).length / 6)}.${balls.filter((ball) => ball.isLegal).length % 6} overs`,
      top_batter: topBatter ? `${topBatter.name} scored ${topBatter.runs} runs` : "No batter faced a delivery",
      best_bowler: bestBowlerWording,
      highest_over: highestOver ? `Over ${highestOver.over} produced ${highestOver.runs} runs` : "No completed over",
      final_delivery: `The innings ended at the recorded final delivery`
    }
  };
}

function fallbackSummary(facts) {
  return {
    summary: `${facts.team} finished on ${facts.runs}/${facts.wickets} after ${facts.overs} overs.`,
    highlights: [
      facts.facts.top_batter,
      facts.facts.best_bowler,
      facts.facts.highest_over
    ]
  };
}

async function createForCompletedInnings({ matchId, matchCycle, innings, sourceSeq }) {
  const match = await Match.findOne({ matchId }).select("teams").lean();
  const team = match?.teams?.[(innings - 1) % 2]?.name || "Batting side";
  const found = await InningsSummary.findOneAndUpdate(
    { matchId, matchCycle, innings },
    {
      $setOnInsert: {
        matchId,
        matchCycle,
        innings,
        team,
        status: "pending",
        summary: "The innings summary is being prepared.",
        highlights: [],
        provider: "deterministic",
        sourceSeq
      }
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  );
  if (found.status !== "pending") return found;
  const balls = await Ball.find({ matchId, matchCycle, innings, seq: { $lte: sourceSeq } }).sort({ seq: 1 }).lean();
  if (!balls.length) return null;
  const facts = buildSummaryFacts(balls, match);
  let result;
  let status = "ready";
  let provider = aiService.status().lastProviderUsed || aiService.env.AI_PRIMARY_PROVIDER;
  let model = aiService.env.GROQ_MODEL;
  try {
    result = await generateInningsSummary(facts.facts);
  } catch (error) {
    result = fallbackSummary(facts);
    status = "fallback";
    provider = "deterministic";
    model = null;
    if (aiService.isConfigured() && !["AI_BUDGET", "AI_RATE_LIMITED"].includes(error.code)) {
      console.error("AI innings summary used deterministic fallback:", error.message);
    }
  }

  try {
    const updated = await InningsSummary.findOneAndUpdate(
      { matchId, matchCycle, innings, status: "pending" },
      {
        $set: {
          matchId,
          matchCycle,
          innings,
          team: facts.team,
          status,
          summary: result.summary,
          highlights: result.highlights,
          provider,
          model,
          sourceSeq,
          updatedAt: new Date()
        }
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    );
    if (updated) return updated;
    return InningsSummary.findOne({ matchId, matchCycle, innings });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return InningsSummary.findOne({ matchId, matchCycle, innings });
  }
}

function enqueueInningsSummary(delivery) {
  if (!delivery?.inningsComplete) return;
  setImmediate(() => {
    createForCompletedInnings({
      matchId: delivery.matchId,
      matchCycle: delivery.matchCycle,
      innings: delivery.innings,
      sourceSeq: delivery.seq
    }).then((summary) => {
      if (summary && delivery.webSocketServer) {
        return delivery.webSocketServer.broadcast({
          type: "innings_summary",
          matchId: summary.matchId,
          matchCycle: summary.matchCycle,
          innings: summary.innings,
          summary: summary.summary,
          highlights: summary.highlights,
          status: summary.status,
          provider: summary.provider
        });
      }
    }).catch((error) => console.error("Innings summary processing failed:", error.message));
  });
}

async function recoverCompletedInnings(webSocketServer) {
  const completed = await Ball.aggregate([
    { $match: { $or: [{ inningsComplete: true }, { "scoreAfterBall.wickets": { $gte: 10 } }] } },
    { $sort: { seq: 1 } },
    { $group: { _id: { matchId: "$matchId", matchCycle: "$matchCycle", innings: "$innings" }, lastBall: { $last: "$$ROOT" } } },
    { $project: { matchId: "$_id.matchId", matchCycle: "$_id.matchCycle", innings: "$_id.innings", sourceSeq: "$lastBall.seq" } }
  ]);
  let recovered = 0;
  for (const item of completed) {
    const pending = await InningsSummary.exists({
      matchId: item.matchId,
      matchCycle: item.matchCycle,
      innings: item.innings,
      status: "pending"
    });
    const summary = await createForCompletedInnings(item);
    if (pending && summary && summary.status !== "pending" && webSocketServer) {
      await webSocketServer.broadcast({
        type: "innings_summary",
        matchId: summary.matchId,
        matchCycle: summary.matchCycle,
        innings: summary.innings,
        summary: summary.summary,
        highlights: summary.highlights,
        status: summary.status,
        provider: summary.provider
      });
    }
    recovered += 1;
  }
  return recovered;
}

async function getSummaries(matchId, matchCycle) {
  const query = { matchId };
  if (matchCycle !== undefined) query.matchCycle = matchCycle;
  return InningsSummary.find(query).sort({ matchCycle: -1, innings: -1 }).limit(50).lean();
}

module.exports = {
  buildSummaryFacts,
  fallbackSummary,
  createForCompletedInnings,
  enqueueInningsSummary,
  recoverCompletedInnings,
  getSummaries
};
