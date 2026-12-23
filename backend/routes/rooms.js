const express = require("express");
const Room = require("../models/Room");
const User = require("../models/User");
const Message = require("../models/Message");
const { verifyToken } = require("../middleware/auth");
const { wrap, id, fail, str, same, escapeRegex } = require("../lib/utils");
const { memberRoom, roomView, broadcast } = require("../lib/chat");
const router = express.Router();
router.use(verifyToken);

router.get("/", wrap(async (req, res) => {
  const rooms = await Room.find({ members: req.user._id }).sort({ lastMessageAt: -1, updatedAt: -1 }).limit(200);
  const views = await Promise.all(rooms.map(r => roomView(r, req.user._id)));
  res.json(views);
}));
router.get("/discover", wrap(async (req, res) => {
  const q = str(req.query.q ?? "", 0, 60, "Search");
  const rooms = await Room.find({
    $or: [{ kind: "public" }, { kind: { $exists: false } }],
    ...(q ? { name: new RegExp(escapeRegex(q), "i") } : {})
  }).sort({ updatedAt: -1 }).limit(100);
  res.json(rooms.map(r => ({
    _id: String(r._id), name: r.name, description: r.description,
    count: r.members.length, joined: r.members.some(m => same(m, req.user._id))
  })));
}));
async function validatedMembers(values, self) {
  if (!Array.isArray(values) || values.length > 29) fail(400, "Choose up to 29 other members.");
  const ids = [...new Set(values.map(value => String(id(value))))].filter(value => !same(value, self));
  if (await User.countDocuments({ _id: { $in: ids } }) !== ids.length) fail(400, "One or more people do not exist.");
  return ids;
}
router.post("/direct", wrap(async (req, res) => {
  const other = id(req.body.userId);
  if (same(other, req.user._id)) fail(400, "Choose another person.");
  if (!await User.exists({ _id: other })) fail(404, "Person not found.");
  const members = [String(other), String(req.user._id)].sort();
  const name = "dm:" + members.join(":");
  let room;
  try {
    room = await Room.findOneAndUpdate({ name, kind: "direct" }, { $setOnInsert: {
      name, kind: "direct", members, creator: req.user._id
    } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true });
  } catch (err) {
    if (err.code !== 11000) throw err;
    room = await Room.findOne({ name, kind: "direct" });
    if (!room) throw err;
  }
  broadcast(req, room, "room:changed", { room: String(room._id) });
  res.json(await roomView(room, req.user._id));
}));
router.post("/", wrap(async (req, res) => {
  const name = str(req.body.name, 2, 60, "Conversation name");
  if (name.startsWith("dm:")) fail(400, "This name is reserved.");
  const kind = req.body.kind;
  if (!["group", "public"].includes(kind)) fail(400, "Choose a group or public channel.");
  const others = kind === "group" ? await validatedMembers(req.body.members || [], req.user._id) : [];
  if (kind === "group" && !others.length) fail(400, "Choose at least one other person.");
  const room = await Room.create({ name, kind, description: str(req.body.description ?? "", 0, 160, "Description"),
    creator: req.user._id, members: [req.user._id, ...others] });
  broadcast(req, room, "room:changed", { room: String(room._id) });
  res.status(201).json(await roomView(room, req.user._id));
}));
router.get("/:id", wrap(async (req, res) => res.json(await roomView(await memberRoom(req.params.id, req.user._id), req.user._id))));
router.post("/:id/join", wrap(async (req, res) => {
  const room = await Room.findOneAndUpdate({ _id: id(req.params.id), $or: [{ kind: "public" }, { kind: { $exists: false } }] },
    { $addToSet: { members: req.user._id } }, { returnDocument: "after" });
  if (!room) fail(404, "Public channel not found.");
  broadcast(req, room, "room:changed", { room: String(room._id) });
  res.json(await roomView(room, req.user._id));
}));
router.post("/:id/invite", wrap(async (req, res) => {
  const room = await memberRoom(req.params.id, req.user._id);
  if (room.kind !== "group" || !same(room.creator, req.user._id)) fail(403, "Only the group creator can invite.");
  const others = await validatedMembers(req.body.members, req.user._id);
  const members = [...new Set([...room.members.map(String), ...others])];
  if (members.length > 30) fail(400, "Groups support up to 30 members.");
  const updated = await Room.findOneAndUpdate({ _id: room._id, members: { $size: room.members.length } },
    { $addToSet: { members: { $each: others } } }, { returnDocument: "after" });
  if (!updated) fail(409, "Membership changed. Try again.");
  broadcast(req, updated, "room:changed", { room: String(updated._id) });
  res.json(await roomView(updated, req.user._id));
}));
router.post("/:id/leave", wrap(async (req, res) => {
  const room = await memberRoom(req.params.id, req.user._id);
  if (room.kind === "direct") fail(400, "Direct conversations cannot be left.");
  if (same(room.creator, req.user._id)) fail(400, "The creator cannot leave their conversation.");
  const updated = await Room.findOneAndUpdate({ _id: room._id, members: req.user._id },
    { $pull: { members: req.user._id }, $unset: { ["readAt." + req.user._id]: "" } }, { returnDocument: "after" });
  if (updated) broadcast(req, room, "room:changed", { room: String(room._id) });
  res.sendStatus(204);
}));
router.post("/:id/read", wrap(async (req, res) => {
  const room = await memberRoom(req.params.id, req.user._id);
  const message = await Message.findOne({ _id: id(req.body.messageId), room: room._id });
  if (!message) fail(404, "Message not found.");
  const key = "readAt." + req.user._id;
  const result = await Room.updateOne({ _id: room._id, members: req.user._id,
    $or: [{ [key]: { $lt: message.createdAt } }, { [key]: { $exists: false } }] },
    { $max: { [key]: message.createdAt } }, { timestamps: false });
  if (result.modifiedCount) broadcast(req, room, "room:read", {
    room: String(room._id), user: String(req.user._id), at: message.createdAt
  });
  res.sendStatus(204);
}));
module.exports = router;
