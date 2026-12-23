CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, salt TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, seen_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE sessions (digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX sessions_expiry ON sessions(expires_at);
--> statement-breakpoint
CREATE TABLE rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('direct','group','public')), description TEXT NOT NULL DEFAULT '', creator TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL, direct_key TEXT UNIQUE);
--> statement-breakpoint
CREATE TABLE members (room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, read_at TEXT, PRIMARY KEY(room_id,user_id));
--> statement-breakpoint
CREATE INDEX member_users ON members(user_id,room_id);
--> statement-breakpoint
CREATE TABLE messages (id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, sender TEXT NOT NULL REFERENCES users(id), sender_name TEXT NOT NULL, text TEXT NOT NULL, client_id TEXT NOT NULL, reply_to TEXT REFERENCES messages(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, edited_at TEXT, deleted_at TEXT, attachment_name TEXT, attachment_size INTEGER, attachment_key TEXT, UNIQUE(room_id,sender,client_id));
--> statement-breakpoint
CREATE INDEX room_messages ON messages(room_id,id DESC);
--> statement-breakpoint
CREATE TABLE reactions (message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), emoji TEXT NOT NULL, PRIMARY KEY(message_id,user_id,emoji));
--> statement-breakpoint
CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, type TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX room_events ON events(room_id,id);
--> statement-breakpoint
CREATE INDEX event_time ON events(created_at);
--> statement-breakpoint
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX rate_expiry ON rate_limits(expires_at);
