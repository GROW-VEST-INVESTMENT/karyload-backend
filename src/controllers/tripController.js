const { z } = require("zod");
const TripPost = require("../models/TripPost");
const Waybill = require("../models/Waybill");

exports.createTrip = async (req, res, next) => {
  try {
    const input = z.object({
      origin: z.object({ city: z.string().trim().min(1), country: z.string().trim().min(2) }),
      destination: z.object({ city: z.string().trim().min(1), country: z.string().trim().min(2) }),
      departureAt: z.coerce.date().refine((date) => date > new Date(), "Departure must be in the future"),
      availableCapacityPercent: z.number().int().min(0).max(100),
      vehicleType: z.string().trim().min(2),
      basePrice: z.number().nonnegative(),
      currency: z.string().trim().length(3),
      description: z.string().trim().max(500).optional()
    }).parse(req.body);
    const trip = await TripPost.create({ ...input, transporter: req.user.id });
    res.status(201).json({ trip });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.listTrips = async (req, res, next) => {
  try {
    const input = z.object({
      originCountry: z.string().trim().optional(),
      destinationCountry: z.string().trim().optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(20)
    }).parse(req.query);
    const filter = { status: "OPEN", departureAt: { $gt: new Date() } };
    if (input.originCountry) filter["origin.country"] = input.originCountry;
    if (input.destinationCountry) filter["destination.country"] = input.destinationCountry;
    const [trips, total] = await Promise.all([
      TripPost.find(filter).populate("transporter", "privacyAlias fullName kyc.status").sort({ departureAt: 1 })
        .skip((input.page - 1) * input.limit).limit(input.limit),
      TripPost.countDocuments(filter)
    ]);
    res.json({ trips, pagination: { page: input.page, limit: input.limit, total } });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.getTrip = async (req, res, next) => {
  try {
    const trip = await TripPost.findById(req.params.id).populate("transporter", "privacyAlias kyc.status");
    if (!trip) return res.status(404).json({ error: "NOT_FOUND", message: "Trip not found" });
    res.json({ trip });
  } catch (error) { next(error); }
};

exports.myTrips = async (req, res, next) => {
  try {
    const trips = await TripPost.find({ transporter: req.user.id }).sort({ departureAt: -1 });
    res.json({ trips });
  } catch (error) {
    next(error);
  }
};

exports.updateTrip = async (req, res, next) => {
  try {
    const input = z.object({
      origin: z.object({ city: z.string().trim().min(1), country: z.string().trim().min(2) }),
      destination: z.object({ city: z.string().trim().min(1), country: z.string().trim().min(2) }),
      departureAt: z.coerce.date().refine((date) => date > new Date(), "Departure must be in the future"),
      availableCapacityPercent: z.number().int().min(0).max(100),
      vehicleType: z.string().trim().min(2),
      basePrice: z.number().nonnegative(),
      currency: z.string().trim().length(3),
      description: z.string().trim().max(500)
    }).partial().refine((value) => Object.keys(value).length > 0, "Provide at least one trip field").parse(req.body);

    const trip = await TripPost.findOne({ _id: req.params.id, transporter: req.user.id });
    if (!trip) return res.status(404).json({ error: "NOT_FOUND", message: "Trip not found" });
    if (trip.status !== "OPEN" || trip.departureAt <= new Date()) {
      return res.status(409).json({ error: "TRIP_LOCKED", message: "Only open trips with a future departure can be edited" });
    }
    if (await Waybill.exists({ tripPost: trip.id })) {
      return res.status(409).json({ error: "TRIP_HAS_BOOKINGS", message: "A trip with a shipment booking cannot be edited" });
    }

    Object.assign(trip, input);
    await trip.save();
    res.json({ trip });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.cancelTrip = async (req, res, next) => {
  try {
    const trip = await TripPost.findOne({ _id: req.params.id, transporter: req.user.id });
    if (!trip) return res.status(404).json({ error: "NOT_FOUND", message: "Trip not found" });
    if (trip.status !== "OPEN") {
      return res.status(409).json({ error: "TRIP_NOT_OPEN", message: "Only open trips can be cancelled" });
    }
    if (await Waybill.exists({ tripPost: trip.id })) {
      return res.status(409).json({ error: "TRIP_HAS_BOOKINGS", message: "Resolve shipment bookings before cancelling this trip" });
    }

    trip.status = "CANCELLED";
    await trip.save();
    res.json({ trip });
  } catch (error) {
    next(error);
  }
};
