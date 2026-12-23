const Prediction = require("../models/Prediction");
const Ball = require("../models/Ball");
const Match = require("../models/Match");
const User = require("../models/User");

const BUCKETS = ["0-5", "6-10", "11+"];

function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

function pointsFor(predicted, actual) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

function nextEligibleOver(match) {
  if (!match || match.status === "completed" || match.completed) return null;
  if ((match.legalBalls || 0) >= 120) return null;
  if (match.inningsWickets >= 10) return null;
  if (match.currentInnings === 2 && match.target && match.inningsRuns >= match.target) return null;
  if ((match.legalBalls || 0) === 0) return 1;
  return Math.floor(((match.legalBalls || 0) - 1) / 6) + 2;
}

async function isOverStarted(match) {
  const targetOver = nextEligibleOver(match);
  if (!targetOver) return true;
  const deliveryCount = await Ball.countDocuments({
    matchId: match.matchId,
    matchCycle: match.matchCycle,
    innings: match.inningsIdentifier,
    over: targetOver - 1
  });
  return deliveryCount > 0;
}

async function getPredictionWindow(match) {
  const targetOver = nextEligibleOver(match);
  if (!targetOver) {
    return { innings: match.inningsIdentifier, matchCycle: match.matchCycle, targetOver: null, open: false, reason: "Predictions unavailable." };
  }
  const open = !(await isOverStarted(match));
  return {
    innings: match.inningsIdentifier,
    matchCycle: match.matchCycle,
    targetOver,
    open,
    reason: open ? "Predictions open." : "Predictions locked."
  };
}

async function createPrediction(match, userId, bucket, targetOver) {
  const window = await getPredictionWindow(match);
  if (!window.open) {
    const error = new Error(window.reason);
    error.status = 409;
    throw error;
  }
  if (targetOver !== window.targetOver) {
    const error = new Error(`Predictions are only available for over ${window.targetOver}.`);
    error.status = 400;
    throw error;
  }

  try {
    return await Prediction.create({
      userId,
      matchId: match.matchId,
      matchCycle: window.matchCycle,
      innings: window.innings,
      over: targetOver,
      bucket,
      status: "pending"
    });
  } catch (error) {
    if (error.code === 11000) {
      const conflict = new Error("You have already submitted a prediction for this over.");
      conflict.status = 409;
      throw conflict;
    }
    throw error;
  }
}

async function settleOver(matchId, matchCycle, inningsIdentifier, overIndex) {
  const balls = await Ball.find({
    matchId,
    matchCycle,
    innings: inningsIdentifier,
    over: overIndex
  }).lean();
  if (balls.length === 0) return [];

  const legalBalls = balls.filter((ball) => ball.isLegal).length;
  if (legalBalls < 6) return [];

  const actualRuns = balls.reduce((sum, ball) => sum + (ball.runs || 0), 0);
  const actualBucket = bucketForRuns(actualRuns);
  const pending = await Prediction.find({
    matchId,
    matchCycle,
    innings: inningsIdentifier,
    over: overIndex + 1,
    status: "pending"
  });
  const settled = [];

  for (const prediction of pending) {
    const points = pointsFor(prediction.bucket, actualBucket);
    const result = await Prediction.findOneAndUpdate(
      { _id: prediction._id, status: "pending" },
      {
        $set: {
          status: "settled",
          actualRuns,
          actualBucket,
          pointsAwarded: points,
          settledAt: new Date()
        }
      },
      { returnDocument: "after" }
    );
    if (result) settled.push(result);
  }
  return settled;
}

async function cancelInningsPredictions(matchId, matchCycle, inningsIdentifier) {
  return Prediction.updateMany(
    { matchId, matchCycle, innings: inningsIdentifier, status: "pending" },
    { $set: { status: "cancelled", settledAt: new Date(), pointsAwarded: 0 } }
  );
}

async function getLeaderboard(matchId, limit = 100) {
  const pageSize = Math.min(Math.max(Number(limit) || 100, 1), 100);
  const rows = await Prediction.aggregate([
    { $match: { matchId, status: "settled" } },
    {
      $group: {
        _id: "$userId",
        totalPoints: { $sum: "$pointsAwarded" },
        totalSettled: { $sum: 1 },
        correct: { $sum: { $cond: [{ $eq: ["$pointsAwarded", 10] }, 1, 0] } },
        adjacent: { $sum: { $cond: [{ $eq: ["$pointsAwarded", 3] }, 1, 0] } },
        incorrect: { $sum: { $cond: [{ $eq: ["$pointsAwarded", 0] }, 1, 0] } }
      }
    }
  ]);

  const users = await User.find({
    _id: { $in: rows.map((row) => row._id) }
  }).select("name").lean();
  const names = new Map(users.map((user) => [String(user._id), user.name]));
  const ranked = rows.map((row) => {
    const accuracy = row.totalSettled ? (row.correct * 100) / row.totalSettled : 0;
    return {
      userId: String(row._id),
      displayName: names.get(String(row._id)) || "Fan",
      totalPoints: row.totalPoints,
      totalSettled: row.totalSettled,
      correct: row.correct,
      adjacent: row.adjacent,
      incorrect: row.incorrect,
      accuracy: Number(accuracy.toFixed(1))
    };
  }).sort((a, b) =>
    b.totalPoints - a.totalPoints ||
    b.correct - a.correct ||
    b.accuracy - a.accuracy ||
    a.displayName.localeCompare(b.displayName) ||
    a.userId.localeCompare(b.userId)
  ).slice(0, pageSize).map((row, index) => ({ rank: index + 1, ...row }));

  return ranked;
}

async function recoverUnsettledPredictions() {
  const pending = await Prediction.find({ status: "pending" }).lean();
  for (const prediction of pending) {
    const match = await Match.findOne({ matchId: prediction.matchId });
    if (!match) continue;
    if (match.matchCycle !== prediction.matchCycle || match.inningsIdentifier < prediction.innings) {
      await Prediction.updateOne({ _id: prediction._id, status: "pending" }, {
        $set: { status: "cancelled", settledAt: new Date(), pointsAwarded: 0 }
      });
      continue;
    }
    await settleOver(prediction.matchId, prediction.matchCycle, prediction.innings, prediction.over - 1);
  }
}

module.exports = {
  BUCKETS,
  bucketForRuns,
  pointsFor,
  nextEligibleOver,
  getPredictionWindow,
  createPrediction,
  settleOver,
  cancelInningsPredictions,
  getLeaderboard,
  recoverUnsettledPredictions
};
