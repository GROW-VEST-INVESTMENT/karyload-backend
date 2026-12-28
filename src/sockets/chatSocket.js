const jwt = require("jsonwebtoken");
const Conversation = require("../models/Conversation");
const { maskMessage } = require("../services/regexMasker");
const Message = require("../models/Message");

module.exports = function registerChatSocket(io) {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error("Authentication required"));
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = payload.sub;
      next();
    } catch (_error) {
      next(new Error("Invalid socket authentication"));
    }
  });

  io.on("connection", (socket) => {
    socket.on("conversation:join", async (conversationId, acknowledge) => {
      const conversation = await Conversation.findById(conversationId);
      if (!conversation || !conversation.participants.map(String).includes(socket.userId)) {
        acknowledge?.({ ok: false, message: "Conversation unavailable" });
        return;
      }
      socket.join(`conversation:${conversationId}`);
      acknowledge?.({ ok: true });
    });

    socket.on("chat:send", async (payload, acknowledge) => {
      try {
        const conversation = await Conversation.findById(payload.conversationId);
        if (!conversation || !conversation.participants.map(String).includes(socket.userId)) {
          acknowledge?.({ ok: false, message: "Conversation unavailable" });
          return;
        }
        const text = conversation.bookingPaid ? payload.text : maskMessage(payload.text);
        const message = await Message.create({
          conversation: conversation.id,
          sender: socket.userId,
          type: "TEXT",
          originalPersisted: false,
          text
        });
        io.to(`conversation:${conversation.id}`).emit("chat:new-message", message);
        acknowledge?.({ ok: true, message });
      } catch (error) {
        acknowledge?.({ ok: false, message: error.message });
      }
    });
  });
};
