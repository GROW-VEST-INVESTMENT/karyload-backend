const express = require("express");
const rateLimit = require("express-rate-limit");
const auth = require("../middleware/auth");
const roleGuard = require("../middleware/roleGuard");
const requireKycSubmission = require("../middleware/requireKycSubmission");
const paymentController = require("../controllers/paymentController");
const walletController = require("../controllers/walletController");

const router = express.Router();
const walletTopUpLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false
});
const walletWithdrawalLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false
});
const bankLookupLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

router.post("/webhooks/paystack", paymentController.paystackWebhook);
router.post("/webhooks/flutterwave", paymentController.flutterwaveWebhook);
router.get("/wallet", auth.allowUnverifiedPhone, roleGuard("SENDER", "TRANSPORTER"), walletController.getWallet);
router.post("/initialize", auth, roleGuard("SENDER"), requireKycSubmission, paymentController.initialize);
router.post("/wallet/top-ups", auth.allowUnverifiedPhone, roleGuard("SENDER"), walletTopUpLimit, walletController.initializeTopUp);
router.post("/wallet/top-ups/:transactionId/verify", auth.allowUnverifiedPhone, roleGuard("SENDER"), walletTopUpLimit, walletController.verifyTopUp);
router.post("/wallet/bookings/pay", auth, roleGuard("SENDER"), requireKycSubmission, walletWithdrawalLimit, walletController.payWithWallet);
router.get("/wallet/banks", auth, roleGuard("TRANSPORTER"), bankLookupLimit, walletController.listBanks);
router.post("/wallet/banks/resolve", auth, roleGuard("TRANSPORTER"), bankLookupLimit, walletController.resolveBankAccount);
router.put("/wallet/banks", auth, roleGuard("TRANSPORTER"), bankLookupLimit, walletController.savePayoutAccount);
router.post("/wallet/withdrawals", auth, roleGuard("TRANSPORTER"), walletWithdrawalLimit, walletController.createWithdrawal);
router.get("/wallet/withdrawals/:transactionId", auth, roleGuard("TRANSPORTER"), walletController.refreshWithdrawal);

module.exports = router;
