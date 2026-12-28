const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const User = require("../models/User");
const { sendPhoneOtp } = require("../services/notificationService");

function signToken(user) {
  return jwt.sign({ role: user.role, tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    subject: user.id,
    expiresIn: process.env.JWT_EXPIRES_IN || "7d"
  });
}

function signPhoneVerificationToken(user) {
  return jwt.sign({ purpose: "phone_verification" }, process.env.JWT_SECRET, {
    subject: user.id,
    expiresIn: "24h"
  });
}

function isPhoneDeliveryError(error) {
  return error.statusCode === 503 && typeof error.code === "string" && error.code.startsWith("PHONE_SMS_");
}

function respondWithPhoneDeliveryError(res, user, error) {
  return res.status(503).json({
    error: error.code,
    message: error.message,
    phone: user.phone,
    verificationToken: signPhoneVerificationToken(user),
    deliveryMode: "unavailable"
  });
}

function otpHash(otp) {
  return crypto.createHash("sha256").update(otp).digest("hex");
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    phoneVerified: user.phoneVerified,
    privacyAlias: user.privacyAlias,
    kyc: user.kyc,
    walletBalances: user.walletBalances || [],
    hasUnallocatedLegacyBalance: Number(user.availableBalance || 0) > 0 || Number(user.lockedBalance || 0) > 0
  };
}

exports.register = async (req, res, next) => {
  try {
    const input = z.object({
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().max(254).email().toLowerCase().optional(),
      phone: z.string().regex(/^\+?[1-9]\d{7,14}$/),
      password: z.string().min(10).max(72),
      role: z.enum(["SENDER", "TRANSPORTER"]),
      termsAccepted: z.literal(true)
    }).parse(req.body);
    if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is required");

    const existing = await User.findOne({ phone: input.phone });
    if (existing) return res.status(409).json({ error: "PHONE_IN_USE", message: "This phone number is already registered" });
    if (input.email) {
      const existingEmail = await User.findOne({ email: input.email });
      if (existingEmail) return res.status(409).json({ error: "EMAIL_IN_USE", message: "This email address is already registered" });
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    const otp = String(crypto.randomInt(100000, 1000000));
    const termsAcceptedAt = input.termsAccepted ? new Date() : undefined;
    const user = await User.create({
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      termsAcceptedAt,
      privacyPolicyAcceptedAt: termsAcceptedAt,
      passwordHash,
      role: input.role,
      phoneOtpHash: otpHash(otp),
      phoneOtpExpiresAt: new Date(Date.now() + 10 * 60 * 1000)
    });

    let delivery;
    try {
      delivery = await sendPhoneOtp(user.phone, otp);
    } catch (error) {
      if (isPhoneDeliveryError(error)) return respondWithPhoneDeliveryError(res, user, error);
      throw error;
    }
    res.status(201).json({
      message: delivery.deliveryMode === "development"
        ? "Enter the development code printed in the backend terminal."
        : "Enter the 6-digit code sent to your phone.",
      user: publicUser(user),
      verificationToken: signPhoneVerificationToken(user),
      deliveryMode: delivery.deliveryMode
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    if (error.code === 11000) {
      if (error.keyPattern?.email || error.keyValue?.email) {
        return res.status(409).json({ error: "EMAIL_IN_USE", message: "This email address is already registered" });
      }
      if (error.keyPattern?.phone || error.keyValue?.phone) {
        return res.status(409).json({ error: "PHONE_IN_USE", message: "This phone number is already registered" });
      }
    }
    next(error);
  }
};

exports.verifyPhone = async (req, res, next) => {
  try {
    const { otp } = z.object({ otp: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const user = await User.findById(req.user.id).select("+phoneOtpHash +phoneOtpExpiresAt");
    if (!user || user.phoneVerified) return res.status(400).json({ error: "INVALID_STATE", message: "Phone is unavailable or already verified" });
    if (!user.phoneOtpExpiresAt || user.phoneOtpExpiresAt < new Date()) {
      return res.status(400).json({ error: "OTP_EXPIRED", message: "Request a new verification code" });
    }
    const candidate = otpHash(otp);
    const valid = user.phoneOtpHash &&
      crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(user.phoneOtpHash, "hex"));
    if (!valid) return res.status(400).json({ error: "INVALID_OTP", message: "Incorrect verification code" });

    const prefix = user.role === "SENDER" ? "KL-SND" : "KL-TSP";
    const suffix = String(crypto.randomInt(1000, 10000));
    user.phoneVerified = true;
    user.phoneOtpHash = undefined;
    user.phoneOtpExpiresAt = undefined;
    user.privacyAlias = `${prefix}-${suffix}`;
    await user.save();
    res.json({ message: "Phone verified", token: signToken(user), user: publicUser(user) });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.resendPhoneOtp = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id).select("+phoneOtpHash +phoneOtpExpiresAt");
    if (!user || user.phoneVerified) return res.status(400).json({ error: "INVALID_STATE", message: "Phone is already verified" });
    const otp = String(crypto.randomInt(100000, 1000000));
    let delivery;
    try {
      delivery = await sendPhoneOtp(user.phone, otp);
    } catch (error) {
      if (isPhoneDeliveryError(error)) return respondWithPhoneDeliveryError(res, user, error);
      throw error;
    }
    user.phoneOtpHash = otpHash(otp);
    user.phoneOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();
    res.json({
      message: delivery.deliveryMode === "development"
        ? "The development code was printed in the backend terminal."
        : "A new verification code was sent.",
      deliveryMode: delivery.deliveryMode
    });
  } catch (error) {
    next(error);
  }
};

exports.changeUnverifiedPhone = async (req, res, next) => {
  try {
    const { phone } = z.object({
      phone: z.string().regex(/^\+?[1-9]\d{7,14}$/)
    }).parse(req.body);
    if (phone === req.user.phone) {
      return res.status(400).json({ error: "PHONE_UNCHANGED", message: "Enter a different phone number" });
    }
    const existing = await User.findOne({ phone });
    if (existing) {
      return res.status(409).json({ error: "PHONE_IN_USE", message: "This phone number is already registered" });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    let delivery;
    try {
      delivery = await sendPhoneOtp(phone, otp);
    } catch (error) {
      if (isPhoneDeliveryError(error)) return respondWithPhoneDeliveryError(res, req.user, error);
      throw error;
    }
    req.user.phone = phone;
    req.user.phoneOtpHash = otpHash(otp);
    req.user.phoneOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await req.user.save();
    res.json({
      phone: req.user.phone,
      message: delivery.deliveryMode === "development"
        ? "The development code was printed in the backend terminal."
        : "A new verification code was sent.",
      deliveryMode: delivery.deliveryMode
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    if (error.code === 11000 && (error.keyPattern?.phone || error.keyValue?.phone)) {
      return res.status(409).json({ error: "PHONE_IN_USE", message: "This phone number is already registered" });
    }
    if (isPhoneDeliveryError(error)) return respondWithPhoneDeliveryError(res, req.user, error);
    next(error);
  }
};

exports.login = async (req, res, next) => {
  try {
    const input = z.object({
      email: z.string().trim().max(254).email().toLowerCase().optional(),
      phone: z.string().regex(/^\+?[1-9]\d{7,14}$/).optional(),
      password: z.string().min(1).max(72)
    }).refine((value) => Boolean(value.email) !== Boolean(value.phone), {
      message: "Provide either an email address or phone number"
    }).parse(req.body);
    const user = await User.findOne(input.email ? { email: input.email } : { phone: input.phone }).select("+passwordHash");
    if (!user || !user.isActive || !(await bcrypt.compare(input.password, user.passwordHash))) {
      return res.status(401).json({ error: "INVALID_CREDENTIALS", message: "Phone or password is incorrect" });
    }
    if (!user.phoneVerified && ["SENDER", "TRANSPORTER"].includes(user.role)) {
      const otp = String(crypto.randomInt(100000, 1000000));
      let delivery;
      try {
        delivery = await sendPhoneOtp(user.phone, otp);
      } catch (error) {
        if (isPhoneDeliveryError(error)) return respondWithPhoneDeliveryError(res, user, error);
        throw error;
      }
      user.phoneOtpHash = otpHash(otp);
      user.phoneOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
      await user.save();
      return res.status(403).json({
        error: "PHONE_NOT_VERIFIED",
        message: delivery.deliveryMode === "development"
          ? "Enter the development code printed in the backend terminal."
          : "A new verification code was sent to your phone.",
        phone: user.phone,
        verificationToken: signPhoneVerificationToken(user),
        deliveryMode: delivery.deliveryMode
      });
    }
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    const input = z.object({
      currentPassword: z.string().min(1).max(72),
      newPassword: z.string().min(10).max(72)
    }).refine((value) => value.currentPassword !== value.newPassword, {
      path: ["newPassword"],
      message: "Choose a password different from your current password"
    }).parse(req.body);
    const user = await User.findById(req.user.id).select("+passwordHash");
    if (!user || !user.isActive) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Account unavailable" });
    }
    if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      return res.status(400).json({ error: "CURRENT_PASSWORD_INVALID", message: "Current password is incorrect" });
    }
    if (await bcrypt.compare(input.newPassword, user.passwordHash)) {
      return res.status(400).json({ error: "PASSWORD_REUSED", message: "Choose a password different from your current password" });
    }

    user.passwordHash = await bcrypt.hash(input.newPassword, 12);
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();
    res.json({
      message: "Password updated. Other signed-in sessions have been logged out.",
      token: signToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.me = async (req, res) => res.json({ user: publicUser(req.user) });
