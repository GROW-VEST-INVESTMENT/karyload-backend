const express = require("express");
const auth = require("../middleware/auth");
const roleGuard = require("../middleware/roleGuard");
const kycUpload = require("../middleware/kycUpload");
const adminController = require("../controllers/adminController");

const router = express.Router();
router.use(auth);
router.get("/overview", roleGuard("ADMIN"), adminController.overview);
router.get("/users", roleGuard("ADMIN"), adminController.listUsers);
router.get("/shipments", roleGuard("ADMIN"), adminController.shipments);
router.get("/manifest-options", roleGuard("ADMIN"), adminController.manifestOptions);
router.post("/kyc", roleGuard("SENDER", "TRANSPORTER"), kycUpload, adminController.submitKyc);
router.get("/kyc/pending", roleGuard("ADMIN"), adminController.listPendingKyc);
router.post("/kyc/:id/review", roleGuard("ADMIN"), adminController.reviewKyc);
router.post("/manifests", roleGuard("ADMIN"), adminController.createManifest);
router.get("/manifests", roleGuard("ADMIN"), adminController.listManifests);
router.get("/escrow", roleGuard("ADMIN"), adminController.escrowLedger);
router.get("/anti-leakage", roleGuard("ADMIN"), adminController.antiLeakageMessages);

module.exports = router;
