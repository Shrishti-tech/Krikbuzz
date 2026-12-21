const mongoose = require("mongoose");

const matchSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, unique: true, trim: true },
    teams: {
      type: [{ name: { type: String, required: true }, shortName: { type: String, required: true } }],
      required: true,
      validate: [(teams) => teams.length === 2, "A match must have exactly two teams"]
    },
    status: { type: String, enum: ["scheduled", "live", "completed"], default: "scheduled", required: true },
    currentInnings: { type: Number, min: 1, default: 1 },
    currentSeq: { type: Number, min: 0, default: 0 }
  },
  { timestamps: true }
);

module.exports = mongoose.models.Match || mongoose.model("Match", matchSchema);
