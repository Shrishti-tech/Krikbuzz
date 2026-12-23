const mongoose = require("mongoose");

const chatMessageSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, trim: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    displayName: { type: String, required: true, trim: true, maxlength: 80 },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: 500 },
    messageId: { type: String, required: true, unique: true },
    messageSeq: { type: Number, required: true, min: 1 },
    moderationStatus: { type: String, enum: ["approved", "rejected"], default: "approved" },
    moderationReason: { type: String, default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

chatMessageSchema.index({ matchId: 1, messageSeq: -1 });
chatMessageSchema.index({ matchId: 1, messageSeq: 1 }, { unique: true });
chatMessageSchema.index({ matchId: 1, createdAt: -1 });

module.exports = mongoose.models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema);
