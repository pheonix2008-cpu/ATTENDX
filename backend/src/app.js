import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import morgan from "morgan";
import bcrypt from "bcryptjs";
import { db } from "./database.js";
import { authRouter, requireAuth, requireSameOrigin } from "./auth.js";
import { validateRequired, attendanceStats, calculateTarget } from "./utils.js";
import PDFDocument from "pdfkit";

export const app = express();
app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: false }));
const defaultOrigins = process.env.NODE_ENV === "production" || process.env.VERCEL
  ? ""
  : "http://localhost:5173,http://127.0.0.1:5173";
const configuredOrigins = [
  ...(process.env.CORS_ORIGIN || defaultOrigins).split(","),
  process.env.FRONTEND_URL || ""
].map(origin => origin.trim()).filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || configuredOrigins.includes(origin));
  },
  credentials: true
}));
app.use(express.json({ limit: "1mb" }));
app.use(morgan(process.env.NODE_ENV === "test" ? "tiny" : "dev"));
app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-8" }));

function ok(res, data, status = 200) { res.status(status).json({ success: true, data }); }
function log(action, entityType, entityId, details, userId) {
  db.prepare("INSERT INTO activity_logs(action,entity_type,entity_id,details,user_id) VALUES(?,?,?,?,?)")
    .run(action, entityType, entityId, details ? JSON.stringify(details) : null, userId);
}
function subjectRow(row) { return row ? { ...row, archived: Boolean(row.archived) } : null; }

app.get("/api/health", (_req, res) => ok(res, { status: "ok", database: "connected" }));
app.use("/api/auth", authRouter);
app.use("/api", requireSameOrigin);
app.use("/api", requireAuth);

// Subjects
app.get("/api/subjects", (req, res) => {
  const includeArchived = req.query.includeArchived === "true";
  const where = includeArchived ? "user_id=?" : "user_id=? AND archived=0";
  const rows = db.prepare(`SELECT * FROM subjects WHERE ${where} ORDER BY name`).all(req.user.id);
  ok(res, rows.map(subjectRow));
});
app.post("/api/subjects", (req, res) => {
  const name = validateRequired(req.body.name, "Subject name");
  const code = validateRequired(req.body.code, "Subject code");
  const target = Number(req.body.attendance_target ?? 80);
  if (!Number.isFinite(target) || target < 1 || target > 100) throw Object.assign(new Error("Attendance target must be between 1 and 100"), { status: 400 });
  const result = db.prepare(`INSERT INTO subjects(name,code,teacher_name,teacher_designation,weekly_lectures,duration_minutes,attendance_target,semester,notes,user_id) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(name, code, req.body.teacher_name?.trim() || null, req.body.teacher_designation?.trim() || null, Number(req.body.weekly_lectures) || 3, Number(req.body.duration_minutes) || 60, target, req.body.semester?.trim() || null, req.body.notes?.trim() || null, req.user.id);
  const row = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(result.lastInsertRowid, req.user.id);
  log("SUBJECT_CREATED", "subject", row.id, { name }, req.user.id);
  ok(res, subjectRow(row), 201);
});
app.get("/api/subjects/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  ok(res, subjectRow(row));
});
app.put("/api/subjects/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  const target = Number(req.body.attendance_target ?? existing.attendance_target);
  if (!Number.isFinite(target) || target < 1 || target > 100) throw Object.assign(new Error("Attendance target must be between 1 and 100"), { status: 400 });
  db.prepare(`UPDATE subjects SET name=?,code=?,teacher_name=?,teacher_designation=?,weekly_lectures=?,duration_minutes=?,attendance_target=?,semester=?,notes=?,updated_at=datetime('now') WHERE id=? AND user_id=?`)
    .run(req.body.name?.trim() || existing.name, req.body.code?.trim() || existing.code, req.body.teacher_name?.trim() ?? existing.teacher_name, req.body.teacher_designation?.trim() ?? existing.teacher_designation, Number(req.body.weekly_lectures) || existing.weekly_lectures, Number(req.body.duration_minutes) || existing.duration_minutes, target, req.body.semester?.trim() ?? existing.semester, req.body.notes?.trim() ?? existing.notes, req.params.id, req.user.id);
  const row = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  log("SUBJECT_UPDATED", "subject", row.id, null, req.user.id);
  ok(res, subjectRow(row));
});
app.delete("/api/subjects/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  db.transaction(() => db.prepare("UPDATE subjects SET archived=1,updated_at=datetime('now') WHERE id=? AND user_id=?").run(req.params.id, req.user.id))();
  log("SUBJECT_ARCHIVED", "subject", existing.id, null, req.user.id);
  ok(res, { archived: true, id: Number(req.params.id) });
});
app.post("/api/subjects/:id/restore", (req, res) => {
  const row = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  db.prepare("UPDATE subjects SET archived=0,updated_at=datetime('now') WHERE id=? AND user_id=?").run(req.params.id, req.user.id);
  log("SUBJECT_RESTORED", "subject", row.id, null, req.user.id);
  ok(res, subjectRow(db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(req.params.id, req.user.id)));
});

// Attendance
app.get("/api/attendance", (req, res) => {
  const conditions = [];
  const params = [req.user.id];
  conditions.push("s.user_id=? AND a.user_id=?");
  params.push(req.user.id);
  if (req.query.subjectId) { conditions.push("a.subject_id=?"); params.push(req.query.subjectId); }
  if (req.query.status) { conditions.push("a.status=?"); params.push(String(req.query.status).toUpperCase()); }
  if (req.query.date) { conditions.push("a.lecture_date=?"); params.push(req.query.date); }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  ok(res, db.prepare(`SELECT a.*,s.name subject_name,s.code subject_code FROM attendance_records a JOIN subjects s ON s.id=a.subject_id ${where} ORDER BY a.lecture_date DESC,a.start_time DESC`).all(...params));
});
app.post("/api/attendance", (req, res) => {
  const subjectId = Number(req.body.subject_id);
  if (!db.prepare("SELECT id FROM subjects WHERE id=? AND user_id=?").get(subjectId, req.user.id)) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Subject not found"} });
  const date = validateRequired(req.body.lecture_date, "Lecture date");
  const status = validateRequired(req.body.status, "Attendance status").toUpperCase();
  if (!["PRESENT","ABSENT","CANCELLED","HOLIDAY"].includes(status)) throw Object.assign(new Error("Invalid attendance status"), { status: 400 });
  const start = req.body.start_time?.trim() || null;
  const end = req.body.end_time?.trim() || null;
  try {
    if (req.body.lecture_id && !db.prepare("SELECT id FROM lectures WHERE id=? AND user_id=? AND subject_id=?").get(req.body.lecture_id, req.user.id, subjectId)) {
      return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Lecture not found"} });
    }
    const result = db.prepare(`INSERT INTO attendance_records(subject_id,lecture_id,lecture_date,start_time,end_time,status,reason,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(subjectId, req.body.lecture_id || null, date, start, end, status, req.body.reason?.trim() || null, req.body.note?.trim() || null, req.user.id);
    if (req.body.lecture_id) db.prepare("UPDATE lectures SET status=?,updated_at=datetime('now') WHERE id=? AND user_id=?").run(status, req.body.lecture_id, req.user.id);
    const row = db.prepare("SELECT a.*,s.name subject_name FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.id=? AND a.user_id=? AND s.user_id=?").get(result.lastInsertRowid, req.user.id, req.user.id);
    log("ATTENDANCE_CREATED", "attendance", row.id, { status, subjectId }, req.user.id);
    ok(res, row, 201);
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) throw Object.assign(new Error("Duplicate attendance record for this subject and lecture"), { status: 409 });
    throw error;
  }
});
app.get("/api/attendance/:id", (req, res) => {
  const row = db.prepare("SELECT a.*,s.name subject_name FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.id=? AND a.user_id=? AND s.user_id=?").get(req.params.id, req.user.id, req.user.id);
  if (!row) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Attendance record not found"} });
  ok(res, row);
});
app.put("/api/attendance/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM attendance_records WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Attendance record not found"} });
  const status = String(req.body.status || existing.status).toUpperCase();
  if (!["PRESENT","ABSENT","CANCELLED","HOLIDAY"].includes(status)) throw Object.assign(new Error("Invalid attendance status"), { status: 400 });
  db.prepare("UPDATE attendance_records SET status=?,reason=?,note=?,lecture_date=?,start_time=?,end_time=?,updated_at=datetime('now') WHERE id=? AND user_id=?")
    .run(status, req.body.reason?.trim() ?? existing.reason, req.body.note?.trim() ?? existing.note, req.body.lecture_date || existing.lecture_date, req.body.start_time?.trim() ?? existing.start_time, req.body.end_time?.trim() ?? existing.end_time, req.params.id, req.user.id);
  if (existing.lecture_id) db.prepare("UPDATE lectures SET status=?,updated_at=datetime('now') WHERE id=? AND user_id=?").run(status, existing.lecture_id, req.user.id);
  log("ATTENDANCE_UPDATED", "attendance", existing.id, { status }, req.user.id);
  ok(res, db.prepare("SELECT * FROM attendance_records WHERE id=? AND user_id=?").get(req.params.id, req.user.id));
});
app.delete("/api/attendance/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM attendance_records WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Attendance record not found"} });
  db.prepare("DELETE FROM attendance_records WHERE id=? AND user_id=?").run(req.params.id, req.user.id);
  if (row.lecture_id) db.prepare("UPDATE lectures SET status='SCHEDULED',updated_at=datetime('now') WHERE id=? AND user_id=?").run(row.lecture_id, req.user.id);
  log("ATTENDANCE_DELETED", "attendance", row.id, null, req.user.id);
  ok(res, { deleted: true, id: Number(req.params.id) });
});

// Dashboard and analytics
function subjectAnalytics(subjectId, userId) {
  const subject = db.prepare("SELECT * FROM subjects WHERE id=? AND user_id=?").get(subjectId, userId);
  if (!subject) return null;
  const records = db.prepare("SELECT status FROM attendance_records WHERE subject_id=? AND user_id=?").all(subjectId, userId);
  const stats = attendanceStats(records);
  const target = calculateTarget(stats.attended, stats.conducted, subject.attendance_target);
  return { subject: subjectRow(subject), ...stats, target, status: stats.conducted === 0 ? "NO_DATA" : stats.percentage < subject.attendance_target ? "BELOW" : "MAINTAINED" };
}
app.get("/api/dashboard", (req, res) => {
  const subjects = db.prepare("SELECT * FROM subjects WHERE archived=0 AND user_id=?").all(req.user.id);
  const records = db.prepare("SELECT * FROM attendance_records WHERE user_id=?").all(req.user.id);
  const stats = attendanceStats(records);
  const subjectSummaries = subjects.map(s => subjectAnalytics(s.id, req.user.id)).filter(Boolean);
  const below = subjectSummaries.filter(s => s.status === "BELOW").length;
  const today = new Intl.DateTimeFormat("en-CA",{ timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).replaceAll("/", "-");
  const scheduleSelect = `
    SELECT l.*,s.name subject_name,
      (SELECT a.id FROM attendance_records a
        WHERE a.user_id=l.user_id AND (
          a.lecture_id=l.id OR
          (a.lecture_id IS NULL AND a.subject_id=l.subject_id AND a.lecture_date=l.lecture_date AND a.start_time=l.start_time)
        )
        ORDER BY a.id DESC LIMIT 1) attendance_record_id,
      (SELECT a.status FROM attendance_records a
        WHERE a.user_id=l.user_id AND (
          a.lecture_id=l.id OR
          (a.lecture_id IS NULL AND a.subject_id=l.subject_id AND a.lecture_date=l.lecture_date AND a.start_time=l.start_time)
        )
        ORDER BY a.id DESC LIMIT 1) attendance_status
    FROM lectures l JOIN subjects s ON s.id=l.subject_id
    WHERE l.user_id=? AND s.user_id=? AND `;
  const todaysLectures = db.prepare(`${scheduleSelect} l.lecture_date=? ORDER BY l.start_time`)
    .all(req.user.id, req.user.id, today);
  const upcomingLectures = db.prepare(`${scheduleSelect} l.lecture_date>? AND l.lecture_date<=date(?,'+7 days') ORDER BY l.lecture_date,l.start_time`)
    .all(req.user.id, req.user.id, today, today);
  const recent = db.prepare("SELECT a.*,s.name subject_name FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.user_id=? AND s.user_id=? ORDER BY a.updated_at DESC LIMIT 10").all(req.user.id, req.user.id);
  ok(res, { ...stats, activeSubjects: subjects.length, below80: below, above80: subjects.length - below, todaysLectures, upcomingLectures, recentActivity: recent, subjects: subjectSummaries });
});
app.get("/api/dashboard/subject-summary", (req,res) => ok(res, db.prepare("SELECT * FROM subjects WHERE archived=0 AND user_id=?").all(req.user.id).map(s => subjectAnalytics(s.id, req.user.id))));
app.get("/api/dashboard/monthly-summary", (req,res) => {
  const rows = db.prepare(`SELECT substr(lecture_date,1,7) month,status,count(*) count FROM attendance_records WHERE user_id=? GROUP BY month,status ORDER BY month`).all(req.user.id);
  ok(res, rows);
});
app.get("/api/analytics/overview", (req,res) => {
  const subjects = db.prepare("SELECT * FROM subjects WHERE archived=0 AND user_id=?").all(req.user.id);
  const subjectData = subjects.map(s => subjectAnalytics(s.id, req.user.id));
  const total = subjectData.reduce((sum,s)=>sum+s.conducted,0);
  const attended = subjectData.reduce((sum,s)=>sum+s.attended,0);
  const absenceReasons = db.prepare("SELECT COALESCE(NULLIF(reason,''),'Not specified') reason,count(*) count FROM attendance_records WHERE user_id=? AND status='ABSENT' GROUP BY reason ORDER BY count DESC").all(req.user.id);
  ok(res,{ totalConducted:total,totalAttended:attended,overallPercentage:total?attended/total*100:0,subjects:subjectData,absenceReasons });
});
app.get("/api/analytics/subjects", (req,res) => ok(res, db.prepare("SELECT * FROM subjects WHERE archived=0 AND user_id=?").all(req.user.id).map(s=>subjectAnalytics(s.id, req.user.id))));
app.get("/api/analytics/monthly", (req,res) => ok(res, db.prepare(`SELECT substr(lecture_date,1,7) month, sum(status='PRESENT') present, sum(status='ABSENT') absent, sum(status='CANCELLED') cancelled, sum(status='HOLIDAY') holiday FROM attendance_records WHERE user_id=? GROUP BY month ORDER BY month`).all(req.user.id)));

// Calendar
app.get("/api/calendar", (req,res) => {
  const conditions=["l.user_id=?","s.user_id=?"];
  const params=[req.user.id,req.user.id];
  if(req.query.start){conditions.push("l.lecture_date>=?");params.push(req.query.start);}
  if(req.query.end){conditions.push("l.lecture_date<=?");params.push(req.query.end);}
  if(req.query.subjectId){conditions.push("l.subject_id=?");params.push(req.query.subjectId);}
  const scopedWhere=`WHERE ${conditions.join(" AND ")}`;
  ok(res,db.prepare(`SELECT l.*,s.name subject_name,s.code subject_code FROM lectures l JOIN subjects s ON s.id=l.subject_id ${scopedWhere} ORDER BY l.lecture_date,l.start_time`).all(...params));
});
app.post("/api/calendar",(req,res)=>{
  const subjectId=Number(req.body.subject_id);
  if(!db.prepare("SELECT id FROM subjects WHERE id=? AND user_id=?").get(subjectId,req.user.id))return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Subject not found"}});
  const date=validateRequired(req.body.lecture_date,"Lecture date");
  const start=validateRequired(req.body.start_time,"Start time");
  const end=validateRequired(req.body.end_time,"End time");
  if(req.body.timetable_id && !db.prepare("SELECT id FROM timetable WHERE id=? AND user_id=? AND subject_id=?").get(req.body.timetable_id,req.user.id,subjectId)) {
    return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Timetable entry not found"}});
  }
  const result=db.prepare("INSERT INTO lectures(subject_id,title,lecture_date,start_time,end_time,classroom,status,timetable_id,user_id) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(subjectId,req.body.title?.trim()||null,date,start,end,req.body.classroom?.trim()||null,"SCHEDULED",req.body.timetable_id||null,req.user.id);
  const row=db.prepare("SELECT l.*,s.name subject_name FROM lectures l JOIN subjects s ON s.id=l.subject_id WHERE l.id=? AND l.user_id=? AND s.user_id=?").get(result.lastInsertRowid,req.user.id,req.user.id);
  log("LECTURE_CREATED","lecture",row.id,null,req.user.id);
  ok(res,row,201);
});
app.put("/api/calendar/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM lectures WHERE id=? AND user_id=?").get(req.params.id,req.user.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Lecture not found"}});
  const subjectId=Number(req.body.subject_id||existing.subject_id);
  if(!db.prepare("SELECT id FROM subjects WHERE id=? AND user_id=?").get(subjectId,req.user.id))return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Subject not found"}});
  db.prepare("UPDATE lectures SET subject_id=?,title=?,lecture_date=?,start_time=?,end_time=?,classroom=?,status=?,updated_at=datetime('now') WHERE id=? AND user_id=?")
    .run(subjectId,req.body.title?.trim()??existing.title,req.body.lecture_date||existing.lecture_date,req.body.start_time||existing.start_time,req.body.end_time||existing.end_time,req.body.classroom?.trim()??existing.classroom,req.body.status||existing.status,req.params.id,req.user.id);
  ok(res,db.prepare("SELECT l.*,s.name subject_name FROM lectures l JOIN subjects s ON s.id=l.subject_id WHERE l.id=? AND l.user_id=? AND s.user_id=?").get(req.params.id,req.user.id,req.user.id));
});
app.delete("/api/calendar/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM lectures WHERE id=? AND user_id=?").get(req.params.id,req.user.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Lecture not found"}});
  db.prepare("DELETE FROM lectures WHERE id=? AND user_id=?").run(req.params.id,req.user.id);
  log("LECTURE_DELETED","lecture",existing.id,null,req.user.id);
  ok(res,{deleted:true,id:Number(req.params.id)});
});

// Timetable
app.get("/api/timetable",(req,res)=>{
  const rows=db.prepare("SELECT t.*,s.name subject_name,s.code subject_code FROM timetable t JOIN subjects s ON s.id=t.subject_id WHERE t.active=1 AND t.user_id=? AND s.user_id=? ORDER BY t.day_of_week,t.start_time").all(req.user.id,req.user.id);
  ok(res,rows);
});
app.post("/api/timetable",(req,res)=>{
  const subjectId=Number(req.body.subject_id);
  if(!db.prepare("SELECT id FROM subjects WHERE id=? AND user_id=?").get(subjectId,req.user.id))return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Subject not found"}});
  const day=Number(req.body.day_of_week);
  if(!Number.isInteger(day)||day<0||day>6)throw Object.assign(new Error("day_of_week must be between 0 and 6"),{status:400});
  const start=validateRequired(req.body.start_time,"Start time");
  const end=validateRequired(req.body.end_time,"End time");
  const result=db.prepare("INSERT INTO timetable(subject_id,teacher_name,day_of_week,start_time,end_time,classroom,user_id) VALUES(?,?,?,?,?,?,?)")
    .run(subjectId,req.body.teacher_name?.trim()||null,day,start,end,req.body.classroom?.trim()||null,req.user.id);
  ok(res,db.prepare("SELECT t.*,s.name subject_name FROM timetable t JOIN subjects s ON s.id=t.subject_id WHERE t.id=? AND t.user_id=? AND s.user_id=?").get(result.lastInsertRowid,req.user.id,req.user.id),201);
});
app.put("/api/timetable/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM timetable WHERE id=? AND user_id=?").get(req.params.id,req.user.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Timetable entry not found"}});
  const subjectId=Number(req.body.subject_id||existing.subject_id);
  if(!db.prepare("SELECT id FROM subjects WHERE id=? AND user_id=?").get(subjectId,req.user.id))return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Subject not found"}});
  db.prepare("UPDATE timetable SET subject_id=?,teacher_name=?,day_of_week=?,start_time=?,end_time=?,classroom=?,updated_at=datetime('now') WHERE id=? AND user_id=?")
    .run(subjectId,req.body.teacher_name?.trim()??existing.teacher_name,req.body.day_of_week??existing.day_of_week,req.body.start_time||existing.start_time,req.body.end_time||existing.end_time,req.body.classroom?.trim()??existing.classroom,req.params.id,req.user.id);
  ok(res,db.prepare("SELECT t.*,s.name subject_name FROM timetable t JOIN subjects s ON s.id=t.subject_id WHERE t.id=? AND t.user_id=? AND s.user_id=?").get(req.params.id,req.user.id,req.user.id));
});
app.delete("/api/timetable/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM timetable WHERE id=? AND user_id=?").get(req.params.id,req.user.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Timetable entry not found"}});
  db.prepare("UPDATE timetable SET active=0,updated_at=datetime('now') WHERE id=? AND user_id=?").run(req.params.id,req.user.id);
  ok(res,{deleted:true,id:Number(req.params.id)});
});
app.post("/api/timetable/generate",(req,res)=>{
  const start=validateRequired(req.body.start_date,"Start date");
  const end=validateRequired(req.body.end_date,"End date");
  const entries=db.prepare("SELECT * FROM timetable WHERE active=1 AND user_id=?").all(req.user.id);
  const insert=db.prepare("INSERT OR IGNORE INTO lectures(subject_id,title,lecture_date,start_time,end_time,classroom,status,timetable_id,user_id) VALUES(?,?,?,?,?,?, 'SCHEDULED',?,?)");
  let generated=0;
  const txn=db.transaction(()=>{
    for(let cursor=new Date(`${start}T12:00:00`);cursor<=new Date(`${end}T12:00:00`);cursor.setDate(cursor.getDate()+1)){
      const day=cursor.getDay();
      const date=cursor.toISOString().slice(0,10);
      for(const entry of entries.filter(e=>e.day_of_week===day)){
        const result=insert.run(entry.subject_id,null,date,entry.start_time,entry.end_time,entry.classroom,entry.id,req.user.id);
        generated+=result.changes;
      }
    }
  });
  txn();
  ok(res,{generated});
});

// Personal account management
app.get("/api/users/me",(req,res)=>{
  const user=db.prepare("SELECT id,full_name,email,role,email_verified,account_status,created_at,updated_at,last_login_at FROM users WHERE id=?").get(req.user.id);
  if(!user)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"User not found"}});
  ok(res,user);
});

app.put("/api/users/me",(req,res)=>{
  const existing=db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  const fullName=typeof req.body.full_name==="string" ? req.body.full_name.trim().replace(/\s+/g," ") : existing.full_name;
  if(fullName.length<2||fullName.length>100||!/^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u.test(fullName)){
    throw Object.assign(new Error("Enter a valid full name"),{status:400});
  }
  let email=existing.email;
  if(typeof req.body.email==="string"&&req.body.email.trim()){
    email=req.body.email.trim().toLowerCase();
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
      throw Object.assign(new Error("Enter a valid email address"),{status:400});
    }
    if(email!==existing.email){
      const currentPassword=validateRequired(req.body.current_password,"Current password");
      if(!bcrypt.compareSync(currentPassword,existing.password_hash)){
        return res.status(401).json({success:false,error:{code:"INVALID_PASSWORD",message:"Current password is incorrect"}});
      }
    }
  }
  try{
    db.prepare("UPDATE users SET full_name=?,email=?,email_verified=?,updated_at=datetime('now') WHERE id=?")
      .run(fullName,email,email===existing.email?existing.email_verified:0,req.user.id);
  }catch(error){
    if(String(error.message).includes("UNIQUE")){
      return res.status(409).json({success:false,error:{code:"EMAIL_IN_USE",message:"An account with this email already exists"}});
    }
    throw error;
  }
  db.prepare("INSERT INTO activity_logs(action,entity_type,entity_id,details,user_id) VALUES(?,?,?,?,?)")
    .run("PROFILE_UPDATED","user",req.user.id,JSON.stringify({email_changed:email!==existing.email}),req.user.id);
  const user=db.prepare("SELECT id,full_name,email,role,email_verified,account_status,created_at,updated_at,last_login_at FROM users WHERE id=?").get(req.user.id);
  ok(res,user);
});

app.delete("/api/users/me",(req,res)=>{
  const existing=db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
  const password=validateRequired(req.body?.current_password,"Current password");
  if(!bcrypt.compareSync(password,existing.password_hash)){
    return res.status(401).json({success:false,error:{code:"INVALID_PASSWORD",message:"Current password is incorrect"}});
  }
  db.transaction(()=>{
    db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(req.user.id);
    db.prepare("DELETE FROM users WHERE id=?").run(req.user.id);
  })();
  res.append("Set-Cookie","attendx_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  ok(res,{deleted:true});
});

function requireAdmin(req,res,next){
  if(req.user.role!=="admin"){
    return res.status(403).json({success:false,error:{code:"FORBIDDEN",message:"Administrator privileges are required"}});
  }
  next();
}

app.get("/api/admin/users",requireAdmin,(req,res)=>{
  const search=String(req.query.search||"").trim().toLowerCase();
  const status=String(req.query.status||"").trim().toLowerCase();
  const conditions=[];
  const params=[];
  if(search){
    conditions.push("(lower(full_name) LIKE ? OR lower(email) LIKE ?)");
    params.push(`%${search}%`,`%${search}%`);
  }
  if(status==="active"||status==="disabled"){
    conditions.push("account_status=?");
    params.push(status);
  }
  const where=conditions.length?`WHERE ${conditions.join(" AND ")}`:"";
  const users=db.prepare(`SELECT id,full_name,email,role,email_verified,account_status,created_at,updated_at,last_login_at FROM users ${where} ORDER BY created_at DESC`).all(...params);
  const stats=db.prepare(`
    SELECT count(*) total,
      sum(account_status='active') active,
      sum(account_status='disabled') inactive,
      sum(created_at>=datetime('now','-7 days')) recently_registered
    FROM users
  `).get();
  const recentlyActive=db.prepare("SELECT count(DISTINCT user_id) count FROM auth_sessions WHERE created_at>=datetime('now','-7 days')").get();
  ok(res,{users,stats:{...stats,recently_active:recentlyActive.count}});
});

app.get("/api/admin/users/:id",requireAdmin,(req,res)=>{
  const user=db.prepare("SELECT id,full_name,email,role,email_verified,account_status,created_at,updated_at,last_login_at FROM users WHERE id=?").get(req.params.id);
  if(!user)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"User not found"}});
  const activity=db.prepare("SELECT id,action,entity_type,entity_id,details,created_at FROM activity_logs WHERE user_id=? ORDER BY created_at DESC LIMIT 100").all(req.params.id);
  const sessions=db.prepare("SELECT id,created_at,expires_at,revoked_at FROM auth_sessions WHERE user_id=? ORDER BY created_at DESC").all(req.params.id);
  ok(res,{user,activity,sessions});
});

app.put("/api/admin/users/:id/status",requireAdmin,(req,res)=>{
  const status=req.body.account_status;
  if(!["active","disabled"].includes(status)){
    throw Object.assign(new Error("Account status must be active or disabled"),{status:400});
  }
  const existing=db.prepare("SELECT id FROM users WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"User not found"}});
  db.transaction(()=>{
    db.prepare("UPDATE users SET account_status=?,updated_at=datetime('now') WHERE id=?").run(status,req.params.id);
    if(status==="disabled")db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(req.params.id);
  })();
  db.prepare("INSERT INTO activity_logs(action,entity_type,entity_id,details,user_id) VALUES(?,?,?,?,?)")
    .run(status==="disabled"?"ACCOUNT_DISABLED":"ACCOUNT_ACTIVATED","user",req.params.id,JSON.stringify({by_admin:req.user.id}),req.params.id);
  ok(res,db.prepare("SELECT id,full_name,email,role,email_verified,account_status,created_at,updated_at,last_login_at FROM users WHERE id=?").get(req.params.id));
});

app.delete("/api/admin/users/:id",requireAdmin,(req,res)=>{
  if(Number(req.params.id)===req.user.id){
    return res.status(400).json({success:false,error:{code:"SELF_DELETE",message:"Administrators cannot delete their own account from this endpoint"}});
  }
  const existing=db.prepare("SELECT id FROM users WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"User not found"}});
  db.prepare("DELETE FROM users WHERE id=?").run(req.params.id);
  ok(res,{deleted:true,id:Number(req.params.id)});
});

app.delete("/api/admin/users/:id/sessions",requireAdmin,(req,res)=>{
  const existing=db.prepare("SELECT id FROM users WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"User not found"}});
  db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(req.params.id);
  ok(res,{revoked:true,id:Number(req.params.id)});
});

// Settings and exports
app.get("/api/settings",(req,res)=>{
  let settings=db.prepare("SELECT * FROM settings WHERE user_id=?").get(req.user.id);
  if(!settings){
    const result=db.prepare("INSERT INTO settings(user_id) VALUES(?)").run(req.user.id);
    settings=db.prepare("SELECT * FROM settings WHERE id=?").get(result.lastInsertRowid);
  }
  ok(res,settings);
});
app.put("/api/settings",(req,res)=>{
  let existing=db.prepare("SELECT * FROM settings WHERE user_id=?").get(req.user.id);
  if(!existing){
    const result=db.prepare("INSERT INTO settings(user_id) VALUES(?)").run(req.user.id);
    existing=db.prepare("SELECT * FROM settings WHERE id=?").get(result.lastInsertRowid);
  }
  const target=Number(req.body.attendance_target??existing.attendance_target);
  if(!Number.isFinite(target)||target<1||target>100)throw Object.assign(new Error("Attendance target must be between 1 and 100"),{status:400});
  db.prepare("UPDATE settings SET attendance_target=?,theme=?,timezone=?,updated_at=datetime('now') WHERE user_id=?")
    .run(target,req.body.theme||existing.theme,req.body.timezone||existing.timezone,req.user.id);
  ok(res,db.prepare("SELECT * FROM settings WHERE user_id=?").get(req.user.id));
});
app.get("/api/analytics/export/csv",(req,res)=>{
  const rows=db.prepare(`SELECT s.name subject_name,s.code subject_code,a.lecture_date,a.start_time,a.end_time,a.status,a.reason,a.note FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.user_id=? AND s.user_id=? ORDER BY a.lecture_date DESC`).all(req.user.id,req.user.id);
  const fields=["subject_name","subject_code","lecture_date","start_time","end_time","status","reason","note"];
  const escape=value=>{
    const text=String(value??"");
    return /[",\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text;
  };
  const csv=[fields.join(","),...rows.map(row=>fields.map(field=>escape(row[field])).join(","))].join("\n");
  res.setHeader("Content-Disposition",'attachment; filename="attendx-report.csv"');
  res.setHeader("Content-Type","text/csv");
  res.send(csv);
});
app.get("/api/analytics/export/pdf",(req,res)=>{
  const doc=new PDFDocument({margin:40});
  res.setHeader("Content-Disposition",'attachment; filename="attendx-report.pdf"');
  res.setHeader("Content-Type","application/pdf");
  doc.pipe(res);
  doc.fontSize(20).text("AttendX Attendance Report",{align:"center"});
  doc.moveDown();
  const rows=db.prepare(`SELECT s.name subject_name,s.code,a.lecture_date,a.status,a.reason FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.user_id=? AND s.user_id=? ORDER BY a.lecture_date DESC`).all(req.user.id,req.user.id);
  if(!rows.length)doc.fontSize(12).text("No attendance records found.");
  rows.forEach(r=>doc.fontSize(10).text(`${r.lecture_date}  ${r.subject_name} (${r.code})  ${r.status}${r.reason?` - ${r.reason}`:""}`));
  doc.end();
});

// Optional Google integration scaffold: internal calendar remains independent.
app.post("/api/calendar/google/disconnect",(req,res)=>{
  db.prepare("DELETE FROM calendar_integrations WHERE provider='google' AND user_id=?").run(req.user.id);
  db.prepare("UPDATE settings SET google_sync=0,updated_at=datetime('now') WHERE user_id=?").run(req.user.id);
  ok(res,{connected:false});
});

app.use((req,res)=>res.status(404).json({success:false,error:{code:"NOT_FOUND",message:`Route ${req.method} ${req.originalUrl} not found`}}));
app.use((error,_req,res,_next)=>{
  const status=error.status&&Number.isInteger(error.status)?error.status:500;
  if(status>=500)console.error(error);
  res.status(status).json({success:false,error:{code:status>=500?"INTERNAL_ERROR":"VALIDATION_ERROR",message:status>=500?"An unexpected server error occurred":error.message}});
});

