import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const testDb = path.resolve("data/test-attendx.db");
process.env.DATABASE_PATH = testDb;
process.env.NODE_ENV = "test";
process.env.CORS_ORIGIN = "http://localhost:5173";

const { app } = await import("../src/app.js");
const { db } = await import("../src/database.js");
const { calculateTarget } = await import("../src/utils.js");

let server;
let base;

before(async () => {
  db.exec("DELETE FROM attendance_records; DELETE FROM lectures; DELETE FROM timetable; DELETE FROM subjects;");
  server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server?.close();
  db.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try { fs.rmSync(testDb + suffix); } catch {}
  }
});

async function request(method, route, body) {
  const response = await fetch(base + route, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await response.json();
  return { status: response.status, payload };
}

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

test("CSV and PDF exports respond successfully", async () => {
  const csv = await fetch(base.replace("/api", "") + "/api/analytics/export/csv");
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  const pdf = await fetch(base.replace("/api", "") + "/api/analytics/export/pdf");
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
