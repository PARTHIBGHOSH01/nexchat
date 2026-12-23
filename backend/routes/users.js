const express = require("express");
const User = require("../models/User");
const { verifyToken } = require("../middleware/auth");
const { wrap, str, escapeRegex, publicUser } = require("../lib/utils");
const router = express.Router();
router.get("/", verifyToken, wrap(async (req, res) => {
  const q = str(req.query.q ?? "", 0, 60, "Search");
  const users = await User.find({
    _id: { $ne: req.user._id },
    ...(q ? { name: new RegExp(escapeRegex(q), "i") } : {})
  }).sort({ name: 1, _id: 1 }).limit(50);
  res.json(users.map(publicUser));
}));
module.exports = router;
