const mongoose = require("mongoose");

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true, trim: true },
  seq: { type: Number, required: true, min: 1 },
  innings: { type: Number, required: true, min: 1 },
  over: { type: Number, required: true, min: 0 },
  ball: { type: Number, required: true, min: 1 },
  batsman: { type: String, required: true },
  bowler: { type: String, required: true },
  runs: { type: Number, required: true, min: 0, default: 0 },
  extras: { type: Number, min: 0, default: 0 },
  isLegal: { type: Boolean, required: true, default: true },
  wicket: { type: Boolean, required: true, default: false },
  createdAt: { type: Date, default: Date.now }
});

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

module.exports = mongoose.models.Ball || mongoose.model("Ball", ballSchema);
