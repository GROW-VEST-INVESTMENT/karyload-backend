const crypto = require("crypto");
const { z } = require("zod");
const cloudinary = require("../config/cloudinary");
const User = require("../models/User");
const Waybill = require("../models/Waybill");
const TripPost = require("../models/TripPost");
const MasterManifest = require("../models/MasterManifest");
const EscrowTransaction = require("../models/EscrowTransaction");
const Message = require("../models/Message");
const { REDACTED } = require("../services/regexMasker");

function hasCloudinaryCredentials() {
  return [
    process.env.CLOUDINARY_CLOUD_NAME,
    process.env.CLOUDINARY_API_KEY,
    process.env.CLOUDINARY_API_SECRET
  ].every((value) => {
    const credential = value?.trim();
    return credential && !/^(?:replace|your[-_ ]|<)/i.test(credential) && !/[<>]/.test(credential);
  });
}

function cloudinaryConfigurationError() {
  const error = new Error("Document uploads are unavailable. Check the Cloudinary credentials in backend/.env, then restart the backend.");
  error.statusCode = 503;
  error.code = "KYC_UPLOAD_CONFIGURATION_ERROR";
  error.expose = true;
  return error;
}

exports.overview = async (_req, res, next) => {
  try {
    const [pendingKyc, activeShipments, disputedShipments, escrow, activeSenders, activeTransporters] = await Promise.all([
      User.countDocuments({ "kyc.status": "PENDING" }),
      Waybill.countDocuments({ status: { $nin: ["DELIVERED", "CANCELLED", "DISPUTED", "DRAFT"] } }),
      Waybill.countDocuments({ status: "DISPUTED" }),
      EscrowTransaction.aggregate([
        { $match: { state: "COMPLETED", stage: { $in: ["ESCROW_HELD", "MOBILIZATION_RELEASED", "FINAL_RELEASED"] } } },
        { $group: { _id: "$currency", heldAmount: { $sum: "$amount" } } }
      ]),
      User.countDocuments({ role: "SENDER", isActive: true }),
      User.countDocuments({ role: "TRANSPORTER", isActive: true })
    ]);
    res.json({ overview: { pendingKyc, activeShipments, disputedShipments, escrow, users: { activeSenders, activeTransporters } } });
  } catch (error) { next(error); }
};

exports.listUsers = async (req, res, next) => {
  try {
    const input = z.object({
      q: z.string().trim().max(100).default(""),
      role: z.enum(["ALL", "SENDER", "TRANSPORTER"]).default("ALL"),
      status: z.enum(["ALL", "ACTIVE", "INACTIVE"]).default("ALL"),
      kycStatus: z.enum(["ALL", "NOT_SUBMITTED", "PENDING", "VERIFIED", "REJECTED"]).default("ALL"),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25)
    }).parse(req.query);
    const filter = { role: { $in: input.role === "ALL" ? ["SENDER", "TRANSPORTER"] : [input.role] } };
    if (input.status !== "ALL") filter.isActive = input.status === "ACTIVE";
    const conditions = [];
    if (input.kycStatus === "NOT_SUBMITTED") {
      conditions.push({ $or: [{ "kyc.status": "NOT_SUBMITTED" }, { "kyc.status": { $exists: false } }] });
    } else if (input.kycStatus !== "ALL") {
      filter["kyc.status"] = input.kycStatus;
    }
    if (input.q) {
      const escapedQuery = input.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const search = new RegExp(escapedQuery, "i");
      conditions.push({ $or: [
        { fullName: search },
        { email: search },
        { phone: search },
        { privacyAlias: search }
      ] });
    }
    if (conditions.length) filter.$and = conditions;
    const [users, total] = await Promise.all([
      User.find(filter)
        .select("fullName email phone phoneVerified role privacyAlias kyc.status isActive createdAt")
        .sort({ createdAt: -1, _id: -1 })
        .skip((input.page - 1) * input.limit)
        .limit(input.limit),
      User.countDocuments(filter)
    ]);
    res.json({
      users,
      total,
      page: input.page,
      limit: input.limit,
      totalPages: Math.ceil(total / input.limit)
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.shipments = async (req, res, next) => {
  try {
    const statuses = [
      "DRAFT", "PAYMENT_PENDING", "PAYMENT_CONFIRMED", "ESCROW_HELD", "AT_ORIGIN_HUB",
      "IN_TRANSIT", "DEPARTED_ORIGIN", "AT_BORDER_CUSTOMS", "CUSTOMS_CLEARED",
      "ARRIVED_DESTINATION_HUB", "DELIVERED", "DISPUTED", "CANCELLED", "REFUND_PENDING"
    ];
    const input = z.object({
      q: z.string().trim().max(100).default(""),
      status: z.enum(["ALL", "ACTIVE", ...statuses]).default("ACTIVE"),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25)
    }).parse(req.query);
    const filter = {};
    if (input.status === "ACTIVE") filter.status = { $nin: ["DELIVERED", "CANCELLED", "DISPUTED", "DRAFT"] };
    else if (input.status !== "ALL") filter.status = input.status;
    if (input.q) {
      const escapedQuery = input.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const search = new RegExp(escapedQuery, "i");
      filter.$or = [
        { publicId: search },
        { "origin.city": search },
        { "origin.country": search },
        { "destination.city": search },
        { "destination.country": search }
      ];
    }
    const [shipments, total] = await Promise.all([
      Waybill.find(filter)
        .select("publicId status sender transporter origin destination cargo.summary amount currency createdAt updatedAt")
        .populate("sender", "fullName privacyAlias")
        .populate("transporter", "fullName privacyAlias")
        .sort({ updatedAt: -1, _id: -1 })
        .skip((input.page - 1) * input.limit)
        .limit(input.limit),
      Waybill.countDocuments(filter)
    ]);
    res.json({
      shipments,
      total,
      page: input.page,
      limit: input.limit,
      totalPages: Math.ceil(total / input.limit)
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.manifestOptions = async (_req, res, next) => {
  try {
    const transporters = await User.find({
      role: "TRANSPORTER",
      isActive: true,
      "kyc.status": "VERIFIED"
    }).select("fullName privacyAlias").sort({ fullName: 1 }).limit(500);
    const [trips, waybills] = await Promise.all([
      TripPost.find({
        status: "OPEN",
        departureAt: { $gte: new Date() },
        transporter: { $in: transporters.map((transporter) => transporter._id) }
      }).populate("transporter", "fullName privacyAlias").sort({ departureAt: 1 }).limit(500),
      Waybill.find({ status: "AT_ORIGIN_HUB", manifest: null })
        .select("publicId origin destination cargo.summary cargo.measuredWeightKg")
        .sort({ createdAt: 1 }).limit(500)
    ]);
    res.json({ trips, waybills });
  } catch (error) {
    next(error);
  }
};

exports.listPendingKyc = async (_req, res, next) => {
  try {
    const users = await User.find({ "kyc.status": "PENDING" })
      .select("fullName phone role kyc privacyAlias createdAt")
      .sort({ createdAt: 1 });
    const expiresAt = Math.floor(Date.now() / 1000) + 15 * 60;
    const signAsset = (publicId, format) => publicId && format
      ? cloudinary.utils.private_download_url(publicId, format, {
        type: "authenticated",
        resource_type: "image",
        expires_at: expiresAt
      })
      : undefined;
    res.json({
      users: users.map((user) => {
        const kyc = user.kyc.toObject();
        return {
          ...user.toObject(),
          kyc: {
            ...kyc,
            documentUrl: signAsset(kyc.documentPublicId, kyc.documentFormat)
              || signAsset(kyc.licensePublicId, kyc.licenseFormat)
              || kyc.documentUrl,
            licenseUrl: signAsset(kyc.licensePublicId, kyc.licenseFormat) || kyc.licenseUrl,
            vehiclePhotoUrls: kyc.vehiclePhotoPublicIds?.length
              ? kyc.vehiclePhotoPublicIds.map((id, index) => signAsset(id, kyc.vehiclePhotoFormats?.[index]))
              : kyc.vehiclePhotos
          }
        };
      })
    });
  } catch (error) {
    next(error);
  }
};

exports.reviewKyc = async (req, res, next) => {
  try {
    const input = z.object({
      status: z.enum(["VERIFIED", "REJECTED"]),
      rejectionReason: z.string().trim().max(500).optional()
    }).superRefine((value, context) => {
      if (value.status === "REJECTED" && (!value.rejectionReason || value.rejectionReason.length < 4)) {
        context.addIssue({ code: "custom", path: ["rejectionReason"], message: "A rejection reason is required" });
      }
    }).parse(req.body);
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: "NOT_FOUND", message: "User not found" });
    if (user.kyc.status !== "PENDING") return res.status(409).json({ error: "INVALID_STATE", message: "KYC is not pending" });
    user.kyc.status = input.status;
    user.kyc.reviewedBy = req.user.id;
    user.kyc.reviewedAt = new Date();
    user.kyc.rejectionReason = input.status === "REJECTED" ? input.rejectionReason : undefined;
    if (input.status === "VERIFIED" && !user.privacyAlias) {
      const prefix = user.role === "SENDER" ? "KL-SND" : "KL-TSP";
      user.privacyAlias = `${prefix}-${crypto.randomInt(1000, 10000)}`;
    }
    await user.save();
    res.json({ user });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.submitKyc = async (req, res, next) => {
  try {
    if (["PENDING", "VERIFIED"].includes(req.user.kyc.status)) {
      return res.status(409).json({ error: "INVALID_STATE", message: "KYC has already been submitted for review" });
    }

    let details;
    try {
      details = JSON.parse(req.body.details);
    } catch (_error) {
      return res.status(400).json({ error: "INVALID_KYC", message: "KYC details are missing or invalid" });
    }

    const senderSchema = z.object({
        documentType: z.enum(["NIN", "BVN", "NATIONAL_ID", "PASSPORT"]),
        documentNumber: z.string().trim().min(4).max(64)
      }).superRefine((input, context) => {
        if (["NIN", "BVN"].includes(input.documentType) && !/^\d{11}$/.test(input.documentNumber)) {
          context.addIssue({
            code: "custom",
            path: ["documentNumber"],
            message: `${input.documentType} must contain exactly 11 digits`
          });
        }
      });
    const schema = req.user.role === "SENDER"
      ? senderSchema
      : z.object({
        documentNumber: z.string().trim().min(4).max(64),
        vehiclePlate: z.string().trim().min(2).max(20),
        corridorDetails: z.array(z.string().trim().min(2).max(120)).min(1).max(10)
      });
    const parsed = schema.safeParse(details);
    if (!parsed.success) {
      return res.status(400).json({ error: "INVALID_KYC", message: parsed.error.issues[0]?.message || "Check the KYC details and try again" });
    }

    const document = req.files?.document?.[0];
    const vehiclePhotos = req.files?.vehiclePhotos || [];
    if (!document || (req.user.role === "SENDER" && vehiclePhotos.length) ||
      (req.user.role === "TRANSPORTER" && vehiclePhotos.length !== 2)) {
      return res.status(400).json({
        error: "INVALID_UPLOAD",
        message: req.user.role === "TRANSPORTER"
          ? "Upload a driver's licence image and two vehicle photos."
          : "Upload an image of your selected identity document."
      });
    }
    if (!hasCloudinaryCredentials()) {
      return res.status(503).json({
        error: "KYC_UPLOAD_CONFIGURATION_ERROR",
        message: "Document uploads are unavailable. Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in backend/.env, then restart the backend."
      });
    }

    function uploadPrivateImage(file) {
      return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
          folder: `karyload/kyc/${req.user.id}`,
          resource_type: "image",
          type: "authenticated",
          allowed_formats: ["jpg", "jpeg", "png", "webp"]
        }, (error, result) => {
          if (error) {
            if (error.http_code === 401 || /unknown api key|invalid signature|unknown cloud name/i.test(error.message || "")) {
              return reject(cloudinaryConfigurationError());
            }
            return reject(error);
          }
          if (!result?.public_id || !result.format) return reject(new Error("KYC image upload did not return an asset"));
          resolve({ publicId: result.public_id, format: result.format });
        });
        stream.end(file.buffer);
      });
    }

    const uploadedDocument = await uploadPrivateImage(document);
    const uploadedVehiclePhotos = req.user.role === "TRANSPORTER"
      ? await Promise.all(vehiclePhotos.map(uploadPrivateImage))
      : [];
    const kyc = {
      status: "PENDING",
      documentType: req.user.role === "SENDER" ? parsed.data.documentType : "DRIVER_LICENSE",
      documentNumberHash: crypto.createHmac("sha256", process.env.JWT_SECRET).update(parsed.data.documentNumber).digest("hex"),
      reviewedBy: undefined,
      reviewedAt: undefined,
      rejectionReason: undefined
    };
    if (req.user.role === "SENDER") {
      kyc.documentPublicId = uploadedDocument.publicId;
      kyc.documentFormat = uploadedDocument.format;
    } else {
      kyc.licensePublicId = uploadedDocument.publicId;
      kyc.licenseFormat = uploadedDocument.format;
      kyc.vehiclePlate = parsed.data.vehiclePlate;
      kyc.vehiclePhotoPublicIds = uploadedVehiclePhotos.map((asset) => asset.publicId);
      kyc.vehiclePhotoFormats = uploadedVehiclePhotos.map((asset) => asset.format);
      kyc.corridorDetails = parsed.data.corridorDetails;
    }
    req.user.kyc = kyc;
    await req.user.save();
    res.json({ message: "KYC submitted for review", kyc: req.user.kyc });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.createManifest = async (req, res, next) => {
  try {
    const input = z.object({
      tripPostId: z.string().regex(/^[a-f\d]{24}$/i),
      waybillIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(100)
    }).parse(req.body);
    const trip = await TripPost.findById(input.tripPostId).populate("transporter", "fullName privacyAlias role isActive kyc.status");
    if (!trip || trip.status !== "OPEN" || trip.departureAt < new Date() ||
      !trip.transporter || trip.transporter.role !== "TRANSPORTER" || !trip.transporter.isActive ||
      trip.transporter.kyc?.status !== "VERIFIED") {
      return res.status(409).json({ error: "TRIP_UNAVAILABLE", message: "Choose an upcoming trip assigned to an active, verified transporter" });
    }
    const waybills = await Waybill.find({
      _id: { $in: input.waybillIds },
      status: "AT_ORIGIN_HUB",
      manifest: null
    });
    if (waybills.length !== input.waybillIds.length) {
      return res.status(409).json({ error: "INVALID_WAYBILLS", message: "Every waybill must be unassigned and ready at the origin hub" });
    }
    const sameCountry = (left, right) => String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();
    if (waybills.some((waybill) =>
      !sameCountry(waybill.origin?.country, trip.origin.country) ||
      !sameCountry(waybill.destination?.country, trip.destination.country)
    )) {
      return res.status(409).json({ error: "CORRIDOR_MISMATCH", message: "All waybills must match the selected trip corridor" });
    }
    const manifest = await MasterManifest.create({
      manifestNumber: `MM-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
      transporter: trip.transporter._id,
      tripPost: input.tripPostId,
      waybills: waybills.map((waybill) => waybill.id),
      corridor: { originCountry: trip.origin.country, destinationCountry: trip.destination.country },
      createdBy: req.user.id
    });
    await Waybill.updateMany(
      { _id: { $in: waybills.map((waybill) => waybill.id) } },
      { $set: { manifest: manifest.id, transporter: trip.transporter._id, tripPost: trip._id } }
    );
    res.status(201).json({ manifest });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.listManifests = async (_req, res, next) => {
  try {
    const manifests = await MasterManifest.find().populate("transporter", "privacyAlias fullName")
      .populate("waybills", "publicId status").sort({ createdAt: -1 });
    res.json({ manifests });
  } catch (error) {
    next(error);
  }
};

exports.escrowLedger = async (req, res, next) => {
  try {
    const input = z.object({
      q: z.string().trim().max(100).default(""),
      state: z.enum(["ALL", "PENDING", "COMPLETED", "FAILED"]).default("ALL"),
      stage: z.enum(["ALL", "ESCROW_HELD", "MOBILIZATION_RELEASED", "FINAL_RELEASED", "REFUNDED", "DISPUTE_HELD"]).default("ALL"),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25)
    }).parse(req.query);
    const filter = {};
    if (input.state !== "ALL") filter.state = input.state;
    if (input.stage !== "ALL") filter.stage = input.stage;
    if (input.q) {
      const escapedQuery = input.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const search = new RegExp(escapedQuery, "i");
      const waybillIds = await Waybill.find({ publicId: search }).distinct("_id");
      filter.$or = [{ providerReference: search }, { waybill: { $in: waybillIds } }];
    }
    const [ledger, total] = await Promise.all([
      EscrowTransaction.find(filter).populate("waybill", "publicId status")
        .populate("sender", "privacyAlias").populate("transporter", "privacyAlias")
        .sort({ createdAt: -1, _id: -1 })
        .skip((input.page - 1) * input.limit)
        .limit(input.limit),
      EscrowTransaction.countDocuments(filter)
    ]);
    res.json({
      ledger,
      total,
      page: input.page,
      limit: input.limit,
      totalPages: Math.ceil(total / input.limit)
    });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.antiLeakageMessages = async (_req, res, next) => {
  try {
    const messages = await Message.find({
      text: { $regex: REDACTED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") },
      originalPersisted: false
    }).populate("sender", "privacyAlias role").sort({ createdAt: -1 }).limit(300);
    res.json({ messages });
  } catch (error) {
    next(error);
  }
};
