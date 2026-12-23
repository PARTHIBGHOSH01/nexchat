const express = require("express");
const User = require("../models/User");
const Session = require("../models/Session");
const { verifyToken, startSession, cookieOptions, COOKIE, readToken, digest } = require("../middleware/auth");
const { wrap, str, fail, publicUser } = require("../lib/utils");
const router = express.Router();
const emailOf = value => {
  const email = str(value, 3, 254, "Email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Enter a valid email address.");
  return email;
};
const me = user => ({ ...publicUser(user), email: user.email });
router.post("/register", wrap(async (req, res) => {
  const name = str(req.body.name, 2, 60, "Name");
  const email = emailOf(req.body.email);
  const password = req.body.password;
  if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) {
    fail(400, "Use a password of at least 8 characters and at most 72 UTF-8 bytes.");
  }
  const user = await User.create({ name, email, password });
  await startSession(res, user);
  res.status(201).json(me(user));
}));
router.post("/login", wrap(async (req, res) => {
  const email = emailOf(req.body.email);
  const password = req.body.password;
  if (typeof password !== "string" || Buffer.byteLength(password) > 72) fail(400, "Invalid password.");
  const user = await User.findOne({ email }).select("+password");
  if (!user || !await user.matchPassword(password)) fail(401, "Invalid email or password.");
  await startSession(res, user);
  res.json(me(user));
}));
router.get("/me", verifyToken, (req, res) => res.json(me(req.user)));
router.patch("/me", verifyToken, wrap(async (req, res) => {
  req.user.name = str(req.body.name, 2, 60, "Name");
  req.user.bio = str(req.body.bio ?? "", 0, 160, "Bio");
  await req.user.save();
  res.json(me(req.user));
}));
router.post("/logout", wrap(async (req, res) => {
  const token = readToken(req.headers.cookie);
  if (token) {
    const session = await Session.findOneAndDelete({ digest: digest(token) });
    if (session) req.app.get("io").in("session:" + session._id).disconnectSockets(true);
  }
  res.clearCookie(COOKIE, cookieOptions()).sendStatus(204);
}));
module.exports = router;
