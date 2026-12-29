const mongoose = require("mongoose");

const walletTransactionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  type: {
    type: String,
    enum: ["TOP_UP", "BOOKING_PAYMENT", "ESCROW_EARNING", "WITHDRAWAL"],
    required: true
  },
  reference: { type: String, required: true, unique: true, index: true },
  providerReference: { type: String, unique: true, sparse: true, index: true },
  waybill: { type: mongoose.Schema.Types.ObjectId, ref: "Waybill" },
  amount: { type: Number, required: true, min: 0.01 },
  fee: { type: Number, default: 0, min: 0 },
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
  state: { type: String, enum: ["PENDING", "COMPLETED", "FAILED", "REVERSED"], default: "PENDING", index: true },
  transferCode: String,
  failureReason: { type: String, maxlength: 240 },
  metadata: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });

walletTransactionSchema.index({ user: 1, createdAt: -1 });
walletTransactionSchema.index({ user: 1, type: 1, state: 1 });

module.exports = mongoose.model("WalletTransaction", walletTransactionSchema);
