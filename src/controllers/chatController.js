const { z } = require("zod");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const { maskMessage } = require("../services/regexMasker");

exports.openConversation = async (req, res, next) => {
  try {
    const { transporterId, tripPostId } = z.object({
      transporterId: z.string().regex(/^[a-f\d]{24}$/i),
      tripPostId: z.string().regex(/^[a-f\d]{24}$/i).optional()
    }).parse(req.body);
    if (req.user.role !== "SENDER") return res.status(403).json({ error: "FORBIDDEN", message: "Only senders can open booking conversations" });
    let conversation = await Conversation.findOne({ sender: req.user.id, transporter: transporterId });
    if (!conversation) {
      conversation = await Conversation.create({
        participants: [req.user.id, transporterId],
        sender: req.user.id,
        transporter: transporterId,
        tripPost: tripPostId
      });
    }
    res.status(201).json({ conversation });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.myConversations = async (req, res, next) => {
  try {
    const conversations = await Conversation.find({ participants: req.user.id })
      .sort({ lastMessageAt: -1 })
      .limit(50)
      .populate("sender", "fullName privacyAlias")
      .populate("transporter", "fullName privacyAlias")
      .populate("tripPost", "origin destination departureAt currency basePrice");
    const conversationIds = conversations.map((conversation) => conversation._id);
    const latestMessages = conversationIds.length
      ? await Message.aggregate([
        { $match: { conversation: { $in: conversationIds } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: "$conversation", message: { $first: "$$ROOT" } } },
        { $project: { "message.text": 1, "message.type": 1, "message.sender": 1, "message.createdAt": 1 } }
      ])
      : [];
    const latestByConversation = new Map(
      latestMessages.map((entry) => [String(entry._id), entry.message])
    );

    res.json({
      conversations: conversations.map((conversation) => ({
        ...conversation.toObject(),
        lastMessage: latestByConversation.get(String(conversation._id)) || null
      }))
    });
  } catch (error) {
    next(error);
  }
};

exports.sendMessage = async (req, res, next) => {
  try {
    const input = z.object({
      conversationId: z.string().regex(/^[a-f\d]{24}$/i),
      type: z.enum(["TEXT", "OFFER"]).default("TEXT"),
      text: z.string().trim().min(1).max(4000).optional(),
      offer: z.object({
        agreedAmount: z.number().positive(),
        currency: z.string().trim().length(3),
        corridor: z.string().trim().min(2),
        cargoSummary: z.string().trim().min(2).max(1000),
        expiresAt: z.coerce.date().refine((date) => date > new Date(), "Offer expiry must be in the future")
      }).optional()
    }).parse(req.body);
    const conversation = await Conversation.findById(input.conversationId);
    if (!conversation) return res.status(404).json({ error: "NOT_FOUND", message: "Conversation not found" });
    if (!conversation.participants.map(String).includes(String(req.user.id))) {
      return res.status(403).json({ error: "FORBIDDEN", message: "You are not a participant" });
    }
    if (input.type === "OFFER" && req.user.role !== "TRANSPORTER") {
      return res.status(403).json({ error: "FORBIDDEN", message: "Only transporters can create offers" });
    }
    if (input.type === "OFFER" && !input.offer) {
      return res.status(400).json({ error: "VALIDATION_ERROR", message: "Offer details are required" });
    }

    const rawText = input.type === "OFFER"
      ? `Offer: ${input.offer.currency} ${input.offer.agreedAmount} for ${input.offer.corridor}`
      : input.text;
    const text = conversation.bookingPaid ? rawText : maskMessage(rawText);
    const message = await Message.create({
      conversation: conversation._id,
      sender: req.user.id,
      type: input.type,
      originalPersisted: false,
      text,
      offer: input.type === "OFFER" ? input.offer : undefined
    });
    conversation.lastMessageAt = new Date();
    await conversation.save();
    req.app.get("io")?.to(`conversation:${conversation.id}`).emit("chat:new-message", message);
    res.status(201).json({ message });
  } catch (error) {
    if (error.name === "ZodError") error.statusCode = 400;
    next(error);
  }
};

exports.messages = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.conversationId);
    if (!conversation) return res.status(404).json({ error: "NOT_FOUND", message: "Conversation not found" });
    if (!conversation.participants.map(String).includes(String(req.user.id))) {
      return res.status(403).json({ error: "FORBIDDEN", message: "You are not a participant" });
    }
    const messages = await Message.find({ conversation: conversation.id }).sort({ createdAt: 1 }).limit(200);
    res.json({ conversation, messages });
  } catch (error) { next(error); }
};
