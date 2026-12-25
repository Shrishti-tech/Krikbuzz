const Match = require("../models/Match");
const Ball = require("../models/Ball");
const {
  createInitialState, applyDelivery, oversFromBalls, runRate, INDIA_BATTING, AUSTRALIA_BATTING
} = require("./scoringService");
const predictionService = require("./predictionService");
const { aiService } = require("./aiService");
const { fallbackCommentary } = require("./aiContentService");

const FULL_BATTING_ORDERS = { India: INDIA_BATTING, Australia: AUSTRALIA_BATTING };
const matchMutationQueues = new Map();
let distributedLockManager = null;

function setDistributedLockManager(manager) {
  distributedLockManager = manager;
}

async function withMatchMutation(matchId, operation) {
  const previous = matchMutationQueues.get(matchId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const queued = previous.catch(() => {}).then(() => current);
  matchMutationQueues.set(matchId, queued);
  await previous.catch(() => {});
  try {
    if (distributedLockManager) {
      return await distributedLockManager.runExclusive(`match-mutation:${matchId}`, operation, {
        ttlMs: 20000,
        waitMs: 10000
      });
    }
    return await operation();
  } finally {
    release();
    if (matchMutationQueues.get(matchId) === queued) matchMutationQueues.delete(matchId);
  }
}

// Repairs demo matches stored before the batting orders held a full XI: with only
// eight batters the striker became empty after the seventh wicket and every later
// delivery failed validation, stalling the simulator.
async function repairBattingOrder(match) {
  const fullOrder = FULL_BATTING_ORDERS[match.battingTeam];
  if (!fullOrder || (match.battingOrder || []).length >= fullOrder.length) return match;
  const update = { battingOrder: fullOrder, playingXI: { India: INDIA_BATTING, Australia: AUSTRALIA_BATTING } };
  if (!match.striker && match.nextBatterIndex < fullOrder.length) {
    update.striker = fullOrder[match.nextBatterIndex];
    update.strikerIndex = match.nextBatterIndex;
    update.nextBatterIndex = match.nextBatterIndex + 1;
  }
  return Match.findOneAndUpdate({ matchId: match.matchId }, { $set: update }, { returnDocument: "after" });
}

async function initializeDemoMatch() {
  let match = await Match.findOne({ matchId: "demo" });
  if (!match) match = await Match.create(createInitialState("demo", 1));
  // Matches saved before the fix kept completed=true after restarting a cycle,
  // which closed the prediction window for every later cycle.
  if (match.status === "live" && match.completed) {
    match = await Match.findOneAndUpdate({ matchId: "demo" }, { $set: { completed: false } }, { returnDocument: "after" });
  }
  return repairBattingOrder(match);
}

async function getMatch(matchId) {
  return Match.findOne({ matchId });
}

async function getMatches() {
  return Match.find({}).sort({ matchId: 1 }).lean();
}

// Journal position of one delivery, or null for unknown or pre-journal deliveries.
async function getBallEventSeq(matchId, seq) {
  const ball = await Ball.findOne({ matchId, seq }).select("eventSeq").lean();
  return Number.isSafeInteger(ball?.eventSeq) ? ball.eventSeq : null;
}

async function getBalls(matchId, since = 0) {
  if (!await getMatch(matchId)) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  return Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean();
}

async function getCommentary(matchId, { since = 0, limit = 20, cursor = 0, filter = "all", matchCycle } = {}) {
  if (!await getMatch(matchId)) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  const query = { matchId };
  if (cursor > 0) query.seq = { $lt: cursor };
  else if (since > 0) query.seq = { $gt: since };
  if (Number.isInteger(Number(matchCycle))) query.matchCycle = Number(matchCycle);
  if (filter === "boundaries") query.$or = [{ runs: { $gte: 4 } }];
  if (filter === "wickets") query.wicket = true;
  if (filter === "extras") query.extras = { $gt: 0 };
  const pageSize = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const deliveries = await Ball.find(query).sort({ seq: -1 }).limit(pageSize).lean();
  const hasMore = deliveries.length === pageSize;
  return { deliveries, nextCursor: hasMore ? deliveries[deliveries.length - 1].seq : null };
}

function oversFromBallCount(balls) {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

async function getScorecard(matchId) {
  const match = await getMatch(matchId);
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  const balls = await Ball.find({ matchId, matchCycle: match.matchCycle }).sort({ seq: 1 }).lean();
  const inningsMap = new Map();
  for (const ball of balls) {
    if (!inningsMap.has(ball.innings)) inningsMap.set(ball.innings, []);
    inningsMap.get(ball.innings).push(ball);
  }

  const innings = [];
  for (const [inningsIdentifier, deliveries] of inningsMap) {
    const legalBalls = deliveries.filter((delivery) => delivery.isLegal).length;
    const runs = deliveries.reduce((sum, delivery) => sum + delivery.runs, 0);
    const battingTeam = inningsIdentifier % 2 === 1
      ? match.teams?.[0]?.name || "India"
      : match.teams?.[1]?.name || "Australia";
    const playingXI = match.playingXI;
    const battingOrder = (playingXI?.get ? playingXI.get(battingTeam) : playingXI?.[battingTeam]) || [];
    const batterStats = new Map();
    for (const batter of battingOrder) {
      batterStats.set(batter, { name: batter, runs: 0, balls: 0, fours: 0, sixes: 0, dismissed: null, notOut: true });
    }

    const batted = new Set();
    for (const delivery of deliveries) {
      batted.add(delivery.batsman);
      if (!batterStats.has(delivery.batsman)) {
        batterStats.set(delivery.batsman, { name: delivery.batsman, runs: 0, balls: 0, fours: 0, sixes: 0, dismissed: null, notOut: true });
      }
      const batter = batterStats.get(delivery.batsman);
      // A no-ball counts as a ball faced by the batter; a wide does not.
      if (delivery.extraType !== "wide") batter.balls += 1;
      const batsmanRuns = Math.max(delivery.runs - (delivery.extras || 0), 0);
      batter.runs += batsmanRuns;
      if (batsmanRuns === 4) batter.fours += 1;
      if (batsmanRuns === 6) batter.sixes += 1;
      if (delivery.wicket) {
        batter.dismissed = delivery.dismissalType === "runout" ? "run out" : delivery.dismissalType;
        batter.notOut = false;
      }
    }

    const bowlerStats = new Map();
    for (const delivery of deliveries) {
      if (!bowlerStats.has(delivery.bowler)) {
        bowlerStats.set(delivery.bowler, { name: delivery.bowler, legalBalls: 0, runs: 0, wickets: 0, maidens: 0, wides: 0, noBalls: 0 });
      }
      const bowler = bowlerStats.get(delivery.bowler);
      if (delivery.isLegal) bowler.legalBalls += 1;
      if (!["bye", "legbye"].includes(delivery.extraType)) bowler.runs += delivery.runs;
      if (delivery.bowlerWicket) bowler.wickets += 1;
      if (delivery.extraType === "wide") bowler.wides += 1;
      if (delivery.extraType === "noball") bowler.noBalls += 1;
    }

    const extrasBreakdown = { wide: 0, noball: 0, bye: 0, legbye: 0 };
    for (const delivery of deliveries) {
      if (delivery.extraType !== "none") extrasBreakdown[delivery.extraType] = (extrasBreakdown[delivery.extraType] || 0) + delivery.extras;
    }
    const extras = deliveries.reduce((sum, delivery) => sum + (delivery.extras || 0), 0);
    const fallOfWickets = [];
    let wicketRuns = 0;
    for (const delivery of deliveries) {
      wicketRuns += delivery.runs;
      if (delivery.wicket) fallOfWickets.push({ runs: wicketRuns, wickets: fallOfWickets.length + 1, over: oversFromBallCount(delivery.over * 6 + delivery.ball) });
    }

    innings.push({
      inningsIdentifier,
      team: battingTeam,
      yetToBat: Array.from(batterStats.keys()).filter((name) => !batted.has(name)),
      batting: Array.from(batterStats.values()).filter((batter) => batted.has(batter.name)).map((batter) => ({
        ...batter,
        strikeRate: batter.balls ? ((batter.runs * 100) / batter.balls).toFixed(2) : "0.00"
      })),
      bowling: Array.from(bowlerStats.values()).map((bowler) => ({
        ...bowler,
        overs: oversFromBallCount(bowler.legalBalls),
        economy: bowler.legalBalls ? ((bowler.runs * 6) / bowler.legalBalls).toFixed(2) : "0.00"
      })),
      extras,
      extrasBreakdown,
      runs,
      wickets: deliveries.filter((delivery) => delivery.wicket).length,
      overs: oversFromBallCount(legalBalls),
      fallOfWickets
    });
  }
  return { matchId, matchCycle: match.matchCycle, scoreboard: buildScoreboard(match), innings };
}

async function getAnalytics(matchId) {
  const match = await getMatch(matchId);
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  const deliveries = await Ball.find({ matchId, matchCycle: match.matchCycle }).sort({ seq: 1 }).lean();
  const inningsMap = new Map();
  for (const delivery of deliveries) {
    if (!inningsMap.has(delivery.innings)) inningsMap.set(delivery.innings, []);
    inningsMap.get(delivery.innings).push(delivery);
  }
  const innings = [];
  for (const [inningsIdentifier, balls] of inningsMap) {
    let cumulativeRuns = 0;
    let legalBallIndex = 0;
    const progression = [];
    const runsPerOverMap = new Map();
    const breakdown = { dot: 0, single: 0, double: 0, triple: 0, four: 0, six: 0, extras: 0 };
    let totalExtras = 0;
    let boundaries = 0;
    let partnershipRuns = 0;
    let highestPartnership = 0;
    for (const ball of balls) {
      cumulativeRuns += ball.runs;
      partnershipRuns += ball.runs;
      if (ball.extras > 0) {
        breakdown.extras += 1;
        totalExtras += ball.extras;
      } else if (ball.isLegal) {
        if (ball.runs === 0) breakdown.dot += 1;
        else if (ball.runs === 1) breakdown.single += 1;
        else if (ball.runs === 2) breakdown.double += 1;
        else if (ball.runs === 3) breakdown.triple += 1;
        else if (ball.runs === 4) { breakdown.four += 1; boundaries += 1; }
        else if (ball.runs >= 6) { breakdown.six += 1; boundaries += 1; }
      }
      if (ball.isLegal) legalBallIndex += 1;
      const over = runsPerOverMap.get(ball.over) || { over: ball.over + 1, runs: 0, wickets: 0, extras: 0 };
      over.runs += ball.runs;
      over.extras += ball.extras || 0;
      if (ball.wicket) over.wickets += 1;
      runsPerOverMap.set(ball.over, over);
      if (ball.wicket) {
        highestPartnership = Math.max(highestPartnership, partnershipRuns);
        partnershipRuns = 0;
      }
      progression.push({
        ball: legalBallIndex,
        label: legalBallIndex ? `${Math.floor((legalBallIndex - 1) / 6)}.${(legalBallIndex - 1) % 6 + 1}` : "0.0",
        runs: cumulativeRuns,
        wicket: ball.wicket ? cumulativeRuns : null
      });
    }
    const legalDeliveries = balls.filter((ball) => ball.isLegal).length;
    highestPartnership = Math.max(highestPartnership, partnershipRuns);
    innings.push({
      inningsIdentifier,
      progression,
      runsPerOver: Array.from(runsPerOverMap.values()),
      breakdown,
      stats: {
        boundaries,
        extras: totalExtras,
        dotBallPercentage: legalDeliveries ? ((breakdown.dot * 100) / legalDeliveries).toFixed(1) : "0.0",
        highestPartnership,
        bestScoringOver: runsPerOverMap.size ? Math.max(...Array.from(runsPerOverMap.values(), (over) => over.runs)) : 0,
        totalLegalDeliveries: legalDeliveries
      }
    });
  }
  return { matchId, matchCycle: match.matchCycle, innings };
}

async function _generateDelivery(matchId, random = Math.random, settlementCallback = null, leaderFence = null) {
  const match = await Match.findOne({ matchId });
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }
  const snapshot = match.toObject ? match.toObject() : { ...match };
  if (leaderFence && (
    snapshot.simulatorFence !== leaderFence.fence ||
    snapshot.simulatorOwner !== leaderFence.owner
  )) {
    const error = new Error("Simulator leadership changed before delivery generation.");
    error.status = 409;
    error.code = "STALE_SIMULATOR_LEADER";
    throw error;
  }
  const seq = snapshot.currentSeq + 1;
  let stateCommitted = false;
  try {
    const result = applyDelivery(match, random);
    const event = result.event;
    const bowlerWicket = Boolean(event.wicket && ["bowled", "caught", "lbw", "stumped"].includes(event.dismissalType));
    const aiConfigured = aiService.commentaryActive();
    const stateFields = { ...result.state };
    delete stateFields.matchIdKey;
    delete stateFields._id;
    delete stateFields.createdAt;
    delete stateFields.updatedAt;
    delete stateFields.currentSeq;
    delete stateFields.eventSeq;
    delete stateFields.chatSeq;
    delete stateFields.simulatorFence;
    delete stateFields.simulatorOwner;
    stateFields.currentSeq = seq;

    const stateFilter = { matchId, currentSeq: snapshot.currentSeq };
    if (leaderFence) {
      stateFilter.simulatorFence = leaderFence.fence;
      stateFilter.simulatorOwner = leaderFence.owner;
    }
    const stateUpdate = await Match.updateOne(stateFilter, { $set: stateFields });
    if (stateUpdate.matchedCount !== 1) {
      const error = new Error(leaderFence
        ? "Simulator lost its database fencing token."
        : "Match state changed while generating a delivery.");
      error.status = 409;
      error.code = leaderFence ? "STALE_SIMULATOR_LEADER" : "MATCH_STATE_CONFLICT";
      throw error;
    }
    stateCommitted = true;
    const ballDoc = await Ball.create({
      matchId,
      seq,
      innings: match.inningsIdentifier,
      matchCycle: match.matchCycle,
      over: event.over,
      ball: event.ball,
      batsman: event.batsman,
      bowler: event.bowler,
      runs: event.runs,
      extras: event.extras,
      extraType: event.extraType,
      isLegal: event.isLegal,
      wicket: event.wicket,
      bowlerWicket,
      dismissalType: event.dismissalType,
      scoreAfterBall: result.scoreAfterBall,
      commentary: aiConfigured ? null : fallbackCommentary({
        delivery: { wicket: event.wicket, runs: event.runs, batsman: event.batsman, bowler: event.bowler }
      }),
      commentaryStatus: aiConfigured ? "pending" : "fallback",
      commentaryProvider: aiConfigured ? null : "deterministic",
      inningsComplete: result.inningsComplete,
      generatedAt: Date.now()
    });

    const delivery = {
      type: "ball",
      seq,
      matchId,
      innings: ballDoc.innings,
      matchCycle: ballDoc.matchCycle,
      over: ballDoc.over,
      ball: ballDoc.ball,
      batsman: ballDoc.batsman,
      bowler: ballDoc.bowler,
      runs: ballDoc.runs,
      extras: ballDoc.extras,
      extraType: ballDoc.extraType,
      dismissalType: ballDoc.dismissalType,
      bowlerWicket: ballDoc.bowlerWicket,
      wicket: ballDoc.wicket,
      isLegal: ballDoc.isLegal,
      inningsComplete: result.inningsComplete,
      // Commentary already stored with the ball (the deterministic line when AI commentary is off);
      // AI commentary follows in a commentary_update event.
      commentary: ballDoc.commentary,
      commentaryStatus: ballDoc.commentaryStatus,
      // Server time (ms) at which the delivery was committed; lets clients and monitoring
      // measure delivery latency.
      generatedAt: ballDoc.generatedAt,
      scoreboard: buildScoreboard(result.state)
    };

    setImmediate(async () => {
      try {
        if (event.isLegal && (match.legalBalls + 1) % 6 === 0) {
          const settled = await predictionService.settleOver(
            matchId,
            match.matchCycle,
            match.inningsIdentifier,
            event.over
          );
          if (settled.length && settlementCallback) {
            settlementCallback({
              type: "prediction_settled",
              matchId,
              settlements: settled.map((prediction) => ({
                matchCycle: prediction.matchCycle,
                innings: prediction.innings,
                over: prediction.over,
                bucket: prediction.bucket,
                actualRuns: prediction.actualRuns,
                actualBucket: prediction.actualBucket,
                pointsAwarded: prediction.pointsAwarded
              }))
            });
            const leaderboard = await predictionService.getLeaderboard(matchId);
            settlementCallback({ type: "leaderboard_update", matchId, leaderboard });
          }
        }
        if (result.inningsComplete) {
          await predictionService.cancelInningsPredictions(
            matchId,
            match.matchCycle,
            match.inningsIdentifier
          );
        }
        if (settlementCallback) {
          const window = await predictionService.getPredictionWindow(await Match.findOne({ matchId }));
          settlementCallback({ type: "prediction_window", matchId, ...window });
        }
      } catch (error) {
        console.error("Prediction settlement failed:", error.message);
      }
    });

    return delivery;
  } catch (error) {
    await Ball.deleteOne({ matchId, seq }).catch((cleanupError) => {
      console.error("Delivery rollback could not remove the ball:", cleanupError.code || cleanupError.name || "ERROR");
    });
    const rollback = { ...snapshot };
    delete rollback._id;
    delete rollback.__v;
    delete rollback.chatSeq;
    delete rollback.eventSeq;
    delete rollback.simulatorFence;
    delete rollback.simulatorOwner;
    if (stateCommitted) {
      await Match.updateOne(
        { matchId, currentSeq: seq, ...(leaderFence ? { simulatorFence: leaderFence.fence, simulatorOwner: leaderFence.owner } : {}) },
        { $set: rollback }
      ).catch((cleanupError) => {
        console.error("Delivery rollback could not restore match state:", cleanupError.code || cleanupError.name || "ERROR");
      });
    }
    throw error;
  }

}

async function generateDelivery(matchId, random = Math.random, settlementCallback = null, leaderFence = null) {
  return withMatchMutation(matchId, () => _generateDelivery(matchId, random, settlementCallback, leaderFence));
}

function buildScoreboard(match) {
  const score = match.inningsRuns || 0;
  const wickets = match.inningsWickets || 0;
  const balls = match.legalBalls || 0;
  const requiredRuns = match.target ? Math.max(match.target - score, 0) : null;
  const ballsRemaining = match.target ? Math.max(120 - balls, 0) : null;
  return {
    status: match.status,
    innings: match.currentInnings,
    inningsIdentifier: match.inningsIdentifier,
    matchCycle: match.matchCycle,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    runs: score,
    wickets,
    overs: oversFromBalls(balls),
    currentRunRate: runRate(score, balls),
    target: match.target,
    runsRemaining: requiredRuns,
    legalBallsRemaining: ballsRemaining,
    requiredRunRate: requiredRuns !== null && ballsRemaining !== null
      ? ballsRemaining === 0 ? "0.00" : ((requiredRuns * 6) / ballsRemaining).toFixed(2)
      : null,
    striker: match.striker,
    nonStriker: match.nonStriker,
    bowler: match.currentBowler,
    currentSeq: match.currentSeq,
    format: match.format || "T20",
    result: match.result || "",
    completed: Boolean(match.completed)
  };
}

module.exports = {
  initializeDemoMatch,
  repairBattingOrder,
  getMatch,
  getMatches,
  getBalls,
  getBallEventSeq,
  getCommentary,
  getScorecard,
  getAnalytics,
  generateDelivery,
  withMatchMutation,
  setDistributedLockManager,
  buildScoreboard
};
