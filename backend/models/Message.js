const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  room: { type: mongoose.Schema.Types.ObjectId, ref: "Room", required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  senderName: { type: String, required: true },
  text: { type: String, trim: true, maxlength: 4000, default: "" },
  clientId: String,
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: "Message" },
  attachment: {
    name: String, type: { type: String }, size: Number,
    data: { type: Buffer, select: false }
  },
  reactions: [{ _id: false, emoji: String, user: { type: mongoose.Schema.Types.ObjectId, ref: "User" } }],
  editedAt: Date,
  deletedAt: Date
}, { timestamps: true });
schema.index({ room: 1, _id: -1 });
schema.index({ room: 1, sender: 1, clientId: 1 }, {
  unique: true, partialFilterExpression: { clientId: { $type: "string" } }
});
module.exports = mongoose.model("Message", schema);
