const mongoose = require("mongoose");

const pushNotificationJobSchema = new mongoose.Schema({
  matchId: { type: String, required: true, trim: true },
  matchCycle: { type: Number, required: true, min: 1 },
  seq: { type: Number, required: true, min: 1 },
  title: { type: String, required: true, maxlength: 80 },
  body: { type: String, required: true, maxlength: 200 },
  url: { type: String, required: true, maxlength: 200 },
  tag: { type: String, required: true, maxlength: 200 },
  status: { type: String, enum: ["pending", "sending", "sent", "failed"], default: "pending" },
  attempts: { type: Number, default: 0, min: 0 },
  sentEndpointHashes: { type: [String], default: [] },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseToken: { type: String, default: null },
  leaseUntil: { type: Date, default: null },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });

pushNotificationJobSchema.index({ matchId: 1, matchCycle: 1, seq: 1 }, { unique: true });
pushNotificationJobSchema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1, expiresAt: 1 });
pushNotificationJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.PushNotificationJob || mongoose.model("PushNotificationJob", pushNotificationJobSchema);
