const mongoose = require("mongoose");

const realtimeEventSchema = new mongoose.Schema({
  matchId: { type: String, required: true, trim: true },
  eventSeq: { type: Number, required: true, min: 1 },
  type: { type: String, required: true, trim: true },
  ballSeq: { type: Number, min: 1, default: null },
  payload: { type: mongoose.Schema.Types.Mixed, required: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

realtimeEventSchema.index({ matchId: 1, eventSeq: 1 }, { unique: true });
// MongoDB TTL indexes must be single-field; journal entries expire after seven days.
realtimeEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 604800 });

module.exports = mongoose.models.RealtimeEvent || mongoose.model("RealtimeEvent", realtimeEventSchema);
