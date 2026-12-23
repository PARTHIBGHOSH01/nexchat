const Room = require("../models/Room");
const Message = require("../models/Message");
const { id, fail, publicUser } = require("./utils");

async function memberRoom(roomId, userId) {
  const room = await Room.findOne({ _id: id(roomId), members: userId });
  if (!room) fail(404, "Conversation not found.");
  return room;
}
const channels = room => room.members.map(member => "user:" + String(member._id || member));
function broadcast(req, room, event, payload) {
  req.app.get("io").to(channels(room)).emit(event, payload);
}
function messageView(raw) {
  const m = raw.toObject ? raw.toObject() : raw;
  return {
    _id: String(m._id), room: String(m.room), sender: String(m.sender), senderName: m.senderName,
    text: m.deletedAt ? "" : m.text, createdAt: m.createdAt, updatedAt: m.updatedAt, editedAt: m.editedAt, deletedAt: m.deletedAt,
    clientId: m.clientId, replyTo: m.replyTo ? String(m.replyTo) : undefined,
    attachment: !m.deletedAt && m.attachment?.name ? { name: m.attachment.name, type: m.attachment.type, size: m.attachment.size } : null,
    reactions: m.deletedAt ? [] : (m.reactions || []).map(r => ({ emoji: r.emoji, user: String(r.user) }))
  };
}
async function roomView(room, userId) {
  const members = await require("../models/User").find({ _id: { $in: room.members } });
  const last = await Message.findOne({ room: room._id }).sort({ _id: -1 });
  const lastRead = room.readAt?.get(String(userId));
  const unread = await Message.countDocuments({
    room: room._id, sender: { $ne: userId }, deletedAt: null,
    ...(lastRead ? { createdAt: { $gt: lastRead } } : {})
  });
  return {
    _id: String(room._id), name: room.kind === "direct" ? "" : room.name,
    description: room.description, kind: room.kind || "public", creator: String(room.creator),
    members: members.map(publicUser), readAt: Object.fromEntries(room.readAt || []),
    lastMessage: last ? messageView(last) : null, unread, updatedAt: room.lastMessageAt || room.updatedAt
  };
}
module.exports = { memberRoom, channels, broadcast, messageView, roomView };
