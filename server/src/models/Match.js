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
    inningsIdentifier: { type: Number, min: 1, default: 1 },
    matchCycle: { type: Number, min: 1, default: 1 },
    currentSeq: { type: Number, min: 0, default: 0 },
    eventSeq: { type: Number, min: 0, default: 0 },
    simulatorFence: { type: Number, min: 0, default: 0 },
    simulatorOwner: { type: String, default: null },
    simulated: { type: Boolean, default: true },
    inningsRuns: { type: Number, min: 0, default: 0 },
    inningsWickets: { type: Number, min: 0, max: 10, default: 0 },
    legalBalls: { type: Number, min: 0, default: 0 },
    target: { type: Number, min: 0, default: null },
    battingTeam: { type: String, default: "India" },
    bowlingTeam: { type: String, default: "Australia" },
    battingOrder: { type: [String], default: [] },
    bowlers: { type: [String], default: [] },
    strikerIndex: { type: Number, min: 0, default: 0 },
    nonStrikerIndex: { type: Number, min: 0, default: 1 },
    nextBatterIndex: { type: Number, min: 0, default: 2 },
    striker: { type: String, default: "" },
    nonStriker: { type: String, default: "" },
    currentBowler: { type: String, default: "" },
    bowlerIndex: { type: Number, min: 0, default: 0 },
    completed: { type: Boolean, default: false },
    format: { type: String, default: "T20" },
    result: { type: String, default: "" },
    chatSeq: { type: Number, min: 0, default: 0 },
    playingXI: {
      type: Map,
      of: [String],
      default: {}
    }
  },
  { timestamps: true }
);

module.exports = mongoose.models.Match || mongoose.model("Match", matchSchema);
