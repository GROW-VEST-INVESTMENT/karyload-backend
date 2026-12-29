const express = require("express");
const rateLimit = require("express-rate-limit");
const auth = require("../middleware/auth");
const phoneVerification = require("../middleware/phoneVerification");
const authController = require("../controllers/authController");

const router = express.Router();
const accountRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false
});
const phoneVerificationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false
});
const passwordChangeRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

router.post("/register", accountRateLimit, authController.register);
router.post("/login", accountRateLimit, authController.login);
router.post("/phone/verify", phoneVerificationRateLimit, phoneVerification, authController.verifyPhone);
router.post("/phone/resend", phoneVerificationRateLimit, phoneVerification, authController.resendPhoneOtp);
router.post("/phone/change", phoneVerificationRateLimit, phoneVerification, authController.changeUnverifiedPhone);
router.get("/me", auth.allowUnverifiedPhone, authController.me);
router.patch("/password", auth, passwordChangeRateLimit, authController.changePassword);

module.exports = router;
