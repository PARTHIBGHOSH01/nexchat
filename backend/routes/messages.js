const express = require("express");
const Message = require("../models/Message");
const Room = require("../models/Room");
const { verifyToken } = require("../middleware/auth");
const { wrap, id, fail, str, same, escapeRegex } = require("../lib/utils");
const { memberRoom, broadcast, messageView } = require("../lib/chat");
const router = express.Router();
const LIMIT = 2 * 1024 * 1024;
const EMOJIS = ["👍", "❤️", "😂", "🎉", "🔥", "😮"];
router.use(verifyToken);
function attachment(value) {
  if (!value) return undefined;
  const name = str(value.name, 1, 150, "File name").replace(/[\x00-\x1F\x7F/\\]/g, "_");
  const encoded = value.data;
  if (typeof encoded !== "string" || encoded.length > Math.ceil(LIMIT / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) fail(400, "Invalid file or file exceeds 2 MB.");
  const data = Buffer.from(encoded, "base64");
  if (!data.length || data.length > LIMIT || data.toString("base64") !== encoded) fail(400, "Invalid file.");
  return { name, type: "application/octet-stream", size: data.length, data };
}
router.get("/:roomId", wrap(async (req, res) => {
  const room = await memberRoom(req.params.roomId, req.user._id);
  const query = { room: room._id };
  if (req.query.before) query._id = { $lt: id(req.query.before) };
  if (req.query.q !== undefined) {
    const q = str(req.query.q, 1, 100, "Search");
    query.text = new RegExp(escapeRegex(q), "i");
    query.deletedAt = null;
  }
  const list = await Message.find(query).sort({ _id: -1 }).limit(51);
  const hasMore = list.length > 50;
  res.json({ messages: list.slice(0, 50).reverse().map(messageView), hasMore });
}));
router.post("/:roomId", wrap(async (req, res) => {
  const room = await memberRoom(req.params.roomId, req.user._id);
  const text = str(req.body.text ?? "", 0, 4000, "Message");
  const clientId = str(req.body.clientId, 8, 80, "Message key");
  if (!/^[A-Za-z0-9_-]+$/.test(clientId)) fail(400, "Invalid message key.");
  const file = attachment(req.body.attachment);
  if (!text && !file) fail(400, "Write a message or attach a file.");
  let replyTo;
  if (req.body.replyTo) {
    replyTo = id(req.body.replyTo);
    if (!await Message.exists({ _id: replyTo, room: room._id, deletedAt: null })) fail(400, "Reply target not found.");
  }
  const key = { room: room._id, sender: req.user._id, clientId };
  let message = await Message.findOne(key);
  let created = false;
  if (!message) {
    try {
      message = await Message.create({ ...key, senderName: req.user.name, text, attachment: file, replyTo });
      created = true;
    } catch (err) {
      if (err.code !== 11000) throw err;
      message = await Message.findOne(key);
      if (!message) throw err;
    }
  }
  if (created) {
    await Room.updateOne({ _id: room._id }, { $max: { lastMessageAt: message.createdAt } });
    const currentRoom = await Room.findById(room._id);
    if (currentRoom) broadcast(req, currentRoom, "message:new", messageView(message));
  }
  res.status(created ? 201 : 200).json(messageView(message));
}));
async function findMessage(req) {
  const room = await memberRoom(req.params.roomId, req.user._id);
  const message = await Message.findOne({ room: room._id, _id: id(req.params.messageId) });
  if (!message) fail(404, "Message not found.");
  return { room, message };
}
router.patch("/:roomId/:messageId", wrap(async (req, res) => {
  const { room, message } = await findMessage(req);
  if (!same(message.sender, req.user._id)) fail(403, "You can only edit your messages.");
  const text = str(req.body.text, message.attachment?.name ? 0 : 1, 4000, "Message");
  const updated = await Message.findOneAndUpdate({ _id: message._id, deletedAt: null },
    { $set: { text, editedAt: new Date() } }, { returnDocument: "after" });
  if (!updated) fail(404, "Message has been deleted.");
  const view = messageView(updated);
  const currentRoom = await Room.findById(room._id);
  if (currentRoom) broadcast(req, currentRoom, "message:update", view);
  res.json(view);
}));
router.delete("/:roomId/:messageId", wrap(async (req, res) => {
  const { room, message } = await findMessage(req);
  if (!same(message.sender, req.user._id)) fail(403, "You can only delete your messages.");
  const updated = await Message.findByIdAndUpdate(message._id, {
    $set: { text: "", deletedAt: message.deletedAt || new Date(), reactions: [] }, $unset: { attachment: 1, replyTo: 1 }
  }, { returnDocument: "after" });
  const view = messageView(updated);
  const currentRoom = await Room.findById(room._id);
  if (currentRoom) broadcast(req, currentRoom, "message:update", view);
  res.json(view);
}));
router.put("/:roomId/:messageId/reaction", wrap(async (req, res) => {
  const { room, message } = await findMessage(req);
  const { emoji, active } = req.body;
  if (!EMOJIS.includes(emoji) || typeof active !== "boolean") fail(400, "Invalid reaction.");
  const reaction = { emoji, user: req.user._id };
  const updated = await Message.findOneAndUpdate({ _id: message._id, deletedAt: null },
    active ? { $addToSet: { reactions: reaction } } : { $pull: { reactions: reaction } }, { returnDocument: "after" });
  if (!updated) fail(404, "Message has been deleted.");
  const view = messageView(updated);
  const currentRoom = await Room.findById(room._id);
  if (currentRoom) broadcast(req, currentRoom, "message:update", view);
  res.json(view);
}));
router.get("/:roomId/:messageId/attachment", wrap(async (req, res) => {
  await memberRoom(req.params.roomId, req.user._id);
  const message = await Message.findOne({ room: req.params.roomId, _id: id(req.params.messageId), deletedAt: null }).select("+attachment.data");
  if (!message?.attachment?.data) fail(404, "Attachment not found.");
  res.attachment(message.attachment.name).type("application/octet-stream").send(Buffer.from(message.attachment.data));
}));
module.exports = router;
