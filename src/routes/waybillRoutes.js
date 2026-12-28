const express = require("express");
const auth = require("../middleware/auth");
const roleGuard = require("../middleware/roleGuard");
const requireKycSubmission = require("../middleware/requireKycSubmission");
const waybillController = require("../controllers/waybillController");

const router = express.Router();
router.get("/track/:publicId", waybillController.trackPublic);
router.use(auth);
router.post("/", roleGuard("SENDER"), requireKycSubmission, waybillController.createDraft);
router.get("/mine", roleGuard("SENDER"), waybillController.myWaybills);
router.get("/assigned", roleGuard("TRANSPORTER"), waybillController.assignedWaybills);
router.get("/hub/eligible", roleGuard("ADMIN", "HUB_AGENT"), waybillController.eligibleHubIntake);
router.post("/hub/intake", roleGuard("ADMIN", "HUB_AGENT"), waybillController.hubIntake);
router.post("/:id/checkpoint", roleGuard("TRANSPORTER"), waybillController.checkpoint);
router.post("/:id/depart", roleGuard("TRANSPORTER"), waybillController.departManifest);
router.post("/:id/deliver", roleGuard("TRANSPORTER"), waybillController.confirmOtp);

module.exports = router;
