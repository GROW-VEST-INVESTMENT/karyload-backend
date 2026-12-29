const crypto = require("crypto");
const mongoose = require("mongoose");
const { z } = require("zod");
const Conversation = require("../models/Conversation");
const EscrowTransaction = require("../models/EscrowTransaction");
const User = require("../models/User");
const WalletTransaction = require("../models/WalletTransaction");
const Waybill = require("../models/Waybill");
const { paystack } = require("../config/payments");
const { hashOtp } = require("../services/waybillService");
const { sendPhoneOtp } = require("../services/notificationService");
const {
  creditAvailableBalance,
  debitAvailableBalance,
  reserveAvailableBalance,
  settleReservedBalance,
  calculateFeeMinorUnits,
  toMinorUnits
} = require("../services/walletService");

const currency = "NGN";
const feePercent = 3;
const minimumTopUpMinor = 500000;
const maximumTopUpMinor = 300000000;
const minimumWithdrawalMinor = 100000;

function appError(message, statusCode, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

function feeMinor(amountMinor) {
  return calculateFeeMinorUnits(amountMinor, feePercent);
}

function amountInput() {
  return z.object({ amount: z.number().finite().positive() });
}

function publicPayoutAccount(recipient) {
  if (!recipient) return null;
  return {
    bankName: recipient.bankName,
    accountName: recipient.accountName,
    accountNumberLast4: recipient.accountNumberLast4,
    verifiedAt: recipient.verifiedAt
  };
}

function requireVerifiedTransporter(user) {
  if (user.role !== "TRANSPORTER") {
    throw appError("Only transporters can withdraw wallet earnings.", 403, "FORBIDDEN");
  }
  if (user.kyc?.status !== "VERIFIED") {
    throw appError("Complete identity verification before setting up withdrawals.", 403, "KYC_REQUIRED");
  }
  if (!user.phoneVerified) {
    throw appError("Verify your phone number before setting up withdrawals.", 403, "PHONE_NOT_VERIFIED");
  }
}

async function verifiedUserWithPayoutAccount(userId) {
  const user = await User.findById(userId).select("+payoutRecipient");
  if (!user) throw appError("Account not found.", 404, "NOT_FOUND");
  requireVerifiedTransporter(user);
  if (!user.payoutRecipient?.recipientCode) {
    throw appError("Add and verify a bank account before requesting a withdrawal.", 409, "PAYOUT_ACCOUNT_REQUIRED");
  }
  return user;
}

async function verifiedPaystackCharge(reference) {
  const response = await paystack().get(`/transaction/verify/${encodeURIComponent(reference)}`);
  return response.data?.data;
}

async function settleTopUp(transactionId, verifiedCharge) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transaction = await WalletTransaction.findById(transactionId).session(session);
      if (!transaction) throw appError("Wallet top-up was not found.", 404, "NOT_FOUND");
      if (transaction.state === "COMPLETED") return;
      if (transaction.state !== "PENDING" || transaction.type !== "TOP_UP") return;

      const expectedAmount = toMinorUnits(transaction.amount + transaction.fee);
      if (verifiedCharge?.status !== "success" ||
        verifiedCharge.reference !== transaction.providerReference ||
        Number(verifiedCharge.amount) !== expectedAmount ||
        verifiedCharge.currency !== currency) {
        throw appError("The Paystack payment could not be verified for this wallet top-up.", 409, "PAYMENT_NOT_VERIFIED");
      }

      const user = await User.findById(transaction.user).session(session);
      if (!user) throw appError("Wallet owner was not found.", 404, "NOT_FOUND");
      creditAvailableBalance(user, currency, transaction.amount);
      await user.save({ session });

      transaction.state = "COMPLETED";
      transaction.metadata = {
        paystackTransactionId: verifiedCharge.id,
        paidAt: verifiedCharge.paid_at || verifiedCharge.paidAt
      };
      await transaction.save({ session });
    });
  } finally {
    await session.endSession();
  }
}

async function verifyAndSettleTopUp(transaction) {
  const verifiedCharge = await verifiedPaystackCharge(transaction.providerReference);
  if (verifiedCharge?.status !== "success") return false;
  await settleTopUp(transaction.id, verifiedCharge);
  return true;
}

async function settleWithdrawal(reference, succeeded, failureReason, reversed = false) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transaction = await WalletTransaction.findOne({
        providerReference: reference,
        type: "WITHDRAWAL"
      }).session(session);
      if (!transaction) return;

      const user = await User.findById(transaction.user).session(session);
      if (!user) throw appError("Wallet owner was not found.", 404, "NOT_FOUND");
      if (reversed && transaction.state === "COMPLETED") {
        creditAvailableBalance(user, currency, transaction.amount + transaction.fee);
        transaction.state = "REVERSED";
        transaction.failureReason = String(failureReason || "Paystack reversed the transfer.").slice(0, 240);
        await user.save({ session });
        await transaction.save({ session });
        return;
      }
      if (transaction.state !== "PENDING") return;
      settleReservedBalance(user, currency, transaction.amount + transaction.fee, !succeeded);
      await user.save({ session });

      transaction.state = succeeded ? "COMPLETED" : reversed ? "REVERSED" : "FAILED";
      transaction.failureReason = succeeded ? undefined : String(failureReason || "Transfer failed").slice(0, 240);
      await transaction.save({ session });
    });
  } finally {
    await session.endSession();
  }
}

async function handlePaystackEvent(event) {
  const data = event?.data;
  if (!data?.reference) return false;

  if (event.event === "charge.success") {
    const transaction = await WalletTransaction.findOne({
      providerReference: data.reference,
      type: "TOP_UP"
    });
    if (!transaction) return false;
    const verifiedCharge = await verifiedPaystackCharge(transaction.providerReference);
    if (verifiedCharge?.status !== "success") {
      throw appError("Paystack reported a wallet payment that could not be verified.", 409, "PAYMENT_NOT_VERIFIED");
    }
    await settleTopUp(transaction.id, verifiedCharge);
    return true;
  }

  if (["transfer.success", "transfer.failed", "transfer.reversed"].includes(event.event)) {
    const transaction = await WalletTransaction.findOne({
      providerReference: data.reference,
      type: "WITHDRAWAL"
    });
    if (!transaction) return false;
    if (Number(data.amount) !== toMinorUnits(transaction.amount) || data.currency !== currency) {
      throw appError("Paystack transfer details do not match the pending withdrawal.", 409, "TRANSFER_MISMATCH");
    }
    const reversed = event.event === "transfer.reversed";
    const succeeded = event.event === "transfer.success";
    await settleWithdrawal(
      transaction.providerReference,
      succeeded,
      reversed ? "Paystack reversed the transfer." : data.reason,
      reversed
    );
    return true;
  }

  return false;
}

exports.getWallet = async (req, res, next) => {
  try {
    const ownerFilter = req.user.role === "SENDER"
      ? { sender: req.user.id }
      : { transporter: req.user.id };
    const [escrowTransactions, walletTransactions, payoutUser] = await Promise.all([
      EscrowTransaction.find(ownerFilter)
        .sort({ createdAt: -1 })
        .limit(100)
        .populate("waybill", "publicId status origin destination")
        .lean(),
      WalletTransaction.find({ user: req.user.id })
        .sort({ createdAt: -1 })
        .limit(100)
        .populate("waybill", "publicId status origin destination")
        .lean(),
      req.user.role === "TRANSPORTER"
        ? User.findById(req.user.id).select("+payoutRecipient").lean()
        : null
    ]);

    const bookingWaybills = new Set(walletTransactions
      .filter((item) => item.type === "BOOKING_PAYMENT" && item.waybill)
      .map((item) => String(item.waybill._id || item.waybill)));
    const visibleEscrowTransactions = escrowTransactions.filter((item) => {
      if (req.user.role === "TRANSPORTER") {
        return !["MOBILIZATION_RELEASED", "FINAL_RELEASED"].includes(item.stage);
      }
      const waybillId = String(item.waybill?._id || item.waybill);
      return !bookingWaybills.has(waybillId);
    });
    const activity = [
      ...visibleEscrowTransactions.map((item) => ({
        _id: `escrow-${item._id}`,
        type: "ESCROW_ACTIVITY",
        stage: item.stage,
        state: item.state,
        amount: item.amount,
        currency: item.currency,
        waybill: item.waybill,
        createdAt: item.createdAt
      })),
      ...walletTransactions.map((item) => ({
        _id: `wallet-${item._id}`,
        transactionId: String(item._id),
        type: item.type,
        state: item.state,
        amount: item.amount,
        fee: item.fee,
        currency: item.currency,
        waybill: item.waybill,
        reference: item.reference,
        failureReason: ["FAILED", "REVERSED"].includes(item.state) ? item.failureReason : undefined,
        createdAt: item.createdAt
      }))
    ].sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt)).slice(0, 100);

    res.json({
      wallet: {
        balances: req.user.walletBalances || [],
        unallocatedLegacyBalance: {
          available: Number(req.user.availableBalance || 0),
          locked: Number(req.user.lockedBalance || 0)
        }
      },
      payoutBankAccount: publicPayoutAccount(payoutUser?.payoutRecipient),
      transactions: activity
    });
  } catch (error) {
    next(error);
  }
};

exports.initializeTopUp = async (req, res, next) => {
  try {
    const { amount } = amountInput().parse(req.body);
    const principalMinor = toMinorUnits(amount);
    if (principalMinor < minimumTopUpMinor || principalMinor > maximumTopUpMinor) {
      return res.status(400).json({
        error: "INVALID_AMOUNT",
        message: "Top-ups must be between ₦5,000 and ₦3,000,000."
      });
    }

    const fee = feeMinor(principalMinor) / 100;
    const reference = `KL-TOP-${crypto.randomBytes(12).toString("hex")}`;
    const transaction = await WalletTransaction.create({
      user: req.user.id,
      type: "TOP_UP",
      reference,
      providerReference: reference,
      amount: principalMinor / 100,
      fee,
      currency,
      state: "PENDING"
    });

    try {
      const response = await paystack().post("/transaction/initialize", {
        email: req.user.email || `${req.user.id}@karyload.local`,
        amount: principalMinor + feeMinor(principalMinor),
        currency,
        reference,
        metadata: {
          purpose: "WALLET_TOP_UP",
          walletTransactionId: transaction.id,
          userId: req.user.id
        }
      });
      const checkout = response.data?.data;
      if (!checkout?.authorization_url || checkout.reference !== reference) {
        throw appError("Paystack did not return a valid wallet checkout.", 502, "CHECKOUT_UNAVAILABLE");
      }
      res.status(201).json({
        transactionId: transaction.id,
        authorizationUrl: checkout.authorization_url,
        reference,
        amount: transaction.amount,
        fee: transaction.fee,
        total: transaction.amount + transaction.fee,
        currency,
        state: transaction.state
      });
    } catch (providerError) {
      if (providerError.response && providerError.response.status < 500) {
        transaction.state = "FAILED";
        transaction.failureReason = "Paystack could not initialize checkout.";
        await transaction.save();
      }
      next(providerError);
    }
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.verifyTopUp = async (req, res, next) => {
  try {
    const transactionId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.transactionId);
    const transaction = await WalletTransaction.findOne({
      _id: transactionId,
      user: req.user.id,
      type: "TOP_UP"
    });
    if (!transaction) return res.status(404).json({ error: "NOT_FOUND", message: "Wallet top-up not found." });
    if (transaction.state === "PENDING") await verifyAndSettleTopUp(transaction);
    const refreshed = await WalletTransaction.findById(transaction.id);
    res.json({ state: refreshed.state });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.payWithWallet = async (req, res, next) => {
  try {
    const input = z.object({ waybillId: z.string().regex(/^[a-f\d]{24}$/i) }).parse(req.body);
    const session = await mongoose.startSession();
    let result;
    let otp;
    let senderPhone;
    let receiverPhone;
    try {
      await session.withTransaction(async () => {
        const waybill = await Waybill.findOne({
          _id: input.waybillId,
          sender: req.user.id
        }).session(session);
        if (!waybill) throw appError("Waybill not found.", 404, "NOT_FOUND");
        if (!waybill.transporter) {
          throw appError("Assign a transporter before paying for this booking.", 409, "TRANSPORTER_REQUIRED");
        }
        const existingEscrow = await EscrowTransaction.findOne({
          waybill: waybill.id,
          stage: { $in: ["ESCROW_HELD", "MOBILIZATION_RELEASED", "FINAL_RELEASED"] },
          state: "COMPLETED"
        }).session(session);
        if (existingEscrow) {
          const canResendReleaseCode = [
            "ESCROW_HELD",
            "AT_ORIGIN_HUB",
            "DEPARTED_ORIGIN",
            "AT_BORDER_CUSTOMS",
            "CUSTOMS_CLEARED",
            "ARRIVED_DESTINATION_HUB"
          ].includes(waybill.status);
          if (canResendReleaseCode) {
            const sender = await User.findById(req.user.id).session(session);
            if (!sender) throw appError("Wallet owner was not found.", 404, "NOT_FOUND");
            otp = String(crypto.randomInt(100000, 1000000));
            waybill.releaseOtpHash = hashOtp(otp);
            await waybill.save({ session });
            senderPhone = sender.phone;
            receiverPhone = waybill.receiver.phone;
          }
          result = { waybill, alreadyPaid: true, resendReleaseCode: canResendReleaseCode };
          return;
        }
        if (waybill.status !== "PAYMENT_PENDING") {
          throw appError("Waybill is not awaiting payment.", 409, "INVALID_STATE");
        }
        if (waybill.currency !== currency) {
          throw appError("Wallet booking payments are currently available for NGN waybills only.", 400, "UNSUPPORTED_CURRENCY");
        }

        const sender = await User.findById(req.user.id).session(session);
        if (!sender) throw appError("Wallet owner was not found.", 404, "NOT_FOUND");
        debitAvailableBalance(sender, currency, waybill.amount);
        await sender.save({ session });

        otp = String(crypto.randomInt(100000, 1000000));
        waybill.status = "ESCROW_HELD";
        waybill.releaseOtpHash = hashOtp(otp);
        waybill.timeline.push({
          status: "ESCROW_HELD",
          occurredAt: new Date(),
          recordedBy: sender.id,
          note: "Wallet booking payment confirmed"
        });
        await waybill.save({ session });

        const reference = `KL-WPAY-${crypto.randomBytes(12).toString("hex")}`;
        await EscrowTransaction.create([{
          waybill: waybill.id,
          transporter: waybill.transporter,
          sender: sender.id,
          provider: "WALLET",
          providerReference: reference,
          amount: waybill.amount,
          currency,
          stage: "ESCROW_HELD",
          state: "COMPLETED",
          ledgerEntries: [
            { account: "SENDER", direction: "DEBIT", amount: waybill.amount },
            { account: "ESCROW", direction: "CREDIT", amount: waybill.amount }
          ]
        }], { session });
        await WalletTransaction.create([{
          user: sender.id,
          type: "BOOKING_PAYMENT",
          reference,
          waybill: waybill.id,
          amount: waybill.amount,
          currency,
          state: "COMPLETED"
        }], { session });
        if (waybill.conversation) {
          await Conversation.findByIdAndUpdate(waybill.conversation, { bookingPaid: true }, { session });
        }
        senderPhone = sender.phone;
        receiverPhone = waybill.receiver.phone;
        result = { waybill, alreadyPaid: false };
      });
    } finally {
      await session.endSession();
    }

    let otpNotificationPending = false;
    if (!result.alreadyPaid || result.resendReleaseCode) {
      try {
        await Promise.all([sendPhoneOtp(senderPhone, otp), sendPhoneOtp(receiverPhone, otp)]);
      } catch (error) {
        console.error("Wallet booking was secured but release-code delivery failed.", error);
        otpNotificationPending = true;
      }
    }
    res.status(otpNotificationPending ? 202 : 200).json({
      waybill: result.waybill,
      alreadyPaid: result.alreadyPaid,
      otpNotificationPending,
      message: otpNotificationPending
        ? "The booking is paid and secured. The release code could not be delivered; retry to send a new code. Your wallet will not be charged again."
        : result.alreadyPaid
          ? "This booking is already paid and secured. A new release code has been sent."
          : "Your booking is paid and secured in escrow."
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    if (error.code === "INSUFFICIENT_WALLET_BALANCE") error.statusCode = 409;
    next(error);
  }
};

exports.listBanks = async (_req, res, next) => {
  try {
    const response = await paystack().get("/bank", {
      params: { country: "nigeria", currency, perPage: 100 }
    });
    const banks = (response.data?.data || [])
      .filter((bank) => bank.active && bank.code && bank.name)
      .map(({ code, name }) => ({ code, name }))
      .sort((left, right) => left.name.localeCompare(right.name));
    res.json({ banks });
  } catch (error) {
    next(error);
  }
};

exports.resolveBankAccount = async (req, res, next) => {
  try {
    const input = z.object({
      accountNumber: z.string().regex(/^\d{10}$/),
      bankCode: z.string().trim().min(2).max(10)
    }).parse(req.body);
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: "NOT_FOUND", message: "Account not found." });
    requireVerifiedTransporter(user);

    const response = await paystack().get("/bank/resolve", {
      params: { account_number: input.accountNumber, bank_code: input.bankCode }
    });
    const resolved = response.data?.data;
    if (!resolved?.account_name || resolved.account_number !== input.accountNumber) {
      return res.status(422).json({ error: "ACCOUNT_NOT_VERIFIED", message: "Paystack could not verify these bank details." });
    }
    res.json({ accountName: resolved.account_name, accountNumberLast4: input.accountNumber.slice(-4) });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.savePayoutAccount = async (req, res, next) => {
  try {
    const input = z.object({
      accountNumber: z.string().regex(/^\d{10}$/),
      bankCode: z.string().trim().min(2).max(10),
      confirmAccountName: z.literal(true)
    }).parse(req.body);
    const user = await User.findById(req.user.id).select("+payoutRecipient");
    if (!user) return res.status(404).json({ error: "NOT_FOUND", message: "Account not found." });
    requireVerifiedTransporter(user);
    const pendingWithdrawal = await WalletTransaction.findOne({
      user: user.id,
      type: "WITHDRAWAL",
      state: "PENDING"
    });
    if (pendingWithdrawal) {
      return res.status(409).json({
        error: "WITHDRAWAL_PENDING",
        message: "Your bank account cannot be changed while a withdrawal is processing."
      });
    }

    const [bankResponse, accountResponse] = await Promise.all([
      paystack().get("/bank", { params: { country: "nigeria", currency, perPage: 100 } }),
      paystack().get("/bank/resolve", {
        params: { account_number: input.accountNumber, bank_code: input.bankCode }
      })
    ]);
    const bank = (bankResponse.data?.data || []).find((item) => item.code === input.bankCode && item.active);
    const account = accountResponse.data?.data;
    if (!bank || !account?.account_name || account.account_number !== input.accountNumber) {
      return res.status(422).json({ error: "ACCOUNT_NOT_VERIFIED", message: "Paystack could not verify these bank details." });
    }

    const recipientResponse = await paystack().post("/transferrecipient", {
      type: "nuban",
      name: account.account_name,
      account_number: input.accountNumber,
      bank_code: input.bankCode,
      currency
    });
    const recipient = recipientResponse.data?.data;
    if (!recipient?.recipient_code) {
      throw appError("Paystack did not create a verified bank recipient.", 502, "PAYOUT_ACCOUNT_UNAVAILABLE");
    }

    user.payoutRecipient = {
      recipientCode: recipient.recipient_code,
      bankCode: bank.code,
      bankName: bank.name,
      accountName: account.account_name,
      accountNumberLast4: input.accountNumber.slice(-4),
      verifiedAt: new Date()
    };
    await user.save();
    res.status(201).json({ payoutBankAccount: publicPayoutAccount(user.payoutRecipient) });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.createWithdrawal = async (req, res, next) => {
  try {
    const { amount } = amountInput().parse(req.body);
    const principalMinor = toMinorUnits(amount);
    if (principalMinor < minimumWithdrawalMinor) {
      return res.status(400).json({ error: "INVALID_AMOUNT", message: "The minimum withdrawal is ₦1,000." });
    }

    const user = await verifiedUserWithPayoutAccount(req.user.id);
    const pending = await WalletTransaction.findOne({
      user: user.id,
      type: "WITHDRAWAL",
      state: "PENDING"
    });
    if (pending) {
      return res.status(409).json({
        error: "WITHDRAWAL_PENDING",
        message: "A withdrawal is already being processed. Refresh its status before requesting another."
      });
    }

    const fee = feeMinor(principalMinor) / 100;
    const totalDebit = amount + fee;
    const reference = `KL-WDR-${crypto.randomBytes(12).toString("hex")}`;
    const session = await mongoose.startSession();
    let transaction;
    let payoutRecipientCode;
    try {
      await session.withTransaction(async () => {
        const currentUser = await User.findById(user.id).select("+payoutRecipient").session(session);
        if (!currentUser) throw appError("Account not found.", 404, "NOT_FOUND");
        requireVerifiedTransporter(currentUser);
        if (!currentUser.payoutRecipient?.recipientCode) {
          throw appError("Add and verify a bank account before requesting a withdrawal.", 409, "PAYOUT_ACCOUNT_REQUIRED");
        }
        payoutRecipientCode = currentUser.payoutRecipient.recipientCode;
        const pendingInTransaction = await WalletTransaction.findOne({
          user: currentUser.id,
          type: "WITHDRAWAL",
          state: "PENDING"
        }).session(session);
        if (pendingInTransaction) {
          throw appError("A withdrawal is already being processed.", 409, "WITHDRAWAL_PENDING");
        }

        reserveAvailableBalance(currentUser, currency, totalDebit);
        await currentUser.save({ session });
        const created = await WalletTransaction.create([{
          user: currentUser.id,
          type: "WITHDRAWAL",
          reference,
          providerReference: reference,
          amount,
          fee,
          currency,
          state: "PENDING",
          metadata: { recipientCode: payoutRecipientCode }
        }], { session });
        transaction = created[0];
      });
    } finally {
      await session.endSession();
    }

    try {
      const response = await paystack().post("/transfer", {
        source: "balance",
        amount: principalMinor,
        currency,
        recipient: payoutRecipientCode,
        reference,
        reason: "Karyload transporter wallet withdrawal",
        metadata: { walletTransactionId: transaction.id, userId: user.id }
      });
      const transfer = response.data?.data;
      if (!transfer || transfer.reference !== reference ||
        Number(transfer.amount) !== principalMinor || transfer.currency !== currency) {
        throw appError("Paystack returned transfer details that do not match the withdrawal.", 502, "TRANSFER_MISMATCH");
      }
      if (transfer.transfer_code) {
        await WalletTransaction.updateOne(
          { _id: transaction.id, state: "PENDING" },
          { $set: { transferCode: transfer.transfer_code } }
        );
      }
      if (transfer.status === "success") await settleWithdrawal(reference, true);
      else if (transfer.status === "failed") await settleWithdrawal(reference, false, transfer.reason);

      const refreshed = await WalletTransaction.findById(transaction.id).select("-metadata");
      if (refreshed.state === "FAILED" || refreshed.state === "REVERSED") {
        return res.status(502).json({
          error: "TRANSFER_FAILED",
          message: "Paystack could not complete this withdrawal. The reserved amount has been returned to your available balance."
        });
      }
      return res.status(refreshed.state === "COMPLETED" ? 201 : 202).json({
        withdrawal: {
          id: refreshed.id,
          amount: refreshed.amount,
          fee: refreshed.fee,
          totalDebit: refreshed.amount + refreshed.fee,
          currency: refreshed.currency,
          state: refreshed.state
        },
        message: refreshed.state === "COMPLETED"
          ? "Withdrawal sent to your verified bank account."
          : "Withdrawal is being processed. Refresh its status before requesting another."
      });
    } catch (providerError) {
      if (providerError.response && providerError.response.status < 500) {
        await settleWithdrawal(reference, false, "Paystack did not accept the transfer.");
        return res.status(502).json({
          error: "TRANSFER_REJECTED",
          message: "Paystack could not process this withdrawal. The reserved amount has been returned to your available balance."
        });
      }
      return res.status(202).json({
        withdrawal: {
          id: transaction.id,
          amount,
          fee,
          totalDebit,
          currency,
          state: "PENDING"
        },
        message: "Withdrawal status is awaiting Paystack confirmation. Refresh before requesting another."
      });
    }
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    if (error.code === "INSUFFICIENT_WALLET_BALANCE") error.statusCode = 409;
    next(error);
  }
};

exports.refreshWithdrawal = async (req, res, next) => {
  try {
    const transactionId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.transactionId);
    const transaction = await WalletTransaction.findOne({
      _id: transactionId,
      user: req.user.id,
      type: "WITHDRAWAL"
    });
    if (!transaction) return res.status(404).json({ error: "NOT_FOUND", message: "Withdrawal not found." });
    if (transaction.state === "PENDING") {
      const response = await paystack().get(`/transfer/verify/${encodeURIComponent(transaction.providerReference)}`);
      const transfer = response.data?.data;
      if (transfer?.reference !== transaction.providerReference ||
        Number(transfer.amount) !== toMinorUnits(transaction.amount) ||
        transfer.currency !== currency) {
        throw appError("Paystack transfer details do not match this withdrawal.", 409, "TRANSFER_MISMATCH");
      }
      if (transfer.status === "success") await settleWithdrawal(transaction.providerReference, true);
      else if (["failed", "reversed"].includes(transfer.status)) {
        await settleWithdrawal(transaction.providerReference, false, transfer.status, transfer.status === "reversed");
      }
    }
    const refreshed = await WalletTransaction.findById(transaction.id).select("-metadata");
    res.json({
      withdrawal: {
        id: refreshed.id,
        amount: refreshed.amount,
        fee: refreshed.fee,
        totalDebit: refreshed.amount + refreshed.fee,
        currency: refreshed.currency,
        state: refreshed.state,
        failureReason: refreshed.failureReason
      }
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.handlePaystackEvent = handlePaystackEvent;
