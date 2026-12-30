import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcryptjs";
import { createHmac, randomBytes } from "node:crypto";
import { db } from "./database.js";
import { validateRequired } from "./utils.js";

const SESSION_COOKIE = "attendx_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const router = Router();

function hashToken(token) {
  const secret = process.env.SESSION_SECRET;
  if ((!secret || Buffer.byteLength(secret, "utf8") < 32) &&
      (process.env.NODE_ENV === "production" || process.env.VERCEL)) {
    const error = new Error("Authentication secrets are not configured.");
    error.status = 503;
    throw error;
  }
  return createHmac("sha256", secret || "local-development-only-session-key").update(token).digest("hex");
}

function newToken() {
  return randomBytes(32).toString("base64url");
}

function safeUser(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role || "user",
    email_verified: Boolean(row.email_verified),
    account_status: row.account_status,
    last_login_at: row.last_login_at,
    created_at: row.created_at
  };
}

function sessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`
  ];
  if (secure) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
  res.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`);
}

function readCookie(req, name) {
  const cookies = String(req.headers.cookie || "").split(";");
  const found = cookies.map(item => item.trim()).find(item => item.startsWith(`${name}=`));
  if (!found) return null;
  try { return decodeURIComponent(found.slice(name.length + 1)); } catch { return null; }
}

function allowedOrigins(req) {
  const developmentOrigins = process.env.NODE_ENV === "production" || process.env.VERCEL
    ? ""
    : "http://localhost:5173,http://127.0.0.1:5173";
  const configured = [
    ...(process.env.CORS_ORIGIN || developmentOrigins).split(","),
    process.env.FRONTEND_URL || ""
  ].map(value => value.trim()).filter(Boolean);
  const forwardedHost = req.get("x-forwarded-host");
  const host = forwardedHost || req.get("host");
  const protocol = req.get("x-forwarded-proto")?.split(",")[0] || req.protocol;
  if (host) configured.push(`${protocol}://${host}`);
  return new Set(configured);
}

export function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (origin && !allowedOrigins(req).has(origin)) {
    return res.status(403).json({ success: false, error: { code: "CSRF_REJECTED", message: "Request origin is not allowed" } });
  }
  next();
}

export function requireAuth(req, res, next) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication required" } });

  const tokenHash = hashToken(token);
  const session = db.prepare(`
    SELECT u.id,u.full_name,u.email,u.role,u.email_verified,u.account_status,u.last_login_at,u.created_at,s.id session_id,s.expires_at session_expires_at
    FROM auth_sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>datetime('now') AND u.account_status='active'
  `).get(tokenHash);
  if (!session) {
    db.prepare("DELETE FROM auth_sessions WHERE token_hash=?").run(tokenHash);
    return res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication required" } });
  }

  req.user = safeUser(session);
  req.sessionId = session.session_id;
  req.sessionExpiresAt = session.session_expires_at;
  next();
}

function createSession(userId) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString().replace("T", " ").replace("Z", "");
  db.prepare("INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES(?,?,?)")
    .run(userId, hashToken(token), expiresAt);
  return token;
}

function validatePassword(password) {
  if (typeof password !== "string" || password.length < 12 ||
      Buffer.byteLength(password, "utf8") > 72 ||
      !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    const error = new Error("Use at least 12 characters with uppercase, lowercase, and a number.");
    error.status = 400;
    throw error;
  }
}

function validateEmail(value) {
  const email = validateRequired(value, "Email address").toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const error = new Error("Enter a valid email address.");
    error.status = 400;
    throw error;
  }
  return email;
}

function validateFullName(value) {
  const name = validateRequired(value, "Full name").replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 100 || !/^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u.test(name)) {
    const error = new Error("Enter a valid full name.");
    error.status = 400;
    throw error;
  }
  return name;
}

function registerRateLimit() {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: process.env.NODE_ENV === "test" ? 1000 : 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, error: { code: "RATE_LIMITED", message: "Too many account requests. Try again later." } }
  });
}

function loginRateLimit() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: process.env.NODE_ENV === "test" ? 1000 : 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Try again later." } }
  });
}

function recoveryRateLimit() {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: process.env.NODE_ENV === "test" ? 1000 : 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, error: { code: "RATE_LIMITED", message: "Too many recovery requests. Try again later." } }
  });
}

function resetRateLimit() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: process.env.NODE_ENV === "test" ? 1000 : 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, error: { code: "RATE_LIMITED", message: "Too many reset attempts. Try again later." } }
  });
}

router.use(requireSameOrigin);

router.post("/register", registerRateLimit(), async (req, res) => {
  const fullName = validateFullName(req.body.full_name);
  const email = validateEmail(req.body.email);
  validatePassword(req.body.password);
  if (req.body.confirm_password !== undefined && req.body.password !== req.body.confirm_password) {
    return res.status(400).json({ success: false, error: { code: "PASSWORD_MISMATCH", message: "Passwords do not match." } });
  }

  const passwordHash = await bcrypt.hash(req.body.password, 12);
  const create = db.transaction(() => {
    const result = db.prepare("INSERT INTO users(full_name,email,password_hash,last_login_at) VALUES(?,?,?,datetime('now'))")
      .run(fullName, email, passwordHash);
    const userId = Number(result.lastInsertRowid);
    const bootstrapEmail = String(process.env.ADMIN_BOOTSTRAP_EMAIL || "").trim().toLowerCase();
    if (bootstrapEmail && email === bootstrapEmail) {
      db.prepare("UPDATE users SET role='admin', updated_at=datetime('now') WHERE id=?").run(userId);
    }
    db.prepare("INSERT INTO settings(user_id) VALUES(?)").run(userId);
    db.prepare("INSERT INTO activity_logs(action,entity_type,entity_id,details,user_id) VALUES(?,?,?,?,?)")
      .run("ACCOUNT_REGISTERED", "user", userId, JSON.stringify({ email }), userId);
    if (db.prepare("SELECT count(*) count FROM users").get().count === 1) {
      for (const table of ["teachers", "subjects", "lectures", "attendance_records", "timetable", "settings", "activity_logs", "calendar_integrations"]) {
        db.prepare(`UPDATE ${table} SET user_id=? WHERE user_id IS NULL`).run(userId);
      }
    }
    const token = createSession(userId);
    return { user: db.prepare("SELECT * FROM users WHERE id=?").get(userId), token };
  });

  try {
    const result = create();
    sessionCookie(res, result.token);
    res.status(201).json({ success: true, data: { user: safeUser(result.user) } });
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) {
      return res.status(409).json({ success: false, error: { code: "EMAIL_IN_USE", message: "An account with this email already exists." } });
    }
    throw error;
  }
});

router.post("/login", loginRateLimit(), async (req, res) => {
  let email;
  try {
    email = validateEmail(req.body.email);
    validateRequired(req.body.password, "Password");
  } catch {
    return res.status(400).json({ success: false, error: { code: "INVALID_CREDENTIALS", message: "Incorrect email or password. Please try again." } });
  }
  const user = db.prepare("SELECT * FROM users WHERE email=? AND account_status='active'").get(email);
  const passwordMatches = user
    ? await bcrypt.compare(req.body.password, user.password_hash)
    : await bcrypt.compare(req.body.password, "$2a$12$C6UzMDM.H6dfI/f/IKcEe.2wX5j8jR8O2TT6h5pZ2G/4w8QnUAljK");
  if (!user || !passwordMatches) {
    return res.status(401).json({ success: false, error: { code: "INVALID_CREDENTIALS", message: "Incorrect email or password. Please try again." } });
  }

  const create = db.transaction(() => {
    db.prepare("UPDATE users SET last_login_at=datetime('now'),updated_at=datetime('now') WHERE id=?").run(user.id);
    return {
      user: db.prepare("SELECT * FROM users WHERE id=?").get(user.id),
      token: createSession(user.id)
    };
  });
  const session = create();
  sessionCookie(res, session.token);
  res.json({ success: true, data: { user: safeUser(session.user) } });
});

router.post("/logout", requireAuth, (req, res) => {
  db.prepare("DELETE FROM auth_sessions WHERE id=?").run(req.sessionId);
  clearSessionCookie(res);
  res.json({ success: true, data: { logged_out: true } });
});

router.get(["/me", "/session"], requireAuth, (req, res) => {
  db.prepare("UPDATE auth_sessions SET last_seen_at=datetime('now') WHERE id=?").run(req.sessionId);
  const expiresIn = Math.max(0, Math.floor((new Date(`${req.sessionExpiresAt}Z`).getTime() - Date.now()) / 1000));
  res.json({ success: true, data: { user: req.user, expires_in: expiresIn } });
});

router.post("/forgot-password", recoveryRateLimit(), async (req, res) => {
  const email = validateEmail(req.body.email);
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY;
  const from = process.env.EMAIL_FROM;
  const resetBaseUrl = process.env.PASSWORD_RESET_URL;
  if (!apiKey || !from || !resetBaseUrl) {
    return res.status(503).json({ success: false, error: { code: "EMAIL_NOT_CONFIGURED", message: "Password recovery is not available until email delivery is configured." } });
  }
  let resetUrlBase;
  try {
    resetUrlBase = new URL(resetBaseUrl);
    if (!["http:", "https:"].includes(resetUrlBase.protocol) ||
        ((process.env.NODE_ENV === "production" || process.env.VERCEL) && resetUrlBase.protocol !== "https:")) {
      throw new Error("Invalid password reset URL protocol");
    }
  } catch {
    return res.status(503).json({ success: false, error: { code: "EMAIL_NOT_CONFIGURED", message: "Password recovery is not available until email delivery is configured." } });
  }

  const genericResponse = {
    success: true,
    data: { message: "If an account exists for that email, password reset instructions will be sent." }
  };
  const user = db.prepare("SELECT id FROM users WHERE email=? AND account_status='active'").get(email);
  if (!user) return res.status(202).json(genericResponse);

  const token = newToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString().replace("T", " ").replace("Z", "");
  db.transaction(() => {
    db.prepare("DELETE FROM password_reset_tokens WHERE user_id=?").run(user.id);
    db.prepare("INSERT INTO password_reset_tokens(user_id,token_hash,expires_at) VALUES(?,?,?)").run(user.id, tokenHash, expiresAt);
  })();

  const resetUrl = new URL(resetUrlBase);
  resetUrl.searchParams.set("token", token);
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Reset your AttendX password",
        text: `Use this one-time link to reset your AttendX password. It expires in 30 minutes: ${resetUrl.toString()}`,
        html: `<p>Use this one-time link to reset your AttendX password. It expires in 30 minutes.</p><p><a href="${resetUrl.toString()}">Reset password</a></p>`
      })
    });
    if (!response.ok) {
      db.prepare("DELETE FROM password_reset_tokens WHERE token_hash=?").run(tokenHash);
      console.error("Password reset email delivery failed", { status: response.status });
    }
  } catch {
    db.prepare("DELETE FROM password_reset_tokens WHERE token_hash=?").run(tokenHash);
    console.error("Password reset email delivery failed");
  }
  res.status(202).json(genericResponse);
});

router.post("/reset-password", resetRateLimit(), async (req, res) => {
  const token = validateRequired(req.body.token, "Reset token");
  validatePassword(req.body.password);
  const tokenHash = hashToken(token);
  const reset = db.prepare("SELECT user_id FROM password_reset_tokens WHERE token_hash=? AND expires_at>datetime('now')").get(tokenHash);
  if (!reset) {
    return res.status(400).json({ success: false, error: { code: "INVALID_RESET_TOKEN", message: "This password reset link is invalid or expired." } });
  }

  const passwordHash = await bcrypt.hash(req.body.password, 12);
  db.transaction(() => {
    const stillValid = db.prepare("SELECT id FROM password_reset_tokens WHERE token_hash=? AND expires_at>datetime('now')").get(tokenHash);
    if (!stillValid) {
      const error = new Error("This password reset link is invalid or expired.");
      error.status = 400;
      throw error;
    }
    db.prepare("UPDATE users SET password_hash=?,updated_at=datetime('now') WHERE id=?").run(passwordHash, reset.user_id);
    db.prepare("DELETE FROM password_reset_tokens WHERE user_id=?").run(reset.user_id);
    db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(reset.user_id);
  })();
  clearSessionCookie(res);
  res.json({ success: true, data: { password_reset: true } });
});

router.put("/change-password", requireAuth, async (req, res) => {
  const currentPassword = validateRequired(req.body.current_password, "Current password");
  validatePassword(req.body.new_password);
  if (req.body.confirm_password !== undefined && req.body.new_password !== req.body.confirm_password) {
    return res.status(400).json({ success: false, error: { code: "PASSWORD_MISMATCH", message: "Passwords do not match." } });
  }

  const user = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    return res.status(401).json({ success: false, error: { code: "INVALID_PASSWORD", message: "Current password is incorrect." } });
  }

  const passwordHash = await bcrypt.hash(req.body.new_password, 12);
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash=?,updated_at=datetime('now') WHERE id=?").run(passwordHash, req.user.id);
    db.prepare("DELETE FROM auth_sessions WHERE user_id=? AND id<>?").run(req.user.id, req.sessionId);
  })();
  db.prepare("UPDATE auth_sessions SET revoked_at=datetime('now') WHERE user_id=? AND id<>?").run(req.user.id, req.sessionId);
  db.prepare("INSERT INTO activity_logs(action,entity_type,entity_id,details,user_id) VALUES(?,?,?,?,?)")
    .run("PASSWORD_CHANGED", "user", req.user.id, null, req.user.id);
  res.json({ success: true, data: { password_changed: true } });
});

export const authRouter = router;
