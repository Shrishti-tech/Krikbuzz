const mongoose = require("mongoose");

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  matchId: { type: String, required: true, trim: true },
  endpointHash: { type: String, required: true },
  endpoint: { type: String, required: true, select: false },
  keys: {
    p256dh: { type: String, required: true, select: false },
    auth: { type: String, required: true, select: false }
  }
}, { timestamps: true });

pushSubscriptionSchema.index({ userId: 1, matchId: 1, endpointHash: 1 }, { unique: true });
pushSubscriptionSchema.index({ matchId: 1, endpointHash: 1 });

module.exports = mongoose.models.PushSubscription || mongoose.model("PushSubscription", pushSubscriptionSchema);
