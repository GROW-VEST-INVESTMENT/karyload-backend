const express = require("express");
const auth = require("../middleware/auth");
const roleGuard = require("../middleware/roleGuard");
const requireKycSubmission = require("../middleware/requireKycSubmission");
const paymentController = require("../controllers/paymentController");

const router = express.Router();
router.post("/webhooks/paystack", paymentController.paystackWebhook);
router.post("/webhooks/flutterwave", paymentController.flutterwaveWebhook);
router.get("/wallet", auth, roleGuard("SENDER", "TRANSPORTER"), paymentController.wallet);
router.post("/initialize", auth, roleGuard("SENDER"), requireKycSubmission, paymentController.initialize);

module.exports = router;
