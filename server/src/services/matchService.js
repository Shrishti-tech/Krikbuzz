const Match = require("../models/Match");
const Ball = require("../models/Ball");
const { createInitialState, applyDelivery, oversFromBalls, runRate } = require("./scoringService");

async function initializeDemoMatch() {
  let match = await Match.findOne({ matchId: "demo" });
  if (!match) {
    match = await Match.create(createInitialState("demo", 1));
  }
  return match;
}

async function getMatch(matchId) {
  return Match.findOne({ matchId });
}

async function getMatches() {
  const matches = await Match.find({}).sort({ matchId: 1 }).lean();
  return matches;
}

async function getBalls(matchId, since = 0) {
  await getMatch(matchId).then((match) => {
    if (!match) {
      const error = new Error("Match not found.");
      error.status = 404;
      throw error;
    }
  });
  return Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean();
}

async function allocateSequence(matchId) {
  return Match.findOneAndUpdate(
    { matchId },
    { $inc: { currentSeq: 1 } },
    { returnDocument: "after", runValidators: true }
  );
}

async function generateDelivery(matchId, random = Math.random) {
  const match = await Match.findOne({ matchId });
  if (!match) {
    const error = new Error("Match not found.");
    error.status = 404;
    throw error;
  }

  const snapshot = match.toObject ? match.toObject() : { ...match };
  const allocated = await allocateSequence(matchId);
  if (!allocated) throw new Error("Could not allocate delivery sequence.");
  const seq = allocated.currentSeq;

  try {
    const result = applyDelivery(match, random);
    const event = result.event;
    const over = event.over;
    const ball = event.ball;
    const ballDoc = await Ball.create({
      matchId,
      seq,
      innings: match.inningsIdentifier,
      matchCycle: match.matchCycle,
      over,
      ball,
      batsman: event.batsman,
      bowler: event.bowler,
      runs: event.runs,
      extras: event.extras,
      extraType: event.extraType,
      isLegal: event.isLegal,
      wicket: event.wicket,
      dismissalType: event.dismissalType,
      scoreAfterBall: {
        runs: result.state.inningsRuns,
        wickets: result.state.inningsWickets,
        legalBalls: result.state.legalBalls
      }
    });

    const stateFields = { ...result.state };
    delete stateFields.matchIdKey;
    delete stateFields._id;
    delete stateFields.createdAt;
    delete stateFields.updatedAt;
    delete stateFields.currentSeq;
    await Match.updateOne({ matchId }, { $set: stateFields });

    return {
      type: "ball",
      seq,
      matchId,
      innings: result.state.inningsIdentifier,
      over,
      ball,
      batsman: ballDoc.batsman,
      bowler: ballDoc.bowler,
      runs: ballDoc.runs,
      extras: ballDoc.extras,
      wicket: ballDoc.wicket,
      isLegal: ballDoc.isLegal,
      scoreboard: buildScoreboard(result.state)
    };
  } catch (error) {
    await Ball.deleteOne({ matchId, seq }).catch(() => {});
    await Match.updateOne({ matchId }, { $set: snapshot }).catch(() => {});
    throw error;
  }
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
    requiredRunRate: requiredRuns !== null && ballsRemaining !== null
      ? ballsRemaining === 0 ? "0.00" : ((requiredRuns * 6) / ballsRemaining).toFixed(2)
      : null,
    striker: match.striker,
    nonStriker: match.nonStriker,
    bowler: match.currentBowler,
    currentSeq: match.currentSeq
  };
}

module.exports = {
  initializeDemoMatch,
  getMatch,
  getMatches,
  getBalls,
  generateDelivery,
  buildScoreboard
};
