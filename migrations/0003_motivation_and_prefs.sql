-- Preferences: interface language, time zone (for daily streaks), daily XP goal, sound.
ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE users ADD COLUMN tz TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE users ADD COLUMN daily_goal INTEGER NOT NULL DEFAULT 30;

-- Motivation: XP total, streak state (with freezes that forgive a missed day).
ALTER TABLE users ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN best_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN streak_last_day TEXT;
ALTER TABLE users ADD COLUMN streak_freezes INTEGER NOT NULL DEFAULT 0;

CREATE TABLE xp_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  lesson_id TEXT,
  amount INTEGER NOT NULL,
  day_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX xp_events_user_day ON xp_events(user_id, day_key);

CREATE TABLE user_badges (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id TEXT NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, badge_id)
);
