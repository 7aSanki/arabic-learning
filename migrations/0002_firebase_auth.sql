-- Sign-in moves to Firebase Authentication: users are keyed by their Firebase uid,
-- passwords are no longer stored here at all.
ALTER TABLE users ADD COLUMN firebase_uid TEXT;
ALTER TABLE users ADD COLUMN auth_provider TEXT;
CREATE UNIQUE INDEX users_firebase_uid ON users(firebase_uid);
ALTER TABLE users DROP COLUMN password_hash;

-- Fixed-window rate limiting for sign-in, linking and invite creation.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
