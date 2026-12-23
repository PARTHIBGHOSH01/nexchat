# NexChat

NexChat is a real-time messaging application for direct conversations, private groups and public community channels. Built by **Parthib Ghosh** using React, Express, MongoDB and Socket.IO.

## Features

- Account registration, sign-in, editable profiles and revocable server-side sessions.
- Direct messages with one conversation per user pair; private groups with creator-controlled invitations; discoverable public channels.
- Persistent real-time messages, multi-device online presence, typing indicators, unread counts and read receipts (read by at least one other participant).
- Message editing, deletion, replies, emoji reactions, in-conversation search and paginated history.
- File attachments up to 2 MB per message; downloads require conversation membership and are served as attachments, not executable inline content.
- Responsive desktop/mobile interface, light and dark appearance, accessible form controls, and connection/error feedback.
- Authenticated sockets, membership enforcement on every conversation endpoint, validated inputs, rate limiting, duplicate-send protection, secure headers and origin checks.
- Automated API integration tests backed by an isolated real MongoDB instance, a reproducible frontend build and GitHub Actions checks.

## Architecture

```text
Browser (React)
  │  HTTPS / same-origin session cookie
  ├── REST /api  ─────── Express ─────── MongoDB
  └── Socket.IO ──────── authenticated user channels
```

REST writes validate membership and persist data before Socket.IO broadcasts to the authorized recipients. The browser does not choose the sender identity. Session tokens are random, stored as hashes, and expire after thirty days. Socket connections are authenticated on handshake; logout revokes and disconnects the corresponding session.

## Quick start (Docker)

With Docker and Docker Compose installed:

```bash
docker compose up --build
```

Open **http://localhost:5000**. The included local Compose configuration binds the app to loopback and does not expose MongoDB publicly. It is not a production deployment. Data persists in the named MongoDB volume.

## Development without Docker

Prerequisites: Node.js 22 LTS (20.19+ supported), npm and MongoDB running locally or a MongoDB Atlas connection.

1. Clone the repository:
   ```bash
   git clone https://github.com/PARTHIBGHOSH01/nexchat.git
   cd nexchat
   ```
2. Backend:
   ```bash
   cd backend
   npm ci
   cp .env.example .env
   # Windows Command Prompt: copy .env.example .env
   # Set MONGO_URI to your local MongoDB or Atlas connection.
   npm run dev
   ```
3. In another terminal:
   ```bash
   cd frontend
   npm ci
   npm run dev
   ```
4. Open **http://localhost:5173**, register an account, then create another account in a private browser window to test messaging.

The Vite development server proxies both REST and WebSocket traffic to the backend; the app expects a same-origin API, not a separately hosted frontend without a proxy.

## Run tests

```bash
cd backend
npm ci
npm test
# In a separate terminal:
cd frontend
npm ci
npm run build
```

The API integration suite starts a disposable MongoDB server. Its first run downloads a MongoDB binary; allow network access. No real account or production database is needed.

## Deploy

Use the root Dockerfile on a container host that supports WebSockets and a single public HTTPS origin. Set:

| Variable | Value |
| --- | --- |
| `MONGO_URI` | Your authenticated MongoDB connection URI (secret) |
| `NODE_ENV` | `production` for HTTPS and Secure session cookies |
| `PORT` | Listening port, default 5000 |
| `CLIENT_URL` | Exact public origin, e.g. `https://chat.example.com` |
| `TRUST_PROXY` | Set to `1` only when exactly one trusted reverse proxy is in front |

For a non-container host, run `npm ci && npm run build` in `frontend`, install backend packages using `npm ci --omit=dev`, and run `node backend/server.js` from the repository root with environment variables configured by your host. Express serves the built frontend and API on the same origin. Health endpoint: `/api/health`.

Never commit credentials. Use HTTPS, database authentication, backups, and restricted database network access in production.

## Upgrade from v1

This version retains the original User, Room and Message collections and bcrypt password hashes. Existing rooms without a kind are treated as public channels, but users must explicitly join before accessing their history. Existing JWTs are no longer used: users must sign in again. Existing messages remain readable to room members. Back up the database and verify the upgrade against a staging copy before using it with real users.

The original repository accidentally tracked `frontend/node_modules`; generated dependencies are removed and now excluded by `.gitignore`. Use the committed lockfiles to reinstall.

## Scope and limitations

This is a working, portfolio-grade single-instance chat service, not a security-certified or fully hardened messenger. Messages are protected by account and membership checks and TLS when deployed correctly; they are **not end-to-end encrypted**. Presence and rate limits are process-local; horizontal scaling needs Redis/socket adapters, distributed limits, and appropriate data/storage architecture. The app limits inbox/discovery results, group sizes and attachment sizes to keep resource usage bounded. Public rooms are discoverable by signed-in users, and people can search other registered users by display name. Joining a public channel or being added to a private group grants access to its full available history. Attachments are not malware-scanned, and should be treated as untrusted files. Email verification, password recovery, push notifications, audio/video calls and moderation/reporting workflows are future additions.

## Repository layout

```text
backend/   Express, models, auth, message and room routes, realtime server, integration tests
frontend/  React/Vite UI, authentication, conversation workspace, styling
.github/   CI workflow
Dockerfile and compose.yaml
```

## Public hosted release

The GitHub MERN build remains fully supported. NexChat's shareable hosted build uses the same React UI and a Cloudflare Worker, D1 database, and R2 file storage (see `cloud/worker.mjs`). The hosted transport uses incremental authenticated HTTP synchronization about every 1.5 seconds while visible, rather than a long-lived Socket.IO server. Sends remain optimistic and are persisted on the server.

- New accounts require a display name, email, and password (12 characters minimum on hosted build). There are no seeded/demo accounts.
- Sessions use a random, hashed server-side token and a 30-day HttpOnly, Secure, SameSite=Lax cookie. Logout revokes the session. Account data and conversation history remain in the database.
- Hosted credentials use salted PBKDF2-HMAC-SHA256 with a server-side HMAC pepper. Set `NEXCHAT_PASSWORD_PEPPER` as a secret through the hosting platform before deployment; keep it stable and never commit it. Cloudflare limits the native PBKDF2 operation to 100,000 iterations.
- Email addresses are login identifiers, not verified addresses. Email verification, password reset, end-to-end encryption and moderation/reporting are not included yet. Do not use this release for sensitive conversations.
- Hosted API integration test: `node --test cloud/worker.test.mjs` (Node 24, in-memory SQLite adapter; actual hosting uses D1).

To rebuild the hosted adapter with Sites, create `.openai/hosting.json` containing your actual hosting project ID and bindings `{"project_id":"YOUR_SITE_PROJECT_ID","d1":"DB","r2":"BUCKET"}`, and run:

```sh
npm --prefix frontend ci
node scripts/build-cloud.mjs
```

Apply the ordered migration under `drizzle/` through the hosting deployment workflow, deploy `dist/server/index.js` with the manifest and migrations, and provision the runtime secret. Never copy preview data, credentials, or databases into production.
