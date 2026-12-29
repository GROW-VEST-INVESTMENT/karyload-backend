const mongoose = require("mongoose");

const kycSchema = new mongoose.Schema({
  status: { type: String, enum: ["NOT_SUBMITTED", "PENDING", "VERIFIED", "REJECTED"], default: "NOT_SUBMITTED" },
  documentType: String,
  documentNumberHash: String,
  documentUrl: String,
  documentPublicId: String,
  documentFormat: String,
  vehiclePlate: String,
  vehiclePhotos: [{ type: String }],
  vehiclePhotoPublicIds: [{ type: String }],
  vehiclePhotoFormats: [{ type: String }],
  licenseUrl: String,
  licensePublicId: String,
  licenseFormat: String,
  corridorDetails: [String],
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  reviewedAt: Date,
  rejectionReason: String
}, { _id: false });

const walletBalanceSchema = new mongoose.Schema({
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
  availableBalance: { type: Number, default: 0, min: 0 },
  lockedBalance: { type: Number, default: 0, min: 0 }
}, { _id: false });

const payoutRecipientSchema = new mongoose.Schema({
  recipientCode: { type: String, required: true },
  bankCode: { type: String, required: true },
  bankName: { type: String, required: true },
  accountName: { type: String, required: true },
  accountNumberLast4: { type: String, required: true, match: /^\d{4}$/ },
  verifiedAt: { type: Date, required: true }
}, { _id: false });

const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, unique: true, sparse: true },
  phone: {
    type: String,
    required() { return ["SENDER", "TRANSPORTER"].includes(this.role); },
    unique: true,
    sparse: true,
    trim: true
  },
  termsAcceptedAt: Date,
  privacyPolicyAcceptedAt: Date,
  phoneVerified: { type: Boolean, default: false },
  phoneOtpHash: { type: String, select: false },
  phoneOtpExpiresAt: { type: Date, select: false },
  passwordHash: { type: String, required: true, select: false },
  tokenVersion: { type: Number, default: 0 },
  role: { type: String, enum: ["SENDER", "TRANSPORTER", "ADMIN", "HUB_AGENT"], required: true },
  privacyAlias: { type: String, unique: true, sparse: true },
  kyc: { type: kycSchema, default: () => ({}) },
  walletBalances: { type: [walletBalanceSchema], default: [] },
  payoutRecipient: { type: payoutRecipientSchema, select: false },
  availableBalance: { type: Number, default: 0, min: 0 },
  lockedBalance: { type: Number, default: 0, min: 0 },
  isActive: { type: Boolean, default: true }
}, { timestamps: true, autoIndex: false });

userSchema.index({ role: 1, "kyc.status": 1 });

module.exports = mongoose.model("User", userSchema);
