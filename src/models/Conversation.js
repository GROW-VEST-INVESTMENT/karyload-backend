const mongoose = require("mongoose");

const conversationSchema = new mongoose.Schema({
  participants: [{ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }],
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  transporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  tripPost: { type: mongoose.Schema.Types.ObjectId, ref: "TripPost" },
  bookingPaid: { type: Boolean, default: false, index: true },
  lastMessageAt: { type: Date, default: Date.now }
}, { timestamps: true });

conversationSchema.index({ participants: 1, tripPost: 1 });
conversationSchema.index({ sender: 1, transporter: 1 }, { unique: true });

module.exports = mongoose.model("Conversation", conversationSchema);
