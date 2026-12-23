const mongoose = require("mongoose");

const predictionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    matchId: { type: String, required: true, trim: true, index: true },
    matchCycle: { type: Number, required: true, min: 1 },
    innings: { type: Number, required: true, min: 1 },
    over: { type: Number, required: true, min: 1 },
    bucket: { type: String, enum: ["0-5", "6-10", "11+"], required: true },
    status: { type: String, enum: ["pending", "settled", "cancelled"], default: "pending", index: true },
    actualRuns: { type: Number, min: 0, default: null },
    actualBucket: { type: String, enum: ["0-5", "6-10", "11+"], default: null },
    pointsAwarded: { type: Number, min: 0, max: 10, default: null },
    settledAt: { type: Date, default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

predictionSchema.index(
  { userId: 1, matchId: 1, matchCycle: 1, innings: 1, over: 1 },
  { unique: true, name: "one_prediction_per_user_match_innings_over" }
);
predictionSchema.index({ matchId: 1, status: 1, matchCycle: 1, innings: 1, over: 1 });

module.exports = mongoose.models.Prediction || mongoose.model("Prediction", predictionSchema);
