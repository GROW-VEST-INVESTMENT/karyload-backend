const mongoose = require("mongoose");

const offerSchema = new mongoose.Schema({
  agreedAmount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true },
  corridor: { type: String, required: true },
  cargoSummary: { type: String, required: true, maxlength: 1000 },
  expiresAt: { type: Date, required: true }
}, { _id: false });

const messageSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation", required: true, index: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  type: { type: String, enum: ["TEXT", "OFFER", "SYSTEM"], default: "TEXT" },
  originalPersisted: { type: Boolean, default: false },
  text: { type: String, required: true, maxlength: 4000 },
  offer: offerSchema,
  readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }]
}, { timestamps: true });

module.exports = mongoose.model("Message", messageSchema);
