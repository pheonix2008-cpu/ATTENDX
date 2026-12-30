import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const testDb = path.resolve("data/test-attendx.db");
process.env.DATABASE_PATH = testDb;
process.env.NODE_ENV = "test";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.SESSION_SECRET = "unit-test-session-secret-with-sufficient-length";
process.env.EMAIL_PROVIDER_API_KEY = "test-only-resend-key";
process.env.EMAIL_FROM = "AttendX Test <noreply@example.test>";
process.env.PASSWORD_RESET_URL = "http://localhost:5173/reset-password";
process.env.ADMIN_BOOTSTRAP_EMAIL = "bootstrap-admin@example.test";

const { app } = await import("../src/app.js");
const { db } = await import("../src/database.js");
const { calculateTarget } = await import("../src/utils.js");
const { default: apiHandler } = await import("../../api/index.js");

let server;
let base;
let sessionCookie = "";
let resetEmail;
let resetEmailStatus = 200;

before(async () => {
  db.exec("DELETE FROM password_reset_tokens; DELETE FROM auth_sessions; DELETE FROM attendance_records; DELETE FROM lectures; DELETE FROM timetable; DELETE FROM subjects; DELETE FROM settings; DELETE FROM activity_logs; DELETE FROM users;");
  server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
  const registered = await request("POST", "/auth/register", {
    full_name: "Primary Test User",
    email: "primary@example.test",
    password: "StrongPassword123!",
    confirm_password: "StrongPassword123!"
  });
  assert.equal(registered.status, 201);
  globalThis.fetch = new Proxy(globalThis.fetch, {
    apply(target, thisArg, argumentsList) {
      const [url, options] = argumentsList;
      if (String(url).startsWith("https://api.resend.com/emails")) {
        resetEmail = JSON.parse(options.body);
        return Promise.resolve(new Response(JSON.stringify({ id: "email-test-id" }), { status: resetEmailStatus }));
      }
      return Reflect.apply(target, thisArg, argumentsList);
    }
  });
});

after(() => {
  server?.close();
  db.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try { fs.rmSync(testDb + suffix); } catch {}
  }
});

async function request(method, route, body, options = {}) {
  const { cookie = sessionCookie, adopt = true, origin } = options;
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const response = await fetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json();
  const setCookie = response.headers.getSetCookie?.()[0] || response.headers.get("set-cookie");
  const cookieValue = setCookie?.split(";")[0] || "";
  if (adopt && cookieValue) sessionCookie = cookieValue;
  return { status: response.status, payload, cookie: cookieValue, setCookie };
}

test("unauthenticated requests cannot access app APIs", async () => {
  const [subjects, dashboard, analytics] = await Promise.all([
    request("GET", "/subjects", undefined, { cookie: "", adopt: false }),
    request("GET", "/dashboard", undefined, { cookie: "", adopt: false }),
    request("GET", "/analytics/overview", undefined, { cookie: "", adopt: false })
  ]);
  assert.equal(subjects.status, 401);
  assert.equal(dashboard.status, 401);
  assert.equal(analytics.status, 401);
});

test("local frontend origin is accepted when CORS_ORIGIN is unset", async () => {
  const configuredOrigin = process.env.CORS_ORIGIN;
  delete process.env.CORS_ORIGIN;
  try {
    const response = await request("POST", "/auth/register", {
      full_name: "Local Origin User",
      email: "local-origin@example.test",
      password: "StrongPassword123!"
    }, { cookie: "", adopt: false, origin: "http://localhost:5173" });
    assert.equal(response.status, 201);
  } finally {
    process.env.CORS_ORIGIN = configuredOrigin;
  }
});

test("Vercel proxy forwards auth headers, request bodies, and session cookies", async () => {
  const upstreamServer = createServer((req, res) => {
    let requestBody = "";
    req.on("data", chunk => { requestBody += chunk; });
    req.on("end", () => {
      res.statusCode = 201;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Set-Cookie", ["attendx_session=proxy-test; HttpOnly; SameSite=Lax", "preference=dark"]);
      res.end(JSON.stringify({
        path: req.url,
        cookie: req.headers.cookie,
        origin: req.headers.origin,
        forwardedHost: req.headers["x-forwarded-host"],
        forwardedProto: req.headers["x-forwarded-proto"],
        body: JSON.parse(requestBody)
      }));
    });
  });
  await new Promise(resolve => upstreamServer.listen(0, "127.0.0.1", resolve));

  const originalBackendUrl = process.env.BACKEND_URL;
  process.env.BACKEND_URL = `http://127.0.0.1:${upstreamServer.address().port}`;
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(value) { this.body = value; }
  };
  try {
    await apiHandler({
      url: "/api/auth/register?via=vercel",
      method: "POST",
      headers: {
        host: "attendx-gilt.vercel.app",
        cookie: "attendx_session=incoming",
        origin: "https://attendx-gilt.vercel.app",
        "content-type": "application/json"
      },
      body: { email: "proxy@example.test" }
    }, response);

    const payload = JSON.parse(response.body.toString());
    assert.equal(response.statusCode, 201);
    assert.equal(payload.path, "/api/auth/register?via=vercel");
    assert.equal(payload.cookie, "attendx_session=incoming");
    assert.equal(payload.origin, "https://attendx-gilt.vercel.app");
    assert.equal(payload.forwardedHost, "attendx-gilt.vercel.app");
    assert.equal(payload.forwardedProto, "https");
    assert.deepEqual(payload.body, { email: "proxy@example.test" });
    assert.deepEqual(response.headers["set-cookie"], [
      "attendx_session=proxy-test; HttpOnly; SameSite=Lax",
      "preference=dark"
    ]);
  } finally {
    if (originalBackendUrl === undefined) delete process.env.BACKEND_URL;
    else process.env.BACKEND_URL = originalBackendUrl;
    await new Promise(resolve => upstreamServer.close(resolve));
  }
});

test("session cookies reject cross-origin state changes and expire server-side", async () => {
  const csrf = await request("POST", "/auth/logout", undefined, {
    cookie: sessionCookie,
    adopt: false,
    origin: "https://attacker.example"
  });
  assert.equal(csrf.status, 403);
  assert.equal((await request("GET", "/auth/me")).status, 200);

  const account = await request("POST", "/auth/register", {
    full_name: "Expiring Session",
    email: "expiry@example.test",
    password: "StrongPassword123!"
  }, { cookie: "", adopt: false });
  const token = decodeURIComponent(account.cookie.split("=")[1]);
  const tokenHash = (await import("node:crypto")).createHmac("sha256", process.env.SESSION_SECRET).update(token).digest("hex");
  db.prepare("UPDATE auth_sessions SET expires_at=datetime('now','-1 second') WHERE token_hash=?").run(tokenHash);
  assert.equal((await request("GET", "/auth/me", undefined, { cookie: account.cookie, adopt: false })).status, 401);
});

test("registration validates fields, hashes passwords, normalizes email, and creates a session", async () => {
  assert.equal((await request("POST", "/auth/register", { email: "missing-name@example.test", password: "StrongPassword123!" }, { cookie: "", adopt: false })).status, 400);
  assert.equal((await request("POST", "/auth/register", { full_name: "Bad Email", email: "not-an-email", password: "StrongPassword123!" }, { cookie: "", adopt: false })).status, 400);
  assert.equal((await request("POST", "/auth/register", { full_name: "Weak Password", email: "weak@example.test", password: "weak" }, { cookie: "", adopt: false })).status, 400);
  assert.equal((await request("POST", "/auth/register", { full_name: "Mismatch User", email: "mismatch@example.test", password: "StrongPassword123!", confirm_password: "DifferentPass123!" }, { cookie: "", adopt: false })).status, 400);

  const created = await request("POST", "/auth/register", {
    full_name: "Second Test User",
    email: "  SECOND@EXAMPLE.TEST ",
    password: "StrongPassword123!",
    confirm_password: "StrongPassword123!"
  }, { cookie: "", adopt: false });
  assert.equal(created.status, 201);
  assert.equal(created.payload.data.user.email, "second@example.test");
  assert.match(created.cookie, /^attendx_session=/);
  const record = db.prepare("SELECT password_hash FROM users WHERE email=?").get("second@example.test");
  assert.notEqual(record.password_hash, "StrongPassword123!");
  assert.match(record.password_hash, /^\$2[aby]\$/);

  const duplicate = await request("POST", "/auth/register", {
    full_name: "Duplicate User",
    email: "SECOND@example.test",
    password: "StrongPassword123!"
  }, { cookie: "", adopt: false });
  assert.equal(duplicate.status, 409);
});

test("login uses generic errors, persists session, and allows concurrent sessions", async () => {
  const badPassword = await request("POST", "/auth/login", { email: "second@example.test", password: "WrongPassword123!" }, { cookie: "", adopt: false });
  const unknown = await request("POST", "/auth/login", { email: "unknown@example.test", password: "WrongPassword123!" }, { cookie: "", adopt: false });
  assert.equal(badPassword.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(badPassword.payload.error.message, "Incorrect email or password. Please try again.");
  assert.equal(unknown.payload.error.message, badPassword.payload.error.message);
  assert.equal((await request("POST", "/auth/login", { email: "", password: "" }, { cookie: "", adopt: false })).status, 400);

  const firstSession = await request("GET", "/auth/me");
  const login = await request("POST", "/auth/login", { email: "SECOND@example.test", password: "StrongPassword123!" }, { cookie: "", adopt: false });
  assert.equal(login.status, 200);
  assert.match(login.cookie, /^attendx_session=/);
  assert.notEqual(login.cookie, sessionCookie);
  const secondSession = await request("GET", "/auth/session", undefined, { cookie: login.cookie, adopt: false });
  assert.equal(secondSession.payload.data.user.email, "second@example.test");
  assert.equal(firstSession.payload.data.user.email, "primary@example.test");
});

test("logout invalidates only the selected session", async () => {
  const login = await request("POST", "/auth/login", { email: "second@example.test", password: "StrongPassword123!" }, { cookie: "", adopt: false });
  const loggedOut = await request("POST", "/auth/logout", undefined, { cookie: login.cookie, adopt: false });
  assert.equal(loggedOut.status, 200);
  assert.match(loggedOut.setCookie, /Max-Age=0/);
  assert.equal((await request("GET", "/auth/me", undefined, { cookie: login.cookie, adopt: false })).status, 401);
  assert.equal((await request("GET", "/auth/me")).status, 200);
});

test("password reset tokens are emailed, single-use, and revoke prior sessions", async () => {
  const resetUser = await request("POST", "/auth/register", {
    full_name: "Reset Test User",
    email: "reset@example.test",
    password: "StrongPassword123!"
  }, { cookie: "", adopt: false });
  const forgot = await request("POST", "/auth/forgot-password", { email: "reset@example.test" }, { cookie: "", adopt: false });
  assert.equal(forgot.status, 202);
  assert.ok(resetEmail?.text);
  const link = resetEmail.text.match(/https?:\/\/\S+/)?.[0];
  const token = new URL(link).searchParams.get("token");
  assert.ok(token);
  assert.ok(!JSON.stringify(forgot.payload).includes(token));
  const unknownForgot = await request("POST", "/auth/forgot-password", { email: "not-registered@example.test" }, { cookie: "", adopt: false });
  assert.equal(unknownForgot.status, 202);
  assert.deepEqual(unknownForgot.payload, forgot.payload);
  const reset = await request("POST", "/auth/reset-password", { token, password: "BrandNewPassword456!" }, { cookie: "", adopt: false });
  assert.equal(reset.status, 200);
  assert.equal((await request("GET", "/auth/me", undefined, { cookie: resetUser.cookie, adopt: false })).status, 401);
  assert.equal((await request("POST", "/auth/reset-password", { token, password: "AnotherNewPassword789!" }, { cookie: "", adopt: false })).status, 400);

  resetEmailStatus = 503;
  const failedDelivery = await request("POST", "/auth/forgot-password", { email: "reset@example.test" }, { cookie: "", adopt: false });
  const unknownDuringFailure = await request("POST", "/auth/forgot-password", { email: "not-registered@example.test" }, { cookie: "", adopt: false });
  resetEmailStatus = 200;
  assert.equal(failedDelivery.status, unknownDuringFailure.status);
  assert.deepEqual(failedDelivery.payload, unknownDuringFailure.payload);

  await request("POST", "/auth/forgot-password", { email: "reset@example.test" }, { cookie: "", adopt: false });
  const expiredToken = new URL(resetEmail.text.match(/https?:\/\/\S+/)[0]).searchParams.get("token");
  const expiredHash = (await import("node:crypto")).createHmac("sha256", process.env.SESSION_SECRET).update(expiredToken).digest("hex");
  db.prepare("UPDATE password_reset_tokens SET expires_at=datetime('now','-1 minute') WHERE token_hash=?").run(expiredHash);
  assert.equal((await request("POST", "/auth/reset-password", { token: expiredToken, password: "ExpiredTokenPass456!" }, { cookie: "", adopt: false })).status, 400);
});

test("health reports a live database", async () => {
  const r = await request("GET", "/health");
  assert.equal(r.status, 200);
  assert.equal(r.payload.data.database, "connected");
});

test("subject CRUD, archive, restore and history preservation", async () => {
  const created = await request("POST", "/subjects", { name: "Data Structures", code: "CS201", attendance_target: 80 });
  assert.equal(created.status, 201);
  const id = created.payload.data.id;
  const edited = await request("PUT", `/subjects/${id}`, { name: "Advanced Data Structures", attendance_target: 85 });
  assert.equal(edited.payload.data.attendance_target, 85);
  const archived = await request("DELETE", `/subjects/${id}`);
  assert.equal(archived.payload.data.archived, true);
  const restored = await request("POST", `/subjects/${id}/restore`);
  assert.equal(restored.payload.data.archived, false);
});

test("invalid subject input is rejected", async () => {
  assert.equal((await request("POST", "/subjects", { code: "X" })).status, 400);
  assert.equal((await request("POST", "/subjects", { name: "X", code: "X", attendance_target: 101 })).status, 400);
});

test("missing subject is not found", async () => {
  assert.equal((await request("GET", "/subjects/999999")).status, 404);
  assert.equal((await request("POST", "/attendance", { subject_id: 999999, lecture_date: "2027-01-13", status: "PRESENT" })).status, 404);
});

test("all attendance statuses affect conducted counts correctly", async () => {
  const subject = (await request("POST", "/subjects", { name: "OS", code: "CS202" })).payload.data;
  for (const [index, status] of ["PRESENT", "ABSENT", "CANCELLED", "HOLIDAY"].entries()) {
    const r = await request("POST", "/attendance", {
      subject_id: subject.id,
      lecture_date: `2027-01-${13 + index}`,
      start_time: `${9 + index}:00`,
      end_time: `${10 + index}:00`,
      status,
      reason: status === "ABSENT" ? "Medical reasons" : null
    });
    assert.equal(r.status, 201);
  }
  const dashboard = (await request("GET", "/dashboard")).payload.data;
  assert.equal(dashboard.conducted, 2);
  assert.equal(dashboard.attended, 1);
  assert.equal(dashboard.missed, 1);
});

test("duplicate attendance is prevented", async () => {
  const subject = (await request("POST", "/subjects", { name: "DBMS", code: "CS203" })).payload.data;
  const body = { subject_id: subject.id, lecture_date: "2027-02-01", start_time: "11:00", end_time: "12:00", status: "PRESENT" };
  assert.equal((await request("POST", "/attendance", body)).status, 201);
  assert.equal((await request("POST", "/attendance", body)).status, 409);
});

test("attendance edit and delete refresh calculations", async () => {
  const subject = (await request("POST", "/subjects", { name: "Networks", code: "CS204" })).payload.data;
  const created = (await request("POST", "/attendance", { subject_id: subject.id, lecture_date: "2027-02-02", start_time: "12:00", status: "ABSENT", reason: "Travel" })).payload.data;
  assert.equal((await request("PUT", `/attendance/${created.id}`, { status: "PRESENT" })).status, 200);
  assert.equal((await request("DELETE", `/attendance/${created.id}`)).status, 200);
  assert.equal((await request("GET", `/attendance/${created.id}`)).status, 404);
});

test("filters return matching records", async () => {
  const subject = (await request("POST", "/subjects", { name: "AI", code: "CS205" })).payload.data;
  await request("POST", "/attendance", { subject_id: subject.id, lecture_date: "2027-03-01", start_time: "10:00", status: "PRESENT" });
  const r = await request("GET", `/attendance?subjectId=${subject.id}&status=PRESENT&date=2027-03-01`);
  assert.equal(r.status, 200);
  assert.equal(r.payload.data.length, 1);
});

test("calendar lecture CRUD works", async () => {
  const subject = (await request("POST", "/subjects", { name: "Math", code: "MA201" })).payload.data;
  const created = (await request("POST", "/calendar", { subject_id: subject.id, lecture_date: "2027-01-13", start_time: "09:00", end_time: "10:00", classroom: "A101" })).payload.data;
  assert.equal((await request("PUT", `/calendar/${created.id}`, { classroom: "B202", status: "SCHEDULED" })).status, 200);
  assert.equal((await request("DELETE", `/calendar/${created.id}`)).status, 200);
});

test("dashboard lists this week's subject lectures and supports attendance buttons", async () => {
  const subject = (await request("POST", "/subjects", { name: "Weekly Dashboard Subject", code: "WD101" })).payload.data;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  const tomorrowDate = new Date(`${today}T12:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = tomorrowDate.toISOString().slice(0, 10);
  const todayLecture = (await request("POST", "/calendar", {
    subject_id: subject.id,
    lecture_date: today,
    start_time: "08:00",
    end_time: "09:00"
  })).payload.data;
  const tomorrowLecture = (await request("POST", "/calendar", {
    subject_id: subject.id,
    lecture_date: tomorrow,
    start_time: "08:00",
    end_time: "09:00"
  })).payload.data;

  const dashboard = (await request("GET", "/dashboard")).payload.data;
  assert.ok(dashboard.todaysLectures.some(lecture => lecture.id === todayLecture.id));
  const upcoming = dashboard.upcomingLectures.find(lecture => lecture.id === tomorrowLecture.id);
  assert.ok(upcoming);
  assert.equal(upcoming.attendance_status, null);

  const recorded = await request("POST", "/attendance", {
    subject_id: subject.id,
    lecture_id: tomorrowLecture.id,
    lecture_date: tomorrow,
    start_time: "08:00",
    end_time: "09:00",
    status: "PRESENT"
  });
  assert.equal(recorded.status, 201);
  const refreshed = (await request("GET", "/dashboard")).payload.data.upcomingLectures
    .find(lecture => lecture.id === tomorrowLecture.id);
  assert.equal(refreshed.attendance_status, "PRESENT");
  assert.equal(refreshed.attendance_record_id, recorded.payload.data.id);
});

test("timetable CRUD and lecture generation work", async () => {
  const subject = (await request("POST", "/subjects", { name: "Discrete Math", code: "MA202" })).payload.data;
  const created = (await request("POST", "/timetable", { subject_id: subject.id, day_of_week: 1, start_time: "09:00", end_time: "10:00" })).payload.data;
  assert.equal(created.subject_name, "Discrete Math");
  const generated = await request("POST", "/timetable/generate", { start_date: "2027-01-11", end_date: "2027-01-18" });
  assert.equal(generated.status, 200);
  assert.ok(generated.payload.data.generated >= 1);
  assert.equal((await request("DELETE", `/timetable/${created.id}`)).status, 200);
});

test("settings validation and persistence", async () => {
  assert.equal((await request("PUT", "/settings", { attendance_target: 85, theme: "dark", timezone: "Asia/Kolkata" })).status, 200);
  assert.equal((await request("GET", "/settings")).payload.data.attendance_target, 85);
  assert.equal((await request("PUT", "/settings", { attendance_target: 0 })).status, 400);
});

test("users cannot list or mutate another account's records", async () => {
  const originalTarget = (await request("GET", "/settings")).payload.data.attendance_target;
  const second = await request("POST", "/auth/register", {
    full_name: "Isolated User",
    email: "isolated@example.test",
    password: "StrongPassword123!"
  }, { cookie: "", adopt: false });
  const otherCookie = second.cookie;
  const subject = await request("POST", "/subjects", { name: "Private Subject", code: "PRIV1" }, { cookie: otherCookie, adopt: false });
  const subjectId = subject.payload.data.id;
  const attendance = await request("POST", "/attendance", {
    subject_id: subjectId,
    lecture_date: "2027-04-01",
    start_time: "09:00",
    status: "PRESENT"
  }, { cookie: otherCookie, adopt: false });
  const lecture = await request("POST", "/calendar", {
    subject_id: subjectId,
    lecture_date: "2027-04-02",
    start_time: "10:00",
    end_time: "11:00"
  }, { cookie: otherCookie, adopt: false });
  const otherTimetable = await request("POST", "/timetable", {
    subject_id: subjectId,
    day_of_week: 3,
    start_time: "10:00",
    end_time: "11:00"
  }, { cookie: otherCookie, adopt: false });
  const ownSubject = await request("POST", "/subjects", { name: "Primary Subject", code: "PRIM1" });
  assert.equal((await request("POST", "/calendar", {
    subject_id: ownSubject.payload.data.id,
    lecture_date: "2027-04-04",
    start_time: "12:00",
    end_time: "13:00",
    timetable_id: otherTimetable.payload.data.id
  })).status, 404);

  assert.equal((await request("GET", "/subjects", undefined, { cookie: sessionCookie, adopt: false })).payload.data.some(item => item.id === subjectId), false);
  assert.equal((await request("GET", `/subjects/${subjectId}`, undefined, { cookie: sessionCookie, adopt: false })).status, 404);
  assert.equal((await request("PUT", `/attendance/${attendance.payload.data.id}`, { status: "ABSENT" }, { cookie: sessionCookie, adopt: false })).status, 404);
  assert.equal((await request("DELETE", `/attendance/${attendance.payload.data.id}`, undefined, { cookie: sessionCookie, adopt: false })).status, 404);
  assert.equal((await request("POST", "/attendance", { subject_id: subjectId, lecture_date: "2027-04-03", status: "PRESENT" }, { cookie: sessionCookie, adopt: false })).status, 404);
  assert.equal((await request("PUT", `/calendar/${lecture.payload.data.id}`, { status: "ABSENT" }, { cookie: sessionCookie, adopt: false })).status, 404);
  assert.equal((await request("DELETE", `/calendar/${lecture.payload.data.id}`, undefined, { cookie: sessionCookie, adopt: false })).status, 404);
  assert.equal((await request("GET", "/timetable", undefined, { cookie: sessionCookie, adopt: false })).payload.data.some(item => item.subject_id === subjectId), false);

  await request("PUT", "/settings", { attendance_target: 91 }, { cookie: otherCookie, adopt: false });
  assert.equal((await request("GET", "/settings", undefined, { cookie: otherCookie, adopt: false })).payload.data.attendance_target, 91);
  assert.equal((await request("GET", "/settings", undefined, { cookie: sessionCookie, adopt: false })).payload.data.attendance_target, originalTarget);
});

test("CSV and PDF exports respond successfully", async () => {
  const headers = sessionCookie ? { cookie: sessionCookie } : {};
  const csv = await fetch(base.replace("/api", "") + "/api/analytics/export/csv", { headers });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  const pdf = await fetch(base.replace("/api", "") + "/api/analytics/export/pdf", { headers });
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-type"), /application\/pdf/);
});

test("0-lecture calculator has no division issue", () => {
  assert.deepEqual(calculateTarget(0, 0, 80), { current: 0, lecturesNeeded: 0, maxMissable: 0, consecutiveNeeded: 0 });
});

test("recovery and max-absence calculations cover exact boundaries", () => {
  assert.equal(calculateTarget(8, 10, 80).current, 80);
  assert.equal(calculateTarget(8, 10, 80).lecturesNeeded, 0);
  assert.ok(calculateTarget(8, 10, 80).maxMissable >= 0);
  assert.equal(calculateTarget(7, 10, 80).lecturesNeeded, 5);
  assert.ok(calculateTarget(7, 10, 80).consecutiveNeeded >= 5);
  assert.ok(calculateTarget(9, 10, 80).maxMissable >= 1);
});

test("profile and password management update the real account", async () => {
  const profile=await request("GET","/users/me");
  assert.equal(profile.status,200);
  assert.equal(profile.payload.data.email,"primary@example.test");
  assert.equal(profile.payload.data.role,"user");

  const wrong=await request("PUT","/auth/change-password",{
    current_password:"WrongPassword123!",
    new_password:"ChangedPassword456!",
    confirm_password:"ChangedPassword456!"
  });
  assert.equal(wrong.status,401);

  const changed=await request("PUT","/auth/change-password",{
    current_password:"StrongPassword123!",
    new_password:"ChangedPassword456!",
    confirm_password:"ChangedPassword456!"
  });
  assert.equal(changed.status,200);
  const relogin=await request("POST","/auth/login",{
    email:"primary@example.test",
    password:"ChangedPassword456!"
  },{cookie:"",adopt:false});
  assert.equal(relogin.status,200);

  const updated=await request("PUT","/users/me",{full_name:"Primary Updated User"});
  assert.equal(updated.status,200);
  assert.equal(updated.payload.data.full_name,"Primary Updated User");
});

test("environment bootstrap creates an admin and protected admin operations work", async () => {
  const adminRegistration=await request("POST","/auth/register",{
    full_name:"Bootstrap Administrator",
    email:"bootstrap-admin@example.test",
    password:"StrongPassword123!",
    confirm_password:"StrongPassword123!"
  },{cookie:"",adopt:false});
  assert.equal(adminRegistration.status,201);
  assert.equal(adminRegistration.payload.data.user.role,"admin");
  const adminCookie=adminRegistration.cookie;

  const denied=await request("PUT","/admin/users/999/status",{account_status:"disabled"});
  assert.equal(denied.status,403);

  const account=await request("POST","/auth/register",{
    full_name:"Admin Target User",
    email:"admin-target@example.test",
    password:"StrongPassword123!"
  },{cookie:"",adopt:false});
  assert.equal(account.status,201);
  const targetId=account.payload.data.user.id;

  const list=await request("GET","/admin/users",undefined,{cookie:adminCookie,adopt:false});
  assert.equal(list.status,200);
  assert.ok(list.payload.data.users.some(user=>user.id===targetId));

  const disable=await request("PUT",`/admin/users/${targetId}/status`,{account_status:"disabled"},{
    cookie:adminCookie,
    adopt:false
  });
  assert.equal(disable.status,200);
  assert.equal(disable.payload.data.account_status,"disabled");

  const detail=await request("GET",`/admin/users/${targetId}`,undefined,{cookie:adminCookie,adopt:false});
  assert.equal(detail.status,200);
  assert.equal(detail.payload.data.user.account_status,"disabled");

  const revoke=await request("DELETE",`/admin/users/${targetId}/sessions`,undefined,{cookie:adminCookie,adopt:false});
  assert.equal(revoke.status,200);
  assert.equal(revoke.payload.data.revoked,true);

  const remove=await request("DELETE",`/admin/users/${targetId}`,undefined,{cookie:adminCookie,adopt:false});
  assert.equal(remove.status,200);
  assert.equal(remove.payload.data.deleted,true);
});

for (let scenario = 1; scenario <= 240; scenario++) {
  test(`target calculation scenario ${scenario} remains mathematically consistent`, () => {
    const conducted = 5 + scenario;
    const attended = Math.min(conducted, scenario);
    const target = calculateTarget(attended, conducted, 80);
    assert.ok(Number.isFinite(target.current));
    assert.ok(target.lecturesNeeded >= 0);
    assert.ok(target.maxMissable >= 0);
    assert.ok(target.consecutiveNeeded >= 0);
  });
}
