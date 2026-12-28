const mongoose = require("mongoose");

const timelineSchema = new mongoose.Schema({
  status: { type: String, required: true },
  occurredAt: { type: Date, default: Date.now },
  location: { country: String, city: String },
  note: String,
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
}, { _id: false });

const waybillSchema = new mongoose.Schema({
  publicId: { type: String, required: true, unique: true, index: true },
  qrPayload: { type: String, required: true, unique: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  receiver: {
    name: { type: String, required: true },
    phone: { type: String, required: true },
    alias: String,
    address: { type: String, required: true }
  },
  transporter: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  tripPost: { type: mongoose.Schema.Types.ObjectId, ref: "TripPost" },
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation" },
  cargo: {
    summary: { type: String, required: true },
    declaredWeightKg: { type: Number, required: true, min: 0 },
    measuredWeightKg: Number,
    dimensionsCm: { length: Number, width: Number, height: Number },
    value: { type: Number, min: 0 },
    prohibitedDeclared: { type: Boolean, default: false }
  },
  origin: { hubId: { type: mongoose.Schema.Types.ObjectId }, city: String, country: String },
  destination: { hubId: { type: mongoose.Schema.Types.ObjectId }, city: String, country: String },
  status: {
    type: String,
    enum: [
      "DRAFT", "PAYMENT_PENDING", "PAYMENT_CONFIRMED", "ESCROW_HELD", "AT_ORIGIN_HUB",
      "IN_TRANSIT", "DEPARTED_ORIGIN", "AT_BORDER_CUSTOMS", "CUSTOMS_CLEARED",
      "ARRIVED_DESTINATION_HUB", "DELIVERED", "DISPUTED", "CANCELLED", "REFUND_PENDING"
    ],
    default: "DRAFT",
    index: true
  },
  timeline: [timelineSchema],
  releaseOtpHash: { type: String, select: false },
  intake: {
    inspectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    inspectedAt: Date,
    photoUrls: [{ type: String }],
    sealNumber: String,
    sealedAt: Date,
    approved: { type: Boolean }
  },
  manifest: { type: mongoose.Schema.Types.ObjectId, ref: "MasterManifest" },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true },
  commissionAmount: { type: Number, default: 0, min: 0 },
  mobilizationReleased: { type: Boolean, default: false },
  finalReleased: { type: Boolean, default: false }
}, { timestamps: true });

waybillSchema.index({ sender: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model("Waybill", waybillSchema);
