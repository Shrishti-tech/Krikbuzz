const mongoose = require("mongoose");

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true, trim: true },
  seq: { type: Number, required: true, min: 1 },
  eventSeq: { type: Number, min: 1, default: null },
  innings: { type: Number, required: true, min: 1 },
  matchCycle: { type: Number, required: true, min: 1, default: 1 },
  over: { type: Number, required: true, min: 0 },
  ball: { type: Number, required: true, min: 1 },
  batsman: { type: String, required: true },
  bowler: { type: String, required: true },
  runs: { type: Number, required: true, min: 0, default: 0 },
  extras: { type: Number, min: 0, default: 0 },
  extraType: { type: String, enum: ["none", "wide", "noball", "bye", "legbye"], default: "none" },
  isLegal: { type: Boolean, required: true, default: true },
  wicket: { type: Boolean, required: true, default: false },
  bowlerWicket: { type: Boolean, required: true, default: false },
  dismissalType: { type: String, enum: ["none", "bowled", "caught", "lbw", "runout", "stumped"], default: "none" },
  scoreAfterBall: {
    runs: { type: Number, required: true, min: 0 },
    wickets: { type: Number, required: true, min: 0, max: 10 },
    legalBalls: { type: Number, required: true, min: 0 }
  },
  inningsComplete: { type: Boolean, default: false },
  generatedAt: { type: Number, default: null },
  commentary: { type: String, default: null, maxlength: 500 },
  commentaryStatus: { type: String, enum: ["pending", "ready", "fallback"], default: "pending" },
  commentaryProvider: { type: String, enum: ["groq", "gemini", "openrouter", "openai-compatible", "deterministic"], default: null },
  commentaryModel: { type: String, default: null },
  commentaryUpdatedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now }
});

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

module.exports = mongoose.models.Ball || mongoose.model("Ball", ballSchema);
