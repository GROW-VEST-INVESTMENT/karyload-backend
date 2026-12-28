const { z } = require("zod");
const cloudinary = require("../config/cloudinary");
const Waybill = require("../models/Waybill");
const TripPost = require("../models/TripPost");
const { createUniquePublicId, verifyOtp } = require("../services/waybillService");
const { releaseMobilization, releaseFinal } = require("../services/escrowService");

exports.createDraft = async (req, res, next) => {
  try {
    const input = z.object({
      tripPostId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      conversationId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      receiver: z.object({
        name: z.string().trim().min(2),
        phone: z.string().regex(/^\+?[1-9]\d{7,14}$/),
        address: z.string().trim().min(5)
      }),
      cargo: z.object({
        summary: z.string().trim().min(3),
        declaredWeightKg: z.number().positive(),
        dimensionsCm: z.object({
          length: z.number().positive(),
          width: z.number().positive(),
          height: z.number().positive()
        }).optional(),
        value: z.number().nonnegative().optional()
      }),
      origin: z.object({ city: z.string().trim().min(1), country: z.string().trim().min(2) }),
      destination: z.object({ city: z.string().trim().min(1), country: z.string().trim().min(2) }),
      amount: z.number().positive(),
      currency: z.string().trim().length(3)
    }).parse(req.body);

    let transporter;
    if (input.tripPostId) {
      const trip = await TripPost.findById(input.tripPostId);
      if (!trip || trip.status !== "OPEN") return res.status(404).json({ error: "TRIP_UNAVAILABLE", message: "Trip is unavailable" });
      transporter = trip.transporter;
    }
    const publicId = await createUniquePublicId();
    const waybill = await Waybill.create({
      publicId,
      qrPayload: JSON.stringify({ publicId, type: "KARYLOAD_WAYBILL", version: 1 }),
      sender: req.user.id,
      receiver: input.receiver,
      transporter,
      tripPost: input.tripPostId,
      conversation: input.conversationId,
      cargo: input.cargo,
      origin: input.origin,
      destination: input.destination,
      amount: input.amount,
      currency: input.currency.toUpperCase(),
      status: "PAYMENT_PENDING",
      timeline: [{ status: "PAYMENT_PENDING", occurredAt: new Date(), recordedBy: req.user.id }]
    });
    res.status(201).json({ waybill });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.myWaybills = async (req, res) => {
  const waybills = await Waybill.find({ sender: req.user.id }).sort({ createdAt: -1 }).populate("transporter", "privacyAlias");
  res.json({ waybills });
};

exports.assignedWaybills = async (req, res, next) => {
  try {
    const waybills = await Waybill.find({
      transporter: req.user.id,
      status: { $nin: ["PAYMENT_PENDING", "CANCELLED", "REFUND_PENDING"] }
    })
      .sort({ updatedAt: -1 })
      .populate("sender", "privacyAlias fullName")
      .populate("tripPost", "origin destination departureAt");
    res.json({ waybills });
  } catch (error) {
    next(error);
  }
};

exports.trackPublic = async (req, res) => {
  const waybill = await Waybill.findOne({ publicId: req.params.publicId.toUpperCase() })
    .select("publicId status timeline cargo.summary origin destination transporter createdAt")
    .populate("transporter", "privacyAlias");
  if (!waybill) return res.status(404).json({ error: "NOT_FOUND", message: "Waybill not found" });
  res.json({
    waybill: {
      publicId: waybill.publicId,
      status: waybill.status,
      timeline: waybill.timeline,
      cargoSummary: waybill.cargo?.summary,
      origin: waybill.origin,
      destination: waybill.destination,
      transporterAlias: waybill.transporter?.privacyAlias,
      createdAt: waybill.createdAt
    }
  });
};

exports.eligibleHubIntake = async (req, res, next) => {
  try {
    const input = z.object({
      q: z.string().trim().max(100).default("")
    }).parse(req.query);
    const filter = { status: "ESCROW_HELD" };
    if (input.q) {
      const escapedQuery = input.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.publicId = { $regex: escapedQuery, $options: "i" };
    }
    const waybills = await Waybill.find(filter)
      .select("publicId origin destination cargo.summary cargo.declaredWeightKg")
      .sort({ createdAt: 1 })
      .limit(100);
    res.json({ waybills });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.hubIntake = async (req, res, next) => {
  try {
    const input = z.object({
      publicId: z.string().regex(/^KL-\d{5}$/),
      measuredWeightKg: z.number().positive(),
      dimensionsCm: z.object({ length: z.number().positive(), width: z.number().positive(), height: z.number().positive() }),
      sealNumber: z.string().trim().max(80).optional().default(""),
      photos: z.array(z.string().min(20)).min(2).max(2),
      approved: z.boolean(),
      inspectionNote: z.string().trim().max(500).optional().default("")
    }).superRefine((value, context) => {
      if (value.approved && value.sealNumber.length < 4) {
        context.addIssue({ code: "custom", path: ["sealNumber"], message: "Seal number must be at least 4 characters" });
      }
      if (!value.approved && value.inspectionNote.length < 4) {
        context.addIssue({ code: "custom", path: ["inspectionNote"], message: "Add a reason for rejecting the intake" });
      }
    }).parse(req.body);
    if (!["ADMIN", "HUB_AGENT"].includes(req.user.role)) return res.status(403).json({ error: "FORBIDDEN", message: "Hub role required" });
    const waybill = await Waybill.findOne({ publicId: input.publicId });
    if (!waybill) return res.status(404).json({ error: "NOT_FOUND", message: "Waybill not found" });
    if (waybill.status !== "ESCROW_HELD") {
      return res.status(409).json({ error: "INVALID_STATE", message: "Waybill is not ready for hub intake" });
    }
    const photoUrls = await Promise.all(input.photos.map((photo) =>
      cloudinary.uploader.upload(photo, { folder: "karyload/hub-intake", resource_type: "image" })
    ));
    waybill.intake = {
      inspectedBy: req.user.id,
      inspectedAt: new Date(),
      photoUrls: photoUrls.map((result) => result.secure_url),
      sealNumber: input.approved ? input.sealNumber : undefined,
      sealedAt: input.approved ? new Date() : undefined,
      approved: input.approved
    };
    waybill.cargo.measuredWeightKg = input.measuredWeightKg;
    waybill.cargo.dimensionsCm = input.dimensionsCm;
    if (input.approved) {
      waybill.status = "AT_ORIGIN_HUB";
      waybill.timeline.push({
        status: "AT_ORIGIN_HUB",
        occurredAt: new Date(),
        recordedBy: req.user.id,
        note: input.inspectionNote || "Cargo inspected and tamper-sealed"
      });
    } else {
      waybill.status = "DISPUTED";
      waybill.timeline.push({
        status: "DISPUTED",
        occurredAt: new Date(),
        recordedBy: req.user.id,
        note: input.inspectionNote
      });
    }
    await waybill.save();
    res.json({ waybill });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.checkpoint = async (req, res, next) => {
  try {
    const input = z.object({
      status: z.enum(["DEPARTED_ORIGIN", "AT_BORDER_CUSTOMS", "CUSTOMS_CLEARED", "ARRIVED_DESTINATION_HUB"]),
      location: z.object({ country: z.string().optional(), city: z.string().optional() }).optional(),
      note: z.string().trim().max(500).optional()
    }).parse(req.body);
    const identifier = req.params.id;
    const waybill = /^[a-f\d]{24}$/i.test(identifier)
      ? await Waybill.findById(identifier)
      : await Waybill.findOne({ publicId: identifier.toUpperCase() });
    if (!waybill) return res.status(404).json({ error: "NOT_FOUND", message: "Waybill not found" });
    if (String(waybill.transporter) !== String(req.user.id)) {
      return res.status(403).json({ error: "FORBIDDEN", message: "You are not assigned to this waybill" });
    }
    if (input.status === "DEPARTED_ORIGIN") {
      const payout = await releaseMobilization(waybill.id, req.user.id, req.user.id);
      const updatedWaybill = await Waybill.findById(waybill.id);
      req.app.get("io")?.to(`conversation:${waybill.conversation}`).emit("waybill:update", updatedWaybill);
      return res.json({ waybill: updatedWaybill, payout });
    }

    const nextStatuses = {
      AT_BORDER_CUSTOMS: ["DEPARTED_ORIGIN"],
      CUSTOMS_CLEARED: ["AT_BORDER_CUSTOMS"],
      ARRIVED_DESTINATION_HUB: ["CUSTOMS_CLEARED"]
    };
    if (!nextStatuses[input.status]?.includes(waybill.status)) {
      return res.status(409).json({
        error: "INVALID_CHECKPOINT",
        message: `${input.status.replaceAll("_", " ")} cannot follow ${waybill.status.replaceAll("_", " ")}`
      });
    }
    waybill.status = input.status;
    waybill.timeline.push({
      status: input.status,
      occurredAt: new Date(),
      location: input.location,
      note: input.note,
      recordedBy: req.user.id
    });
    await waybill.save();
    req.app.get("io")?.to(`conversation:${waybill.conversation}`).emit("waybill:update", waybill);
    res.json({ waybill });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.confirmOtp = async (req, res, next) => {
  try {
    const input = z.object({ otp: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const identifier = req.params.id;
    const waybill = /^[a-f\d]{24}$/i.test(identifier)
      ? await Waybill.findById(identifier).select("+releaseOtpHash")
      : await Waybill.findOne({ publicId: identifier.toUpperCase() }).select("+releaseOtpHash");
    if (!waybill) return res.status(404).json({ error: "NOT_FOUND", message: "Waybill not found" });
    if (String(waybill.transporter) !== String(req.user.id)) {
      return res.status(403).json({ error: "FORBIDDEN", message: "You are not assigned to this waybill" });
    }
    if (!verifyOtp(input.otp, waybill.releaseOtpHash)) {
      return res.status(400).json({ error: "INVALID_OTP", message: "Incorrect release OTP" });
    }
    const payout = await releaseFinal(waybill.id, req.user.id, req.user.id);
    res.json({ message: "Delivery confirmed and remaining escrow released", payout });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.departManifest = async (req, res, next) => {
  try {
    const identifier = req.params.id;
    const waybill = /^[a-f\d]{24}$/i.test(identifier)
      ? await Waybill.findById(identifier)
      : await Waybill.findOne({ publicId: identifier.toUpperCase() });
    if (!waybill) return res.status(404).json({ error: "NOT_FOUND", message: "Waybill not found" });
    const payout = await releaseMobilization(waybill.id, req.user.id, req.user.id);
    const updatedWaybill = await Waybill.findById(waybill.id);
    req.app.get("io")?.to(`conversation:${waybill.conversation}`).emit("waybill:update", updatedWaybill);
    res.json({ message: "Mobilization payout released", waybill: updatedWaybill, payout });
  } catch (error) {
    next(error);
  }
};
