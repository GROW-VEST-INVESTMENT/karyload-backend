const mongoose = require("mongoose");

const tripPostSchema = new mongoose.Schema({
  transporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  origin: { city: { type: String, required: true }, country: { type: String, required: true } },
  destination: { city: { type: String, required: true }, country: { type: String, required: true } },
  departureAt: { type: Date, required: true },
  availableCapacityPercent: { type: Number, required: true, min: 0, max: 100 },
  vehicleType: { type: String, required: true, trim: true },
  basePrice: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true, trim: true },
  status: { type: String, enum: ["OPEN", "FULL", "CANCELLED", "COMPLETED"], default: "OPEN" },
  description: { type: String, trim: true, maxlength: 500 }
}, { timestamps: true });

tripPostSchema.index({ "origin.country": 1, "destination.country": 1, departureAt: 1, status: 1 });

module.exports = mongoose.model("TripPost", tripPostSchema);
