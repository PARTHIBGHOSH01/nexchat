const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, unique: true, minlength: 2, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 160, default: "" },
  kind: { type: String, enum: ["direct", "group", "public"], default: "public" },
  creator: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  readAt: { type: Map, of: Date, default: {} },
  lastMessageAt: Date
}, { timestamps: true });
schema.index({ members: 1, lastMessageAt: -1 });
module.exports = mongoose.model("Room", schema);
