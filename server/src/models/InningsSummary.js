const mongoose = require("mongoose");

const inningsSummarySchema = new mongoose.Schema({
  matchId: { type: String, required: true, trim: true },
  matchCycle: { type: Number, required: true, min: 1 },
  innings: { type: Number, required: true, min: 1 },
  team: { type: String, required: true },
  status: { type: String, enum: ["pending", "ready", "fallback"], default: "pending" },
  summary: { type: String, required: true, maxlength: 1200 },
  highlights: { type: [String], default: [] },
  provider: { type: String, enum: ["groq", "gemini", "openrouter", "openai-compatible", "deterministic"], default: "deterministic" },
  model: { type: String, default: null },
  sourceSeq: { type: Number, required: true, min: 1 },
  updatedAt: { type: Date, default: Date.now }
});

inningsSummarySchema.index({ matchId: 1, matchCycle: 1, innings: 1 }, { unique: true });

module.exports = mongoose.models.InningsSummary || mongoose.model("InningsSummary", inningsSummarySchema);
