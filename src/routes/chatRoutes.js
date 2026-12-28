const express = require("express");
const auth = require("../middleware/auth");
const chatController = require("../controllers/chatController");

const router = express.Router();
router.use(auth);
router.post("/conversations", chatController.openConversation);
router.get("/conversations/mine", chatController.myConversations);
router.get("/conversations/:conversationId/messages", chatController.messages);
router.post("/messages", chatController.sendMessage);

module.exports = router;
