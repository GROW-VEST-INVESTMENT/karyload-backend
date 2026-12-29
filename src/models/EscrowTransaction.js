const mongoose = require("mongoose");

const escrowTransactionSchema = new mongoose.Schema({
  waybill: { type: mongoose.Schema.Types.ObjectId, ref: "Waybill", required: true, index: true },
  transporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  provider: { type: String, enum: ["PAYSTACK", "FLUTTERWAVE", "WALLET"], required: true },
  providerReference: { type: String, required: true, unique: true, index: true },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true },
  stage: {
    type: String,
    enum: ["ESCROW_HELD", "MOBILIZATION_RELEASED", "FINAL_RELEASED", "REFUNDED", "DISPUTE_HELD"],
    required: true
  },
  state: { type: String, enum: ["PENDING", "COMPLETED", "FAILED"], default: "PENDING" },
  ledgerEntries: [{
    account: { type: String, enum: ["SENDER", "TRANSPORTER", "PLATFORM", "ESCROW"], required: true },
    direction: { type: String, enum: ["CREDIT", "DEBIT"], required: true },
    amount: { type: Number, required: true, min: 0 },
    occurredAt: { type: Date, default: Date.now }
  }],
  webhookEventId: { type: String, unique: true, sparse: true },
  metadata: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });

escrowTransactionSchema.index({ waybill: 1, stage: 1 });

module.exports = mongoose.model("EscrowTransaction", escrowTransactionSchema);
