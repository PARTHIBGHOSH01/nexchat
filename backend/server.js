require("dotenv").config();
const express = require("express");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const User = require("./models/User");
const Session = require("./models/Session");
const { authenticate } = require("./middleware/auth");
const { memberRoom, channels } = require("./lib/chat");

function createApp() {
  const app = express();
  const server = http.createServer(app);
  const configuredOrigins = new Set((process.env.CLIENT_URL || "http://localhost:5173").split(",").map(s => s.trim()).filter(Boolean));
  const allowedOrigin = req => {
    if (!req.headers.origin) return true;
    try {
      const origin = new URL(req.headers.origin);
      return configuredOrigins.has(origin.origin) || (origin.host === req.headers.host && ["http:", "https:"].includes(origin.protocol));
    } catch { return false; }
  };
  const io = new Server(server, {
    maxHttpBufferSize: 16 * 1024,
    allowRequest: (req, callback) => callback(null, allowedOrigin(req))
  });
  app.set("io", io);
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"], connectSrc: ["'self'"],
        upgradeInsecureRequests: process.env.NODE_ENV === "production" ? [] : null
      }
    },
    strictTransportSecurity: process.env.NODE_ENV === "production" ? undefined : false
  }));
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !allowedOrigin(req)) return res.status(403).json({ message: "Request origin rejected." });
    next();
  });
  const limit = (max, windowMs) => rateLimit({
    max, windowMs, standardHeaders: "draft-7", legacyHeaders: false,
    message: { message: "Too many requests. Please try again shortly." }
  });
  app.use("/api", limit(600, 60_000));
  app.use(["/api/auth/login", "/api/auth/register"], limit(25, 15 * 60_000));
  app.use(express.json({ limit: "3mb" }));
  app.use("/api/auth", require("./routes/auth"));
  app.use("/api/users", require("./routes/users"));
  app.use("/api/rooms", require("./routes/rooms"));
  app.use("/api/messages", require("./routes/messages"));
  app.get("/api/health", (_req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ status: mongoose.connection.readyState === 1 ? "ok" : "unavailable" }));
  app.use("/api", (_req, res) => res.status(404).json({ message: "Endpoint not found." }));
  const dist = path.resolve(__dirname, "../frontend/dist");
  if (fs.existsSync(path.join(dist, "index.html"))) {
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  } else app.get("/", (_req, res) => res.json({ name: "NexChat API", status: "running" }));
  app.use((err, req, res, _next) => {
    if (err.code === 11000) return res.status(409).json({ message: "That email or conversation name is already in use." });
    if (err.name === "ValidationError" || err.name === "CastError") return res.status(400).json({ message: "Invalid data." });
    if (err.type === "entity.too.large") return res.status(413).json({ message: "File or request is too large." });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ message: err.message });
    console.error("Request failed", req.method, req.path, err.name);
    res.status(500).json({ message: "Something went wrong. Please retry." });
  });

  // Each authenticated device receives only events for its account. Never trust sender IDs from clients.
  const presence = new Map();
  const announcePresence = () => io.emit("presence", [...presence.keys()]);
  io.use(async (socket, next) => {
    try {
      const auth = await authenticate(socket.request.headers.cookie);
      if (!auth) return next(new Error("Unauthorized"));
      socket.data.userId = String(auth.user._id);
      socket.data.name = auth.user.name;
      socket.data.sessionId = String(auth.session._id);
      socket.data.expiresAt = +auth.session.expiresAt;
      next();
    } catch { next(new Error("Unauthorized")); }
  });
  io.on("connection", socket => {
    const { userId, sessionId, expiresAt } = socket.data;
    socket.join(["user:" + userId, "session:" + sessionId]);
    presence.set(userId, (presence.get(userId) || 0) + 1);
    announcePresence();
    let expiry;
    // Node timers cannot represent more than 2^31-1 milliseconds. Re-arm
    // long-lived sessions at that boundary rather than disconnecting at 1 ms.
    const scheduleExpiry = () => {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) return socket.disconnect(true);
      expiry = setTimeout(scheduleExpiry, Math.min(remaining, 2_147_483_647));
      expiry.unref();
    };
    scheduleExpiry();
    let lastTyping = 0;
    const activeTyping = new Set();
    socket.on("typing", async (payload) => {
      if (typeof payload?.active !== "boolean" || typeof payload.room !== "string") return;
      if (payload.active && Date.now() - lastTyping < 300) return;
      if (!payload.active && !activeTyping.has(payload.room)) return;
      if (payload.active) lastTyping = Date.now();
      try {
        if (!await Session.exists({ _id: sessionId, expiresAt: { $gt: new Date() } })) return socket.disconnect(true);
        const room = await memberRoom(payload.room, userId);
        if (payload.active) activeTyping.add(payload.room);
        else activeTyping.delete(payload.room);
        socket.to(channels(room)).emit("typing", {
          room: String(room._id), user: userId, name: socket.data.name, active: payload.active
        });
      } catch { /* Invalid or non-member events are ignored. */ }
    });
    socket.on("disconnect", () => {
      clearTimeout(expiry);
      const left = (presence.get(userId) || 1) - 1;
      if (left) presence.set(userId, left);
      else {
        presence.delete(userId);
        User.updateOne({ _id: userId }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
      }
      announcePresence();
    });
  });
  return { app, server, io };
}
async function start() {
  if (!process.env.MONGO_URI) throw new Error("Set MONGO_URI in backend/.env.");
  await mongoose.connect(process.env.MONGO_URI);
  // Await unique indexes before accepting requests.
  await Promise.all([User, Session, require("./models/Room"), require("./models/Message")].map(model => model.init()));
  const { server, io } = createApp();
  const port = Number(process.env.PORT || 5000);
  server.listen(port, () => console.log("NexChat listening on port " + port));
  const stop = () => io.close(async () => { await mongoose.disconnect(); process.exit(0); });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
// Optional branded HTTPS gateway to the existing hosted NexChat instance. It
// deliberately leaves the MongoDB deployment path and database untouched.
// The upstream is one fixed HTTPS origin, not a user-selectable proxy target.
function createGateway({ upstream, publicOrigin, request = require("node:https").request }) {
  const target = new URL(upstream), external = new URL(publicOrigin);
  for (const url of [target, external]) {
    if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("Gateway requires HTTPS origins");
  }
  if (target.origin === external.origin) throw new Error("Gateway loop");
  const writeMethods = new Set(["POST", "PATCH", "PUT", "DELETE"]);
  const responseHeaders = new Set(["content-type", "content-length", "content-encoding", "content-disposition", "cache-control", "content-security-policy", "x-content-type-options", "referrer-policy", "x-frame-options", "last-modified", "etag", "vary", "accept-ranges", "content-range", "retry-after"]);
  return http.createServer((req, res) => {
    const fail = (status, message) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify({ message }));
    };
    const method = req.method || "GET", write = writeMethods.has(method);
    if ((!write && method !== "GET" && method !== "HEAD") || !req.url?.startsWith("/") || req.url.startsWith("//")) return fail(400, "Invalid request.");
    let url;
    try { url = new URL(req.url, target); } catch { return fail(400, "Invalid request."); }
    if (url.origin !== target.origin) return fail(400, "Invalid request.");
    const api = url.pathname.startsWith("/api/");
    // Validate the actual browser origin before translating a same-origin
    // request to the upstream. Never turn third-party writes into trusted ones.
    if (write && (!api || req.headers.origin !== external.origin || req.headers["sec-fetch-site"] === "cross-site")) return fail(403, "Request origin rejected.");
    if (Number(req.headers["content-length"] || 0) > 3 * 1024 * 1024) return fail(413, "Request is too large.");
    const headers = { "accept-encoding": "identity" };
    for (const h of ["accept", "if-none-match", "if-modified-since", "range"]) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
    if (write) for (const h of ["content-type", "content-length"]) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
    if (write) headers.origin = target.origin;
    if (api) {
      const session = (req.headers.cookie || "").match(/(?:^|;\s*)(nexchat_session=[a-f0-9]{64})(?:;|$)/);
      if (session) headers.cookie = session[1];
    }
    let outgoing;
    try {
      outgoing = request({ protocol: target.protocol, hostname: target.hostname, port: target.port || 443, path: url.pathname + url.search, method, headers, timeout: 25000 }, upstreamResponse => {
        const forwarded = { "strict-transport-security": "max-age=31536000", "x-content-type-options": "nosniff" };
        for (const [key, value] of Object.entries(upstreamResponse.headers)) if (responseHeaders.has(key) && value !== undefined) forwarded[key] = value;
        if (api) {
          forwarded["cache-control"] = "no-store";
          const cookies = (upstreamResponse.headers["set-cookie"] || []).filter(v => /^nexchat_session=/.test(v) && !/;\s*domain\s*=/i.test(v));
          if (cookies.length) forwarded["set-cookie"] = cookies;
        }
        if (upstreamResponse.headers.location) {
          let redirect;
          try { redirect = new URL(upstreamResponse.headers.location, target); } catch { upstreamResponse.resume(); return fail(502, "Unexpected upstream redirect."); }
          if (redirect.origin !== target.origin) { upstreamResponse.resume(); return fail(502, "Unexpected upstream redirect."); }
          forwarded.location = redirect.pathname + redirect.search + redirect.hash;
        }
        res.writeHead(upstreamResponse.statusCode || 502, forwarded);
        upstreamResponse.on("error", () => res.destroy());
        upstreamResponse.pipe(res);
      });
    } catch { return fail(502, "NexChat is temporarily unavailable."); }
    outgoing.on("timeout", () => outgoing.destroy(new Error("timeout")));
    outgoing.on("error", () => { if (!res.writableEnded) fail(502, "NexChat is temporarily unavailable."); });
    req.on("aborted", () => outgoing.destroy());
    res.on("close", () => { if (!res.writableEnded) outgoing.destroy(); });
    if (!write) return outgoing.end();
    let bytes = 0;
    const { Transform } = require("node:stream");
    const cappedBody = new Transform({ transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > 3 * 1024 * 1024) return done(new Error("size"));
      done(null, chunk);
    } });
    cappedBody.on("error", () => { req.unpipe(cappedBody); fail(413, "Request is too large."); outgoing.destroy(); req.resume(); });
    req.pipe(cappedBody).pipe(outgoing);
  });
}
function startGateway() {
  const server = createGateway({ upstream: process.env.NEXCHAT_GATEWAY_ORIGIN, publicOrigin: process.env.CLIENT_URL });
  const port = Number(process.env.PORT || 5000);
  server.listen(port, "0.0.0.0", () => console.log("NexChat hosted gateway listening on port " + port));
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close(() => process.exit(0)));
}
if (require.main === module) {
  if (process.env.NEXCHAT_GATEWAY_ORIGIN) startGateway();
  else start().catch(err => { console.error("Startup failed:", err.name, "Check the MongoDB connection and environment configuration."); process.exit(1); });
}
module.exports = { createApp, start, createGateway };
