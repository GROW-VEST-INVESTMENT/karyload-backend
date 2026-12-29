const mongoose = require("mongoose");
const crypto = require("crypto");
const User = require("../models/User");
const Waybill = require("../models/Waybill");
const EscrowTransaction = require("../models/EscrowTransaction");
const WalletTransaction = require("../models/WalletTransaction");
const { creditAvailableBalance } = require("./walletService");

function commissionPercent() {
  const value = Number(process.env.PLATFORM_COMMISSION_PERCENT);
  if (!Number.isFinite(value) || value < 0 || value >= 100) {
    throw new Error("PLATFORM_COMMISSION_PERCENT must be between 0 and 100");
  }
  return value;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function releaseMobilization(waybillId, transporterId, actorId) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const waybill = await Waybill.findOne({
        _id: waybillId,
        status: { $in: ["ESCROW_HELD", "AT_ORIGIN_HUB"] },
        mobilizationReleased: false
      }).session(session);
      if (!waybill) throw Object.assign(new Error("Waybill is not eligible for mobilization release"), { statusCode: 409 });
      if (String(waybill.transporter) !== String(transporterId)) {
        throw Object.assign(new Error("Waybill is assigned to another transporter"), { statusCode: 403 });
      }

      const commission = roundMoney(waybill.amount * commissionPercent() / 100);
      const grossMobilization = roundMoney(waybill.amount * 0.30);
      const netMobilization = roundMoney(grossMobilization - commission * 0.30);
      const transporter = await User.findById(transporterId).session(session);
      if (!transporter) throw Object.assign(new Error("Transporter not found"), { statusCode: 404 });

      creditAvailableBalance(transporter, waybill.currency, netMobilization);
      await transporter.save({ session });

      waybill.status = "DEPARTED_ORIGIN";
      waybill.mobilizationReleased = true;
      waybill.commissionAmount = commission;
      waybill.timeline.push({
        status: "DEPARTED_ORIGIN",
        occurredAt: new Date(),
        recordedBy: actorId,
        note: "Manifest loaded and transporter departure confirmed"
      });
      await waybill.save({ session });

      await EscrowTransaction.updateOne(
        { waybill: waybill._id, stage: "ESCROW_HELD", state: "COMPLETED" },
        { $set: { stage: "MOBILIZATION_RELEASED", state: "COMPLETED" } },
        { session }
      );

      await EscrowTransaction.create([{
        waybill: waybill._id,
        transporter: transporterId,
        sender: waybill.sender,
        provider: "PAYSTACK",
        providerReference: `MOB-${waybill.publicId}-${Date.now()}`,
        amount: netMobilization,
        currency: waybill.currency,
        stage: "MOBILIZATION_RELEASED",
        state: "COMPLETED",
        ledgerEntries: [
          { account: "ESCROW", direction: "DEBIT", amount: grossMobilization },
          { account: "TRANSPORTER", direction: "CREDIT", amount: netMobilization },
          { account: "PLATFORM", direction: "CREDIT", amount: roundMoney(commission * 0.30) }
        ]
      }], { session });
      await WalletTransaction.create([{
        user: transporterId,
        type: "ESCROW_EARNING",
        reference: `KL-EARN-MOB-${crypto.randomBytes(12).toString("hex")}`,
        waybill: waybill._id,
        amount: netMobilization,
        currency: waybill.currency,
        state: "COMPLETED"
      }], { session });
      result = { netMobilization, grossMobilization, commission: roundMoney(commission * 0.30) };
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function releaseFinal(waybillId, transporterId, actorId) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const waybill = await Waybill.findOne({
        _id: waybillId,
        mobilizationReleased: true,
        finalReleased: false,
        status: "ARRIVED_DESTINATION_HUB"
      }).session(session);
      if (!waybill) throw Object.assign(new Error("Waybill is not eligible for final release"), { statusCode: 409 });
      if (String(waybill.transporter) !== String(transporterId)) {
        throw Object.assign(new Error("Waybill is assigned to another transporter"), { statusCode: 403 });
      }

      const commission = roundMoney(waybill.amount * commissionPercent() / 100);
      const grossFinal = roundMoney(waybill.amount * 0.70);
      const netFinal = roundMoney(grossFinal - commission * 0.70);
      const transporter = await User.findById(transporterId).session(session);
      if (!transporter) throw Object.assign(new Error("Transporter not found"), { statusCode: 404 });

      creditAvailableBalance(transporter, waybill.currency, netFinal);
      await transporter.save({ session });

      waybill.status = "DELIVERED";
      waybill.finalReleased = true;
      waybill.timeline.push({
        status: "DELIVERED",
        occurredAt: new Date(),
        recordedBy: actorId,
        note: "Release OTP confirmed at destination"
      });
      await waybill.save({ session });

      await EscrowTransaction.create([{
        waybill: waybill._id,
        transporter: transporterId,
        sender: waybill.sender,
        provider: "PAYSTACK",
        providerReference: `FINAL-${waybill.publicId}-${Date.now()}`,
        amount: netFinal,
        currency: waybill.currency,
        stage: "FINAL_RELEASED",
        state: "COMPLETED",
        ledgerEntries: [
          { account: "ESCROW", direction: "DEBIT", amount: grossFinal },
          { account: "TRANSPORTER", direction: "CREDIT", amount: netFinal },
          { account: "PLATFORM", direction: "CREDIT", amount: roundMoney(commission * 0.70) }
        ]
      }], { session });
      await WalletTransaction.create([{
        user: transporterId,
        type: "ESCROW_EARNING",
        reference: `KL-EARN-FINAL-${crypto.randomBytes(12).toString("hex")}`,
        waybill: waybill._id,
        amount: netFinal,
        currency: waybill.currency,
        state: "COMPLETED"
      }], { session });
      result = { netFinal, grossFinal, commission: roundMoney(commission * 0.70) };
    });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { releaseMobilization, releaseFinal, commissionPercent, roundMoney };
