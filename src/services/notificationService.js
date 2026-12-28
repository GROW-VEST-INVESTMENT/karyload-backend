function emit(io, room, event, payload) {
  if (io) io.to(room).emit(event, payload);
}

async function sendPhoneOtp(phone, otp) {
  if (process.env.TERMII_API_KEY) {
    const axios = require("axios");
    try {
      await axios.post("https://api.ng.termii.com/api/sms/send", {
        to: phone,
        from: process.env.TERMII_SENDER_ID || "KARYLOAD",
        sms: `Your Karyload verification code is ${otp}. It expires in 10 minutes.`,
        type: "plain",
        channel: "generic",
        api_key: process.env.TERMII_API_KEY
      });
    } catch (_error) {
      const error = new Error("Unable to send the verification SMS. Please try again later.");
      error.statusCode = 503;
      error.code = "PHONE_SMS_DELIVERY_FAILED";
      error.expose = true;
      throw error;
    }
    return { deliveryMode: "sms" };
  }
  if (process.env.NODE_ENV === "development" && process.env.DEV_OTP_ENABLED === "true") {
    console.info(`[Karyload development OTP] ${otp}`);
    return { deliveryMode: "development" };
  }
  const error = new Error("Phone verification SMS is not configured. Set TERMII_API_KEY or enable DEV_OTP_ENABLED for local development.");
  error.statusCode = 503;
  error.code = "PHONE_SMS_PROVIDER_NOT_CONFIGURED";
  error.expose = true;
  throw error;
}

module.exports = { emit, sendPhoneOtp };
