const crypto = require("crypto");
const mongoose = require("mongoose");
const { z } = require("zod");
const Waybill = require("../models/Waybill");
const Conversation = require("../models/Conversation");
const EscrowTransaction = require("../models/EscrowTransaction");
const WalletTransaction = require("../models/WalletTransaction");
const { paystack, flutterwave } = require("../config/payments");
const { hashOtp } = require("../services/waybillService");
const { sendPhoneOtp } = require("../services/notificationService");
const { toMinorUnits } = require("../services/walletService");
const walletController = require("./walletController");

function appBaseUrl(req) {
  return process.env.FRONTEND_URL || `${req.protocol}://${req.get("host")}`;
}

async function confirmPayment({ waybillId, provider, providerReference, eventId, metadata, amountMinor, paidCurrency }) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const existing = await EscrowTransaction.findOne({ providerReference }).session(session);
      if (existing) {
        result = existing;
        return;
      }
      const waybill = await Waybill.findById(waybillId).session(session);
      if (!waybill) throw Object.assign(new Error("Waybill not found"), { statusCode: 404 });
      if (amountMinor !== toMinorUnits(waybill.amount) || paidCurrency !== waybill.currency) {
        throw Object.assign(new Error("Verified payment amount or currency does not match the waybill"), { statusCode: 409 });
      }
      if (waybill.status === "ESCROW_HELD" || waybill.status === "AT_ORIGIN_HUB") {
        result = await EscrowTransaction.findOne({ waybill: waybillId }).session(session);
        return;
      }
      if (waybill.status !== "PAYMENT_PENDING") {
        throw Object.assign(new Error("Waybill payment state is not pending"), { statusCode: 409 });
      }
      const otp = String(crypto.randomInt(100000, 1000000));
      waybill.status = "ESCROW_HELD";
      waybill.releaseOtpHash = hashOtp(otp);
      waybill.timeline.push({ status: "ESCROW_HELD", occurredAt: new Date(), recordedBy: waybill.sender, note: "Escrow payment confirmed" });
      await waybill.save({ session });

      const sender = await mongoose.model("User").findById(waybill.sender).session(session);
      const escrow = await EscrowTransaction.create([{
        waybill: waybill.id,
        transporter: waybill.transporter,
        sender: waybill.sender,
        provider,
        providerReference,
        amount: waybill.amount,
        currency: waybill.currency,
        stage: "ESCROW_HELD",
        state: "COMPLETED",
        webhookEventId: eventId,
        metadata,
        ledgerEntries: [{ account: "ESCROW", direction: "CREDIT", amount: waybill.amount }]
      }], { session });
      await WalletTransaction.create([{
        user: waybill.sender,
        type: "BOOKING_PAYMENT",
        reference: `KL-BOOK-${crypto.randomBytes(12).toString("hex")}`,
        providerReference,
        waybill: waybill.id,
        amount: waybill.amount,
        currency: waybill.currency,
        state: "COMPLETED"
      }], { session });
      if (waybill.conversation) {
        await Conversation.findByIdAndUpdate(waybill.conversation, { bookingPaid: true }, { session });
      }
      result = escrow[0];
      await Promise.all([
        sendPhoneOtp(sender.phone, otp),
        sendPhoneOtp(waybill.receiver.phone, otp)
      ]);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

exports.initialize = async (req, res, next) => {
  try {
    const input = z.object({
      waybillId: z.string().regex(/^[a-f\d]{24}$/i),
      provider: z.enum(["PAYSTACK", "FLUTTERWAVE"])
    }).parse(req.body);
    const waybill = await Waybill.findById(input.waybillId);
    if (!waybill) return res.status(404).json({ error: "NOT_FOUND", message: "Waybill not found" });
    if (String(waybill.sender) !== String(req.user.id)) return res.status(403).json({ error: "FORBIDDEN", message: "You do not own this waybill" });
    if (waybill.status !== "PAYMENT_PENDING") return res.status(409).json({ error: "INVALID_STATE", message: "Waybill is not awaiting payment" });

    if (input.provider === "PAYSTACK") {
      const response = await paystack().post("/transaction/initialize", {
        email: req.user.phone ? `${req.user.id}@karyload.local` : undefined,
        amount: Math.round(waybill.amount * 100),
        currency: waybill.currency,
        reference: `KL-PAY-${waybill.publicId}-${crypto.randomBytes(6).toString("hex")}`,
        callback_url: `${appBaseUrl(req)}/payment/callback`,
        metadata: { waybillId: waybill.id, publicId: waybill.publicId, provider: "PAYSTACK" }
      });
      return res.json({ provider: "PAYSTACK", authorizationUrl: response.data.data.authorization_url, reference: response.data.data.reference });
    }

    const txRef = `KL-FLW-${waybill.publicId}-${crypto.randomBytes(6).toString("hex")}`;
    const response = await flutterwave().post("/payments", {
      tx_ref: txRef,
      amount: waybill.amount,
      currency: waybill.currency,
      redirect_url: `${appBaseUrl(req)}/payment/callback`,
      customer: { email: `${req.user.id}@karyload.local`, phonenumber: req.user.phone, name: req.user.fullName },
      customizations: { title: "Karyload Escrow Payment", description: `Waybill ${waybill.publicId}` },
      meta: { waybillId: waybill.id, publicId: waybill.publicId }
    });
    res.json({ provider: "FLUTTERWAVE", authorizationUrl: response.data.data.link, reference: txRef });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.paystackWebhook = async (req, res, next) => {
  try {
    const secret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY;
    if (!secret) return res.status(500).json({ error: "CONFIG_ERROR", message: "Paystack webhook secret is not configured" });
    const signature = req.headers["x-paystack-signature"];
    const expected = crypto.createHmac("sha512", secret).update(req.rawBody || req.body).digest("hex");
    if (!signature || signature.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return res.status(401).json({ error: "INVALID_SIGNATURE", message: "Invalid Paystack signature" });
    }
    const event = JSON.parse(req.body.toString("utf8"));
    if (await walletController.handlePaystackEvent(event)) return res.sendStatus(200);
    if (event.event !== "charge.success") return res.sendStatus(200);
    const waybillId = event.data?.metadata?.waybillId;
    if (!waybillId) return res.status(400).json({ error: "INVALID_METADATA", message: "Waybill metadata missing" });
    if (!/^[a-f\d]{24}$/i.test(waybillId) || !event.data?.reference) {
      return res.status(400).json({ error: "INVALID_METADATA", message: "Waybill payment details are invalid" });
    }
    const verification = await paystack().get(`/transaction/verify/${encodeURIComponent(event.data.reference)}`);
    const verified = verification.data?.data;
    if (verified?.status !== "success" || verified.reference !== event.data.reference ||
      verified.metadata?.waybillId !== waybillId) {
      return res.status(409).json({ error: "PAYMENT_NOT_VERIFIED", message: "Paystack transaction verification failed" });
    }
    await confirmPayment({
      waybillId,
      provider: "PAYSTACK",
      providerReference: verified.reference,
      eventId: verified.reference,
      metadata: verified.metadata,
      amountMinor: Number(verified.amount),
      paidCurrency: verified.currency
    });
    res.sendStatus(200);
  } catch (error) { next(error); }
};

exports.flutterwaveWebhook = async (req, res, next) => {
  try {
    const secretHash = process.env.FLUTTERWAVE_WEBHOOK_SECRET;
    if (!secretHash) return res.status(500).json({ error: "CONFIG_ERROR", message: "Flutterwave webhook secret is not configured" });
    if (req.headers["verif-hash"] !== secretHash) return res.status(401).json({ error: "INVALID_SIGNATURE", message: "Invalid Flutterwave signature" });
    const event = JSON.parse(req.body.toString("utf8"));
    if (event.event !== "charge.completed" || event.data?.status !== "successful") return res.sendStatus(200);

    const verification = await flutterwave().get(`/transactions/${event.data.id}/verify`);
    const verified = verification.data?.data;
    if (verified?.status !== "successful") return res.status(400).json({ error: "PAYMENT_NOT_VERIFIED", message: "Transaction verification failed" });
    const waybillId = verified.meta?.waybillId;
    if (!waybillId) return res.status(400).json({ error: "INVALID_METADATA", message: "Waybill metadata missing" });
    await confirmPayment({
      waybillId,
      provider: "FLUTTERWAVE",
      providerReference: String(verified.tx_ref),
      eventId: `FLW-${verified.id}`,
      metadata: verified.meta,
      amountMinor: toMinorUnits(Number(verified.amount)),
      paidCurrency: verified.currency
    });
    res.sendStatus(200);
  } catch (error) { next(error); }
};
