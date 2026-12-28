const axios = require("axios");

function paystack() {
  if (!process.env.PAYSTACK_SECRET_KEY) throw new Error("PAYSTACK_SECRET_KEY is required");
  return axios.create({
    baseURL: "https://api.paystack.co",
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` }
  });
}

function flutterwave() {
  if (!process.env.FLUTTERWAVE_SECRET_KEY) throw new Error("FLUTTERWAVE_SECRET_KEY is required");
  return axios.create({
    baseURL: "https://api.flutterwave.com/v3",
    headers: { Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}` }
  });
}

module.exports = { paystack, flutterwave };
