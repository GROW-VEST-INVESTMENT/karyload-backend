const crypto = require("crypto");
const Waybill = require("../models/Waybill");

function generatePublicId() {
  return `KL-${crypto.randomInt(10000, 100000)}`;
}

async function createUniquePublicId() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const publicId = generatePublicId();
    if (!(await Waybill.exists({ publicId }))) return publicId;
  }
  throw new Error("Unable to allocate a unique waybill ID");
}

function hashOtp(otp) {
  if (!/^\d{6}$/.test(otp)) throw new Error("Release OTP must be exactly 6 digits");
  return crypto.createHash("sha256").update(otp).digest("hex");
}

function verifyOtp(plainOtp, storedHash) {
  if (!storedHash) return false;
  const candidate = crypto.createHash("sha256").update(String(plainOtp)).digest();
  const stored = Buffer.from(storedHash, "hex");
  return stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
}

module.exports = { createUniquePublicId, generatePublicId, hashOtp, verifyOtp };
