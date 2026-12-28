const express = require("express");
const auth = require("../middleware/auth");
const roleGuard = require("../middleware/roleGuard");
const requireKycSubmission = require("../middleware/requireKycSubmission");
const tripController = require("../controllers/tripController");

const router = express.Router();
router.get("/", tripController.listTrips);
router.get("/mine", auth, roleGuard("TRANSPORTER"), tripController.myTrips);
router.get("/:id", tripController.getTrip);
router.post("/", auth, roleGuard("TRANSPORTER"), requireKycSubmission, tripController.createTrip);
router.patch("/:id", auth, roleGuard("TRANSPORTER"), requireKycSubmission, tripController.updateTrip);
router.delete("/:id", auth, roleGuard("TRANSPORTER"), tripController.cancelTrip);

module.exports = router;
