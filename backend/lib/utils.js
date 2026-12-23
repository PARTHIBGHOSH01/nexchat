const mongoose = require("mongoose");
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function id(value) {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) fail(400, "Invalid identifier.");
  return new mongoose.Types.ObjectId(value);
}
function str(value, min, max, label) {
  if (typeof value !== "string") fail(400, label + " must be text.");
  const result = value.trim();
  if (result.length < min || result.length > max) fail(400, label + " must be " + min + "–" + max + " characters.");
  return result;
}
const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const publicUser = user => ({ _id: String(user._id), name: user.name, bio: user.bio || "", lastSeenAt: user.lastSeenAt });
const same = (a, b) => String(a) === String(b);
module.exports = { fail, id, str, wrap, escapeRegex, publicUser, same };
