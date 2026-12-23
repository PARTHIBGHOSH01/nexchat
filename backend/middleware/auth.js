const { randomBytes, createHash } = require("node:crypto");
const Session = require("../models/Session");
const User = require("../models/User");
const { wrap } = require("../lib/utils");
const COOKIE = "nexchat_session";
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const digest = value => createHash("sha256").update(value).digest("hex");
function readToken(header = "") {
  const item = header.split(";").map(part => part.trim()).find(part => part.startsWith(COOKIE + "="));
  const token = item?.slice(COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token || "") ? token : null;
}
const cookieOptions = () => ({
  httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/"
});
async function authenticate(header) {
  const token = readToken(header);
  if (!token) return null;
  const session = await Session.findOne({ digest: digest(token), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  const user = await User.findById(session.user);
  return user ? { session, user } : null;
}
const verifyToken = wrap(async (req, res, next) => {
  const auth = await authenticate(req.headers.cookie);
  if (!auth) return res.status(401).json({ message: "Please sign in." });
  Object.assign(req, auth);
  next();
});
async function startSession(res, user) {
  const token = randomBytes(32).toString("hex");
  await Session.create({ digest: digest(token), user: user._id, expiresAt: new Date(Date.now() + MAX_AGE) });
  res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: MAX_AGE });
}
module.exports = { verifyToken, authenticate, startSession, cookieOptions, COOKIE, readToken, digest };
