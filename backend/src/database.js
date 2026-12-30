import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultPath = path.resolve(__dirname, "../data/attendx.db");
const databasePath = process.env.DATABASE_PATH
  ? (path.isAbsolute(process.env.DATABASE_PATH)
      ? process.env.DATABASE_PATH
      : path.resolve(__dirname, "../", process.env.DATABASE_PATH))
  : (process.env.VERCEL ? "/tmp/attendx.db" : defaultPath);

fs.mkdirSync(path.dirname(databasePath), { recursive: true });
export const db = new Database(databasePath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','disabled')),
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE TABLE IF NOT EXISTS auth_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);
  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_password_reset_expiry ON password_reset_tokens(expires_at);
  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    teacher_name TEXT,
    teacher_designation TEXT,
    weekly_lectures INTEGER NOT NULL DEFAULT 3,
    duration_minutes INTEGER NOT NULL DEFAULT 60,
    attendance_target REAL NOT NULL DEFAULT 80,
    semester TEXT,
    notes TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    designation TEXT,
    email TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS lectures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL,
    title TEXT,
    lecture_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    classroom TEXT,
    status TEXT NOT NULL DEFAULT 'SCHEDULED',
    external_event_id TEXT,
    timetable_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(subject_id) REFERENCES subjects(id),
    FOREIGN KEY(timetable_id) REFERENCES timetable(id)
  );
  CREATE TABLE IF NOT EXISTS attendance_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL,
    lecture_id INTEGER,
    lecture_date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    status TEXT NOT NULL CHECK(status IN ('PRESENT','ABSENT','CANCELLED','HOLIDAY')),
    reason TEXT,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(subject_id) REFERENCES subjects(id),
    FOREIGN KEY(lecture_id) REFERENCES lectures(id),
    UNIQUE(subject_id, lecture_date, start_time)
  );
  CREATE TABLE IF NOT EXISTS timetable (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL,
    teacher_name TEXT,
    day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 0 AND 6),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    classroom TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(subject_id) REFERENCES subjects(id)
  );
  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    attendance_target REAL NOT NULL DEFAULT 80,
    theme TEXT NOT NULL DEFAULT 'light',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    google_sync INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS calendar_integrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL UNIQUE,
    access_token TEXT,
    refresh_token TEXT,
    expires_at TEXT,
    status TEXT NOT NULL DEFAULT 'DISCONNECTED',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id INTEGER,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_attendance_subject ON attendance_records(subject_id);
  CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_records(lecture_date);
  CREATE INDEX IF NOT EXISTS idx_lectures_date ON lectures(lecture_date);
`);

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(item => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

for (const table of ["teachers", "subjects", "lectures", "attendance_records", "timetable", "activity_logs"]) {
  addColumnIfMissing(table, "user_id", "INTEGER REFERENCES users(id) ON DELETE CASCADE");
}

const settingsColumns = db.prepare("PRAGMA table_info(settings)").all();
if (!settingsColumns.some(column => column.name === "user_id")) {
  db.transaction(() => {
    db.exec(`
      ALTER TABLE settings RENAME TO settings_legacy;
      CREATE TABLE settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        attendance_target REAL NOT NULL DEFAULT 80,
        theme TEXT NOT NULL DEFAULT 'light',
        timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
        google_sync INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO settings(attendance_target,theme,timezone,google_sync,updated_at)
        SELECT attendance_target,theme,timezone,google_sync,updated_at FROM settings_legacy;
      DROP TABLE settings_legacy;
    `);
  })();
}

const integrationColumns = db.prepare("PRAGMA table_info(calendar_integrations)").all();
if (!integrationColumns.some(column => column.name === "user_id")) {
  db.transaction(() => {
    db.exec(`
      ALTER TABLE calendar_integrations RENAME TO calendar_integrations_legacy;
      CREATE TABLE calendar_integrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        access_token TEXT,
        refresh_token TEXT,
        expires_at TEXT,
        status TEXT NOT NULL DEFAULT 'DISCONNECTED',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, provider)
      );
      INSERT INTO calendar_integrations(user_id,provider,access_token,refresh_token,expires_at,status,updated_at)
        SELECT NULL,provider,access_token,refresh_token,expires_at,status,updated_at FROM calendar_integrations_legacy;
      DROP TABLE calendar_integrations_legacy;
    `);
  })();
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_subjects_user ON subjects(user_id, archived, name);
  CREATE INDEX IF NOT EXISTS idx_lectures_user_date ON lectures(user_id, lecture_date);
  CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_records(user_id, lecture_date);
  CREATE INDEX IF NOT EXISTS idx_timetable_user_day ON timetable(user_id, day_of_week, start_time);
  CREATE INDEX IF NOT EXISTS idx_activity_user_created ON activity_logs(user_id, created_at);
`);

// Account-management migrations. These columns are added incrementally so
// existing AttendX databases are upgraded automatically on startup.
addColumnIfMissing("users", "role", "TEXT NOT NULL DEFAULT 'user'");
addColumnIfMissing("users", "email_verified", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("settings", "notification_preferences", "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing("auth_sessions", "revoked_at", "TEXT");
addColumnIfMissing("password_reset_tokens", "used_at", "TEXT");

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, account_status);
  CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON activity_logs(user_id, created_at);
`);
