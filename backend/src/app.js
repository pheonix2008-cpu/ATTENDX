import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import morgan from "morgan";
import { db } from "./database.js";
import { validateRequired, paginate, attendanceStats, calculateTarget } from "./utils.js";
import PDFDocument from "pdfkit";

export const app = express();
app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") || true }));
app.use(express.json({ limit: "1mb" }));
app.use(morgan(process.env.NODE_ENV === "test" ? "tiny" : "dev"));
app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-8" }));

function ok(res, data, status = 200) { res.status(status).json({ success: true, data }); }
function log(action, entityType, entityId, details) {
  db.prepare("INSERT INTO activity_logs(action,entity_type,entity_id,details) VALUES(?,?,?,?)")
    .run(action, entityType, entityId, details ? JSON.stringify(details) : null);
}
function subjectRow(row) { return row ? { ...row, archived: Boolean(row.archived) } : null; }

app.get("/api/health", (_req, res) => ok(res, { status: "ok", database: "connected" }));

// Subjects
app.get("/api/subjects", (req, res) => {
  const includeArchived = req.query.includeArchived === "true";
  const where = includeArchived ? "" : "WHERE archived = 0";
  const rows = db.prepare(`SELECT * FROM subjects ${where} ORDER BY name`).all();
  ok(res, rows.map(subjectRow));
});
app.post("/api/subjects", (req, res) => {
  const name = validateRequired(req.body.name, "Subject name");
  const code = validateRequired(req.body.code, "Subject code");
  const target = Number(req.body.attendance_target ?? 80);
  if (!Number.isFinite(target) || target < 1 || target > 100) throw Object.assign(new Error("Attendance target must be between 1 and 100"), { status: 400 });
  const result = db.prepare(`INSERT INTO subjects(name,code,teacher_name,teacher_designation,weekly_lectures,duration_minutes,attendance_target,semester,notes) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(name, code, req.body.teacher_name?.trim() || null, req.body.teacher_designation?.trim() || null, Number(req.body.weekly_lectures) || 3, Number(req.body.duration_minutes) || 60, target, req.body.semester?.trim() || null, req.body.notes?.trim() || null);
  const row = db.prepare("SELECT * FROM subjects WHERE id=?").get(result.lastInsertRowid);
  log("SUBJECT_CREATED", "subject", row.id, { name });
  ok(res, subjectRow(row), 201);
});
app.get("/api/subjects/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  ok(res, subjectRow(row));
});
app.put("/api/subjects/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!existing) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  const target = Number(req.body.attendance_target ?? existing.attendance_target);
  if (!Number.isFinite(target) || target < 1 || target > 100) throw Object.assign(new Error("Attendance target must be between 1 and 100"), { status: 400 });
  db.prepare(`UPDATE subjects SET name=?,code=?,teacher_name=?,teacher_designation=?,weekly_lectures=?,duration_minutes=?,attendance_target=?,semester=?,notes=?,updated_at=datetime('now') WHERE id=?`)
    .run(req.body.name?.trim() || existing.name, req.body.code?.trim() || existing.code, req.body.teacher_name?.trim() ?? existing.teacher_name, req.body.teacher_designation?.trim() ?? existing.teacher_designation, Number(req.body.weekly_lectures) || existing.weekly_lectures, Number(req.body.duration_minutes) || existing.duration_minutes, target, req.body.semester?.trim() ?? existing.semester, req.body.notes?.trim() ?? existing.notes, req.params.id);
  const row = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  log("SUBJECT_UPDATED", "subject", row.id);
  ok(res, subjectRow(row));
});
app.delete("/api/subjects/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!existing) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  db.transaction(() => db.prepare("UPDATE subjects SET archived=1,updated_at=datetime('now') WHERE id=?").run(req.params.id))();
  log("SUBJECT_ARCHIVED", "subject", existing.id);
  ok(res, { archived: true, id: Number(req.params.id) });
});
app.post("/api/subjects/:id/restore", (req, res) => {
  const row = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ success:false, error:{ code:"NOT_FOUND", message:"Subject not found" } });
  db.prepare("UPDATE subjects SET archived=0,updated_at=datetime('now') WHERE id=?").run(req.params.id);
  log("SUBJECT_RESTORED", "subject", row.id);
  ok(res, subjectRow(db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id)));
});

// Attendance
app.get("/api/attendance", (req, res) => {
  const conditions = [];
  const params = [];
  if (req.query.subjectId) { conditions.push("a.subject_id=?"); params.push(req.query.subjectId); }
  if (req.query.status) { conditions.push("a.status=?"); params.push(String(req.query.status).toUpperCase()); }
  if (req.query.date) { conditions.push("a.lecture_date=?"); params.push(req.query.date); }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  ok(res, db.prepare(`SELECT a.*,s.name subject_name,s.code subject_code FROM attendance_records a JOIN subjects s ON s.id=a.subject_id ${where} ORDER BY a.lecture_date DESC,a.start_time DESC`).all(...params));
});
app.post("/api/attendance", (req, res) => {
  const subjectId = Number(req.body.subject_id);
  if (!db.prepare("SELECT id FROM subjects WHERE id=?").get(subjectId)) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Subject not found"} });
  const date = validateRequired(req.body.lecture_date, "Lecture date");
  const status = validateRequired(req.body.status, "Attendance status").toUpperCase();
  if (!["PRESENT","ABSENT","CANCELLED","HOLIDAY"].includes(status)) throw Object.assign(new Error("Invalid attendance status"), { status: 400 });
  const start = req.body.start_time?.trim() || null;
  const end = req.body.end_time?.trim() || null;
  try {
    const result = db.prepare(`INSERT INTO attendance_records(subject_id,lecture_id,lecture_date,start_time,end_time,status,reason,note) VALUES(?,?,?,?,?,?,?,?)`)
      .run(subjectId, req.body.lecture_id || null, date, start, end, status, req.body.reason?.trim() || null, req.body.note?.trim() || null);
    if (req.body.lecture_id) db.prepare("UPDATE lectures SET status=?,updated_at=datetime('now') WHERE id=?").run(status, req.body.lecture_id);
    const row = db.prepare("SELECT a.*,s.name subject_name FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.id=?").get(result.lastInsertRowid);
    log("ATTENDANCE_CREATED", "attendance", row.id, { status, subjectId });
    ok(res, row, 201);
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) throw Object.assign(new Error("Duplicate attendance record for this subject and lecture"), { status: 409 });
    throw error;
  }
});
app.get("/api/attendance/:id", (req, res) => {
  const row = db.prepare("SELECT a.*,s.name subject_name FROM attendance_records a JOIN subjects s ON s.id=a.subject_id WHERE a.id=?").get(req.params.id);
  if (!row) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Attendance record not found"} });
  ok(res, row);
});
app.put("/api/attendance/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM attendance_records WHERE id=?").get(req.params.id);
  if (!existing) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Attendance record not found"} });
  const status = String(req.body.status || existing.status).toUpperCase();
  if (!["PRESENT","ABSENT","CANCELLED","HOLIDAY"].includes(status)) throw Object.assign(new Error("Invalid attendance status"), { status: 400 });
  db.prepare("UPDATE attendance_records SET status=?,reason=?,note=?,lecture_date=?,start_time=?,end_time=?,updated_at=datetime('now') WHERE id=?")
    .run(status, req.body.reason?.trim() ?? existing.reason, req.body.note?.trim() ?? existing.note, req.body.lecture_date || existing.lecture_date, req.body.start_time?.trim() ?? existing.start_time, req.body.end_time?.trim() ?? existing.end_time, req.params.id);
  if (existing.lecture_id) db.prepare("UPDATE lectures SET status=?,updated_at=datetime('now') WHERE id=?").run(status, existing.lecture_id);
  log("ATTENDANCE_UPDATED", "attendance", existing.id, { status });
  ok(res, db.prepare("SELECT * FROM attendance_records WHERE id=?").get(req.params.id));
});
app.delete("/api/attendance/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM attendance_records WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ success:false,error:{code:"NOT_FOUND",message:"Attendance record not found"} });
  db.prepare("DELETE FROM attendance_records WHERE id=?").run(req.params.id);
  if (row.lecture_id) db.prepare("UPDATE lectures SET status='SCHEDULED',updated_at=datetime('now') WHERE id=?").run(row.lecture_id);
  log("ATTENDANCE_DELETED", "attendance", row.id);
  ok(res, { deleted: true, id: Number(req.params.id) });
});

// Dashboard and analytics
function subjectAnalytics(subjectId) {
  const subject = db.prepare("SELECT * FROM subjects WHERE id=?").get(subjectId);
  if (!subject) return null;
  const records = db.prepare("SELECT status FROM attendance_records WHERE subject_id=?").all(subjectId);
  const stats = attendanceStats(records);
  const target = calculateTarget(stats.attended, stats.conducted, subject.attendance_target);
  return { subject: subjectRow(subject), ...stats, target, status: stats.conducted === 0 ? "NO_DATA" : stats.percentage < subject.attendance_target ? "BELOW" : "MAINTAINED" };
}
app.get("/api/dashboard", (_req, res) => {
  const subjects = db.prepare("SELECT * FROM subjects WHERE archived=0").all();
  const records = db.prepare("SELECT * FROM attendance_records").all();
  const stats = attendanceStats(records);
  const subjectSummaries = subjects.map(s => subjectAnalytics(s.id)).filter(Boolean);
  const below = subjectSummaries.filter(s => s.status === "BELOW").length;
  const today = new Intl.DateTimeFormat("en-CA",{ timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).replaceAll("/", "-");
  const todaysLectures = db.prepare("SELECT l.*,s.name subject_name FROM lectures l JOIN subjects s ON s.id=l.subject_id WHERE l.lecture_date=? ORDER BY l.start_time").all(today);
  const upcomingLectures = db.prepare("SELECT l.*,s.name subject_name FROM lectures l JOIN subjects s ON s.id=l.subject_id WHERE l.lecture_date>? ORDER BY l.lecture_date,l.start_time LIMIT 10").all(today);
  const recent = db.prepare("SELECT a.*,s.name subject_name FROM attendance_records a JOIN subjects s ON s.id=a.subject_id ORDER BY a.updated_at DESC LIMIT 10").all();
  ok(res, { ...stats, activeSubjects: subjects.length, below80: below, above80: subjects.length - below, todaysLectures, upcomingLectures, recentActivity: recent, subjects: subjectSummaries });
});
app.get("/api/dashboard/subject-summary", (_req,res) => ok(res, db.prepare("SELECT * FROM subjects WHERE archived=0").all().map(s => subjectAnalytics(s.id))));
app.get("/api/dashboard/monthly-summary", (_req,res) => {
  const rows = db.prepare(`SELECT substr(lecture_date,1,7) month,status,count(*) count FROM attendance_records GROUP BY month,status ORDER BY month`).all();
  ok(res, rows);
});
app.get("/api/analytics/overview", (_req,res) => {
  const subjects = db.prepare("SELECT * FROM subjects WHERE archived=0").all();
  const subjectData = subjects.map(s => subjectAnalytics(s.id));
  const total = subjectData.reduce((sum,s)=>sum+s.conducted,0);
  const attended = subjectData.reduce((sum,s)=>sum+s.attended,0);
  const absenceReasons = db.prepare("SELECT COALESCE(NULLIF(reason,''),'Not specified') reason,count(*) count FROM attendance_records WHERE status='ABSENT' GROUP BY reason ORDER BY count DESC").all();
  ok(res,{ totalConducted:total,totalAttended:attended,overallPercentage:total?attended/total*100:0,subjects:subjectData,absenceReasons });
});
app.get("/api/analytics/subjects", (_req,res) => ok(res, db.prepare("SELECT * FROM subjects WHERE archived=0").all().map(s=>subjectAnalytics(s.id))));
app.get("/api/analytics/monthly", (_req,res) => ok(res, db.prepare(`SELECT substr(lecture_date,1,7) month, sum(status='PRESENT') present, sum(status='ABSENT') absent, sum(status='CANCELLED') cancelled, sum(status='HOLIDAY') holiday FROM attendance_records GROUP BY month ORDER BY month`).all()));

// Calendar
app.get("/api/calendar", (req,res) => {
  const conditions=[]; const params=[];
  if(req.query.start){conditions.push("l.lecture_date>=?");params.push(req.query.start);}
  if(req.query.end){conditions.push("l.lecture_date<=?");params.push(req.query.end);}
  if(req.query.subjectId){conditions.push("l.subject_id=?");params.push(req.query.subjectId);}
  const where=conditions.length?`WHERE ${conditions.join(" AND ")}`:"";
  ok(res,db.prepare(`SELECT l.*,s.name subject_name,s.code subject_code FROM lectures l JOIN subjects s ON s.id=l.subject_id ${where} ORDER BY l.lecture_date,l.start_time`).all(...params));
});
app.post("/api/calendar",(req,res)=>{
  const subjectId=Number(req.body.subject_id);
  if(!db.prepare("SELECT id FROM subjects WHERE id=?").get(subjectId))return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Subject not found"}});
  const date=validateRequired(req.body.lecture_date,"Lecture date");
  const start=validateRequired(req.body.start_time,"Start time");
  const end=validateRequired(req.body.end_time,"End time");
  const result=db.prepare("INSERT INTO lectures(subject_id,title,lecture_date,start_time,end_time,classroom,status,timetable_id) VALUES(?,?,?,?,?,?,?,?)")
    .run(subjectId,req.body.title?.trim()||null,date,start,end,req.body.classroom?.trim()||null,"SCHEDULED",req.body.timetable_id||null);
  const row=db.prepare("SELECT l.*,s.name subject_name FROM lectures l JOIN subjects s ON s.id=l.subject_id WHERE l.id=?").get(result.lastInsertRowid);
  log("LECTURE_CREATED","lecture",row.id);
  ok(res,row,201);
});
app.put("/api/calendar/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM lectures WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Lecture not found"}});
  db.prepare("UPDATE lectures SET subject_id=?,title=?,lecture_date=?,start_time=?,end_time=?,classroom=?,status=?,updated_at=datetime('now') WHERE id=?")
    .run(req.body.subject_id||existing.subject_id,req.body.title?.trim()??existing.title,req.body.lecture_date||existing.lecture_date,req.body.start_time||existing.start_time,req.body.end_time||existing.end_time,req.body.classroom?.trim()??existing.classroom,req.body.status||existing.status,req.params.id);
  ok(res,db.prepare("SELECT l.*,s.name subject_name FROM lectures l JOIN subjects s ON s.id=l.subject_id WHERE l.id=?").get(req.params.id));
});
app.delete("/api/calendar/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM lectures WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Lecture not found"}});
  db.prepare("DELETE FROM lectures WHERE id=?").run(req.params.id);
  log("LECTURE_DELETED","lecture",existing.id);
  ok(res,{deleted:true,id:Number(req.params.id)});
});

// Timetable
app.get("/api/timetable",(req,res)=>{
  const rows=db.prepare("SELECT t.*,s.name subject_name,s.code subject_code FROM timetable t JOIN subjects s ON s.id=t.subject_id WHERE t.active=1 ORDER BY t.day_of_week,t.start_time").all();
  ok(res,rows);
});
app.post("/api/timetable",(req,res)=>{
  const subjectId=Number(req.body.subject_id);
  if(!db.prepare("SELECT id FROM subjects WHERE id=?").get(subjectId))return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Subject not found"}});
  const day=Number(req.body.day_of_week);
  if(!Number.isInteger(day)||day<0||day>6)throw Object.assign(new Error("day_of_week must be between 0 and 6"),{status:400});
  const start=validateRequired(req.body.start_time,"Start time");
  const end=validateRequired(req.body.end_time,"End time");
  const result=db.prepare("INSERT INTO timetable(subject_id,teacher_name,day_of_week,start_time,end_time,classroom) VALUES(?,?,?,?,?,?)")
    .run(subjectId,req.body.teacher_name?.trim()||null,day,start,end,req.body.classroom?.trim()||null);
  ok(res,db.prepare("SELECT t.*,s.name subject_name FROM timetable t JOIN subjects s ON s.id=t.subject_id WHERE t.id=?").get(result.lastInsertRowid),201);
});
app.put("/api/timetable/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM timetable WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Timetable entry not found"}});
  db.prepare("UPDATE timetable SET subject_id=?,teacher_name=?,day_of_week=?,start_time=?,end_time=?,classroom=?,updated_at=datetime('now') WHERE id=?")
    .run(req.body.subject_id||existing.subject_id,req.body.teacher_name?.trim()??existing.teacher_name,req.body.day_of_week??existing.day_of_week,req.body.start_time||existing.start_time,req.body.end_time||existing.end_time,req.body.classroom?.trim()??existing.classroom,req.params.id);
  ok(res,db.prepare("SELECT t.*,s.name subject_name FROM timetable t JOIN subjects s ON s.id=t.subject_id WHERE t.id=?").get(req.params.id));
});
app.delete("/api/timetable/:id",(req,res)=>{
  const existing=db.prepare("SELECT * FROM timetable WHERE id=?").get(req.params.id);
  if(!existing)return res.status(404).json({success:false,error:{code:"NOT_FOUND",message:"Timetable entry not found"}});
  db.prepare("UPDATE timetable SET active=0,updated_at=datetime('now') WHERE id=?").run(req.params.id);
  ok(res,{deleted:true,id:Number(req.params.id)});
});
app.post("/api/timetable/generate",(req,res)=>{
  const start=validateRequired(req.body.start_date,"Start date");
  const end=validateRequired(req.body.end_date,"End date");
  const entries=db.prepare("SELECT * FROM timetable WHERE active=1").all();
  const insert=db.prepare("INSERT OR IGNORE INTO lectures(subject_id,title,lecture_date,start_time,end_time,classroom,status,timetable_id) VALUES(?,?,?,?,?,?, 'SCHEDULED',?)");
  let generated=0;
  const txn=db.transaction(()=>{
    for(let cursor=new Date(`${start}T12:00:00`);cursor<=new Date(`${end}T12:00:00`);cursor.setDate(cursor.getDate()+1)){
      const day=cursor.getDay();
      const date=cursor.toISOString().slice(0,10);
      for(const entry of entries.filter(e=>e.day_of_week===day)){
        const result=insert.run(entry.subject_id,null,date,entry.start_time,entry.end_time,entry.classroom,entry.id);
        generated+=result.changes;
      }
    }
  });
  txn();
  ok(res,{generated});
});

// Settings and exports
app.get("/api/settings",(_req,res)=>ok(res,db.prepare("SELECT * FROM settings WHERE id=1").get()));
app.put("/api/settings",(req,res)=>{
  const existing=db.prepare("SELECT * FROM settings WHERE id=1").get();
  const target=Number(req.body.attendance_target??existing.attendance_target);
  if(!Number.isFinite(target)||target<1||target>100)throw Object.assign(new Error("Attendance target must be between 1 and 100"),{status:400});
  db.prepare("UPDATE settings SET attendance_target=?,theme=?,timezone=?,google_sync=?,updated_at=datetime('now') WHERE id=1")
    .run(target,req.body.theme||existing.theme,req.body.timezone||existing.timezone,req.body.google_sync??existing.google_sync);
  ok(res,db.prepare("SELECT * FROM settings WHERE id=1").get());
});
app.get("/api/analytics/export/csv",(_req,res)=>{
  const rows=db.prepare(`SELECT s.name subject_name,s.code subject_code,a.lecture_date,a.start_time,a.end_time,a.status,a.reason,a.note FROM attendance_records a JOIN subjects s ON s.id=a.subject_id ORDER BY a.lecture_date DESC`).all();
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
  const rows=db.prepare(`SELECT s.name subject_name,s.code,a.lecture_date,a.status,a.reason FROM attendance_records a JOIN subjects s ON s.id=a.subject_id ORDER BY a.lecture_date DESC`).all();
  if(!rows.length)doc.fontSize(12).text("No attendance records found.");
  rows.forEach(r=>doc.fontSize(10).text(`${r.lecture_date}  ${r.subject_name} (${r.code})  ${r.status}${r.reason?` - ${r.reason}`:""}`));
  doc.end();
});

// Optional Google integration scaffold: internal calendar remains independent.
app.post("/api/calendar/google/disconnect",(req,res)=>{
  db.prepare("DELETE FROM calendar_integrations WHERE provider='google'").run();
  db.prepare("UPDATE settings SET google_sync=0,updated_at=datetime('now') WHERE id=1").run();
  ok(res,{connected:false});
});

app.use((req,res)=>res.status(404).json({success:false,error:{code:"NOT_FOUND",message:`Route ${req.method} ${req.originalUrl} not found`}}));
app.use((error,_req,res,_next)=>{
  const status=error.status&&Number.isInteger(error.status)?error.status:500;
  if(status>=500)console.error(error);
  res.status(status).json({success:false,error:{code:status>=500?"INTERNAL_ERROR":"VALIDATION_ERROR",message:status>=500?"An unexpected server error occurred":error.message}});
});

