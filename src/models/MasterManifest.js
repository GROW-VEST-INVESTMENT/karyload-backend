const mongoose = require("mongoose");

const masterManifestSchema = new mongoose.Schema({
  manifestNumber: { type: String, required: true, unique: true, index: true },
  transporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tripPost: { type: mongoose.Schema.Types.ObjectId, ref: "TripPost", required: true },
  waybills: [{ type: mongoose.Schema.Types.ObjectId, ref: "Waybill", required: true }],
  corridor: { originCountry: String, destinationCountry: String },
  status: { type: String, enum: ["DRAFT", "LOCKED", "IN_TRANSIT", "COMPLETED", "CANCELLED"], default: "DRAFT" },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  sealedAt: Date,
  departedAt: Date
}, { timestamps: true });

module.exports = mongoose.model("MasterManifest", masterManifestSchema);
