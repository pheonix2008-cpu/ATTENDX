import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, BookOpen, ClipboardCheck, CalendarDays, Clock3, ChartNoAxesCombined,
  Settings as SettingsIcon, Menu, X, Plus, Search, Sun, Moon, Trash2,
  RotateCcw, CheckCircle2, AlertTriangle, Download, ChevronRight, ArrowRight, LogOut,
  UserRound, ShieldCheck, KeyRound
} from "lucide-react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import { BarChart, Bar, Cell, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { api } from "./api";
import { AuthProvider, useAuth } from "./auth";
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from "./AuthPages";

const nav = [
  ["/", "Dashboard", LayoutDashboard],
  ["/subjects", "Subjects", BookOpen],
  ["/attendance", "Attendance", ClipboardCheck],
  ["/calendar", "Calendar", CalendarDays],
  ["/timetable", "Timetable", Clock3],
  ["/analytics", "Analytics", ChartNoAxesCombined],
  ["/settings", "Settings", SettingsIcon],
  ["/profile", "Profile", UserRound]
];
const colors = ["#6d5dfc", "#22c55e", "#f59e0b", "#ef4444", "#0ea5e9"];
const attendanceBand = percentage => percentage < 50 ? "low" : percentage <= 75 ? "medium" : "high";
const attendanceColor = percentage => ({ low: "#ef4444", medium: "#eab308", high: "#22c55e" })[attendanceBand(percentage)];

function App() {
  return <AuthProvider><AuthRoutes /></AuthProvider>;
}

function AuthRoutes() {
  const { user, loading } = useAuth();
  if (loading) return <div className="loading auth-loading"><span/><span/><span/></div>;
  return <Routes>
    <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
    <Route path="/register" element={user ? <Navigate to="/" replace /> : <RegisterPage />} />
    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
    <Route path="/reset-password" element={<ResetPasswordPage />} />
    <Route path="/*" element={user ? <AppLayout /> : <Navigate to="/login" replace />} />
  </Routes>;
}

function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const accountNav = user.role === "admin"
    ? [...nav, ["/admin/users", "User management", ShieldCheck]]
    : nav;
  const [theme, setTheme] = useState(localStorage.getItem("theme") || "dark");
  const [sidebar, setSidebar] = useState(false);
  const [toast, setToast] = useState("");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);
  const notify = message => { setToast(message); setTimeout(() => setToast(""), 3000); };
  useEffect(() => {
    if (location.state?.notice) {
      notify(location.state.notice);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, []);
  return (
    <div className="app-shell">
      <video className="ambient-video" src="https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261218_054815_a00891fb-e58e-427e-a1bd-97790a8a22f9.mp4" autoPlay muted loop playsInline />
      <div className="ambient-left" />
      <div className="ambient-bottom" />
      <div className="ambient-grid" aria-hidden="true"><i/><i/><i/></div>
      <svg className="ambient-glow" viewBox="0 0 700 220" aria-hidden="true">
        <defs><filter id="liquid-glow"><feGaussianBlur stdDeviation="25"/></filter></defs>
        <ellipse cx="350" cy="110" rx="260" ry="70" fill="#20d6a7" opacity=".42" filter="url(#liquid-glow)"/>
      </svg>
      <aside className={sidebar ? "sidebar open" : "sidebar"}>
        <div className="brand"><img className="brand-logo" src="/attendx-logo.png" alt="AttendX logo" /></div>
        <button className="icon-button close-sidebar" onClick={() => setSidebar(false)}><X /></button>
        <nav>{accountNav.map(([to,label,Icon]) => <NavLink key={to} to={to} end={to === "/"} onClick={() => setSidebar(false)}><Icon /><span>{label}</span></NavLink>)}</nav>
        <div className="sidebar-account">
          <div className="account-avatar">{user.full_name.slice(0, 1).toUpperCase()}</div>
          <div className="account-copy"><strong>{user.full_name}</strong><span>{user.email}</span></div>
          <LogoutButton notify={notify} />
        </div>
        <div className="sidebar-credit"><span>Built by Kaustubh Rathi</span><small>B.Tech CSE (B) · GHRCEM Nagpur</small></div>
      </aside>
      {sidebar && <button className="backdrop" aria-label="Close menu" onClick={() => setSidebar(false)} />}
      <main>
        <header className="topbar">
          <button className="icon-button menu-button" onClick={() => setSidebar(true)}><Menu /></button>
          <div className="breadcrumb">AttendX <ChevronRight /> <b>{accountNav.find(([p]) => p === location.pathname)?.[1] || "Dashboard"}</b></div>
          <button className="icon-button" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Toggle theme">
            {theme === "light" ? <Moon /> : <Sun />}
          </button>
        </header>
        <div className="content">
          <Routes>
            <Route path="/" element={<Dashboard notify={notify} />} />
            <Route path="/subjects" element={<Subjects notify={notify} />} />
            <Route path="/attendance" element={<Attendance notify={notify} />} />
            <Route path="/calendar" element={<CalendarPage notify={notify} />} />
            <Route path="/timetable" element={<Timetable notify={notify} />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings notify={notify} />} />
            <Route path="/profile" element={<ProfilePage notify={notify} />} />
            {user.role==="admin" && <Route path="/admin/users" element={<UserManagementPage notify={notify} />} />}
          </Routes>
        </div>
        <footer>AttendX · Built by Kaustubh Rathi · B.Tech CSE (B) · GHRCEM Nagpur</footer>
      </main>
      {toast && <div className="toast"><CheckCircle2 />{toast}</div>}
    </div>
  );
}

function LogoutButton({ notify }) {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const logout = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post("/auth/logout");
      setUser(null);
      navigate("/login", { replace: true });
    } catch (error) {
      notify(error.message);
    } finally {
      setBusy(false);
    }
  };
  return <button className="icon-button logout-button" type="button" onClick={logout} disabled={busy} aria-label="Sign out" title="Sign out"><LogOut /></button>;
}

function useLoad(loader) {
  const [data,setData]=useState(null); const [loading,setLoading]=useState(true); const [error,setError]=useState("");
  const reload=async()=>{setLoading(true);setError("");try{setData(await loader())}catch(e){setError(e.message)}finally{setLoading(false)}};
  useEffect(()=>{reload()},[]);
  return {data,loading,error,reload,setData};
}
function Loading(){return <div className="loading"><span/><span/><span/></div>}
function ErrorState({error,reload}){return <div className="empty-state"><AlertTriangle/><h3>Could not load data</h3><p>{error}</p><button className="button" onClick={reload}>Try again</button></div>}
function Empty({title="No records yet",text="Add your first record to get started."}){return <div className="empty-state"><BookOpen/><h3>{title}</h3><p>{text}</p></div>}

function Dashboard({notify}) {
  const load=useLoad(()=>api.get("/dashboard"));
  if(load.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const d=load.data;
  const cards=[
    ["Overall attendance",`${d.percentage.toFixed(2)}%`,`attendance-${attendanceBand(d.percentage)}`],
    ["Lectures conducted",d.conducted,""],
    ["Lectures attended",d.attended,"healthy"],
    ["Lectures missed",d.missed,"danger"],
    ["Active subjects",d.activeSubjects,""],
    ["Below target",d.below80,"danger"]
  ];
  const chart=(d.subjects||[]).map(s=>({name:s.subject.code,attendance:Number(s.percentage.toFixed(2))}));
  const scheduledLectures=[...(d.todaysLectures||[]),...(d.upcomingLectures||[])];
  return <>
    <section className="attendx-hero">
      <div className="liquid-card" aria-label="AttendX 2027 overview">
        <span className="liquid-tag">2027 | SEMESTER 2</span>
        <strong>Every lecture matters.</strong>
        <p>Every percentage counts.</p>
      </div>
      <div className="hero-copy">
        <div className="hero-eyebrow">YOUR ACADEMIC COMPANION</div>
        <h1>TAKE CONTROL OF YOUR ATTENDANCE<span>.</span></h1>
        <p>Track every lecture, monitor every subject, and maintain above 80% attendance throughout your semester.</p>
        <a className="hero-cta" href="/">VIEW MY DASHBOARD <ArrowRight /></a>
      </div>
    </section>
    <PageHeader eyebrow="Today" title="Attendance overview" subtitle="Your subject-wise academic progress"/>
    <div className="stats-grid">{cards.map(([label,value,tone])=><div className="stat-card" key={label}><span>{label}</span><strong className={tone}>{value}</strong></div>)}</div>
    {d.below80>0&&<div className="warning-banner"><AlertTriangle/><div><strong>Attendance needs attention</strong><p>{d.below80} subject{d.below80>1?"s":""} are below the 80% target.</p></div></div>}
    <div className="dashboard-grid">
      <section className="panel"><div className="panel-head"><div><span>Subject performance</span><h3>Attendance by subject</h3></div></div>
        <div className="chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={chart}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name"/><YAxis domain={[0,100]} /><Tooltip/><Bar dataKey="attendance" radius={[6,6,0,0]}>{chart.map(item=><Cell key={item.name} fill={attendanceColor(item.attendance)}/>)}</Bar></BarChart></ResponsiveContainer></div>
      </section>
      <section className="panel"><div className="panel-head"><div><span>Next 7 days</span><h3>Mark subject attendance</h3></div></div>
        {scheduledLectures.length?<div className="lecture-list">{scheduledLectures.map(l=><DashboardLectureRow key={l.id} lecture={l} reload={load.reload} notify={notify}/>)}</div>:<Empty title="No scheduled lectures this week"/>}
      </section>
      <section className="panel wide"><div className="panel-head"><div><span>Recent</span><h3>Attendance activity</h3></div></div>
        {d.recentActivity.length?<div className="table-wrap"><table><thead><tr><th>Subject</th><th>Date</th><th>Status</th><th>Note</th></tr></thead><tbody>{d.recentActivity.map(r=><tr key={r.id}><td><strong>{r.subject_name}</strong></td><td>{r.lecture_date}</td><td><span className={`status ${r.status.toLowerCase()}`}>{r.status}</span></td><td>{r.reason||r.note||"—"}</td></tr>)}</tbody></table></div>:<Empty/>}
      </section>
    </div>
  </>;
}

function DashboardLectureRow({lecture,reload,notify}) {
  const [busy,setBusy]=useState(false);
  const mark=async status=>{
    if(busy)return;
    setBusy(true);
    try{
      if(lecture.attendance_record_id){
        await api.put(`/attendance/${lecture.attendance_record_id}`,{status});
      }else{
        await api.post("/attendance",{
          subject_id:lecture.subject_id,
          lecture_id:lecture.id,
          lecture_date:lecture.lecture_date,
          start_time:lecture.start_time,
          end_time:lecture.end_time,
          status
        });
      }
      notify(status==="PRESENT"?"Marked attended":"Marked not attended");
      await reload();
    }catch(error){notify(error.message)}
    finally{setBusy(false)}
  };
  const date=new Date(`${lecture.lecture_date}T00:00:00`).toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"});
  const status=lecture.attendance_status;
  return <div className="lecture-row dashboard-lecture">
    <div className="time">{date}<small>{lecture.start_time}</small></div>
    <div><strong>{lecture.subject_name}</strong><span>{lecture.classroom||"No classroom"}{status?` · ${status==="PRESENT"?"Attended":"Not attended"}`:""}</span></div>
    <div className="attendance-quick-actions">
      <button className={status==="PRESENT"?"selected present":"present"} type="button" disabled={busy} onClick={()=>mark("PRESENT")}>Attended</button>
      <button className={status==="ABSENT"?"selected absent":"absent"} type="button" disabled={busy} onClick={()=>mark("ABSENT")}>Not attended</button>
    </div>
  </div>;
}

function PageHeader({eyebrow,title,subtitle,action}){return <div className="page-header"><div>{eyebrow&&<span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div>{action}</div>}

function Subjects({notify}) {
  const load=useLoad(()=>api.get("/subjects?includeArchived=true"));
  const [modal,setModal]=useState(null); const [search,setSearch]=useState("");
  if(load.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const visible=load.data.filter(s=>`${s.name} ${s.code}`.toLowerCase().includes(search.toLowerCase()));
  const save=async(form)=>{
    try{modal?.id?await api.put(`/subjects/${modal.id}`,form):await api.post("/subjects",form);notify(modal?.id?"Subject updated":"Subject added");setModal(null);load.reload()}catch(e){notify(e.message)}
  };
  const archive=async s=>{if(!window.confirm(`Remove ${s.name} from your active subjects? Historical attendance records will be preserved.`))return;await api.delete(`/subjects/${s.id}`);notify("Subject removed");load.reload()};
  const restore=async s=>{await api.post(`/subjects/${s.id}/restore`);notify("Subject restored");load.reload()};
  return <>
    <PageHeader eyebrow="Manage" title="Subjects" subtitle="Configure subjects and attendance targets" action={<button className="button" onClick={()=>setModal({})}><Plus/>Add subject</button>}/>
    <div className="toolbar"><label className="search"><Search/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search subjects"/></label></div>
    {visible.length?<div className="subject-grid">{visible.map(s=><article className={s.archived?"subject-card archived":"subject-card"} key={s.id}><div className="subject-top"><div className="subject-code">{s.code}</div>{s.archived&&<span className="badge cancelled">Removed</span>}</div><h3>{s.name}</h3><p>{s.teacher_name||"No teacher assigned"} · {s.semester||"Semester"}</p><div className="subject-meta"><span><b>{s.weekly_lectures}</b> lectures/week</span><span><b>{s.attendance_target}%</b> target</span></div><div className="card-actions">{s.archived?<button onClick={()=>restore(s)}><RotateCcw/>Restore</button>:<><button onClick={()=>setModal(s)}>Edit</button><button className="danger-text" onClick={()=>archive(s)}><Trash2/>Remove</button></>}</div></article>)}</div>:<Empty title="No subjects found"/>}
    {modal&&<SubjectModal subject={modal.id?modal:null} onClose={()=>setModal(null)} onSave={save}/>}
  </>;
}

function SubjectModal({subject,onClose,onSave}) {
  const [form,setForm]=useState(subject||{name:"",code:"",teacher_name:"",teacher_designation:"",weekly_lectures:3,duration_minutes:60,attendance_target:80,semester:"",notes:""});
  const update=(k,v)=>setForm(f=>({...f,[k]:v}));
  const submit=e=>{e.preventDefault();onSave(form)};
  return <div className="modal-wrap"><form className="modal" onSubmit={submit}><div className="modal-head"><div><span>{subject?"Edit subject":"New subject"}</span><h2>{subject?"Update details":"Add a subject"}</h2></div><button type="button" className="icon-button" onClick={onClose}><X/></button></div><div className="form-grid">
    <label>Subject name<input required value={form.name} onChange={e=>update("name",e.target.value)} /></label>
    <label>Subject code<input required value={form.code} onChange={e=>update("code",e.target.value)} /></label>
    <label>Teacher name<input value={form.teacher_name||""} onChange={e=>update("teacher_name",e.target.value)} /></label>
    <label>Designation<input value={form.teacher_designation||""} onChange={e=>update("teacher_designation",e.target.value)} /></label>
    <label>Weekly lectures<input type="number" min="1" value={form.weekly_lectures} onChange={e=>update("weekly_lectures",e.target.value)} /></label>
    <label>Duration (minutes)<input type="number" min="1" value={form.duration_minutes} onChange={e=>update("duration_minutes",e.target.value)} /></label>
    <label>Attendance target (%)<input type="number" min="1" max="100" value={form.attendance_target} onChange={e=>update("attendance_target",e.target.value)} /></label>
    <label>Semester<input value={form.semester||""} onChange={e=>update("semester",e.target.value)} /></label>
    <label className="span-2">Notes<textarea value={form.notes||""} onChange={e=>update("notes",e.target.value)} /></label>
  </div><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button" type="submit">Save subject</button></div></form></div>
}

function Attendance({notify}) {
  const subjectsLoad=useLoad(()=>api.get("/subjects"));
  const attendanceLoad=useLoad(()=>api.get("/attendance"));
  const [modal,setModal]=useState(false); const [filters,setFilters]=useState({subjectId:"",status:"",date:""});
  const reload=()=>attendanceLoad.reload();
  useEffect(()=>{
    const params=new URLSearchParams();
    if(filters.subjectId) params.set("subjectId",filters.subjectId);
    if(filters.status) params.set("status",filters.status);
    if(filters.date) params.set("date",filters.date);
    api.get("/attendance"+(params.size?`?${params.toString()}`:""))
      .then(attendanceLoad.setData)
      .catch(e=>attendanceLoad.setError(e.message));
  },[filters]);
  if(subjectsLoad.loading||attendanceLoad.loading)return <Loading/>; if(subjectsLoad.error)return <ErrorState {...subjectsLoad}/>;
  const save=async form=>{try{await api.post("/attendance",form);notify("Attendance recorded");setModal(false);reload()}catch(e){notify(e.message)}};
  const remove=async id=>{if(!window.confirm("Delete this attendance record?"))return;await api.delete(`/attendance/${id}`);notify("Record deleted");reload()};
  return <>
    <PageHeader eyebrow="Records" title="Attendance" subtitle="Track every lecture accurately" action={<button className="button" onClick={()=>setModal(true)}><Plus/>Mark attendance</button>}/>
    <div className="toolbar">
      <select value={filters.subjectId} onChange={e=>setFilters({...filters,subjectId:e.target.value})}><option value="">All subjects</option>{subjectsLoad.data.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <select value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value})}><option value="">All statuses</option>{["PRESENT","ABSENT","CANCELLED","HOLIDAY"].map(s=><option key={s}>{s}</option>)}</select>
      <input type="date" value={filters.date} onChange={e=>setFilters({...filters,date:e.target.value})}/>
    </div>
    {attendanceLoad.data?.length?<div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Subject</th><th>Date</th><th>Time</th><th>Status</th><th>Reason / note</th><th/></tr></thead><tbody>{attendanceLoad.data.map(r=><tr key={r.id}><td><strong>{r.subject_name}</strong><span className="cell-sub">{r.subject_code}</span></td><td>{r.lecture_date}</td><td>{r.start_time||"—"}{r.end_time&&` – ${r.end_time}`}</td><td><span className={`status ${r.status.toLowerCase()}`}>{r.status}</span></td><td>{r.reason||r.note||"—"}</td><td><button className="icon-button danger-text" onClick={()=>remove(r.id)} aria-label="Delete record"><Trash2/></button></td></tr>)}</tbody></table></div></div>:<Empty title="No attendance records"/>}
    {modal&&<AttendanceModal subjects={subjectsLoad.data} onClose={()=>setModal(false)} onSave={save}/>}
  </>;
}

function AttendanceModal({subjects,onClose,onSave}) {
  const [form,setForm]=useState({subject_id:subjects[0]?.id||"",lecture_date:new Date().toISOString().slice(0,10),start_time:"09:00",end_time:"10:00",status:"PRESENT",reason:"",note:""});
  const update=(k,v)=>setForm(f=>({...f,[k]:v}));
  return <div className="modal-wrap"><form className="modal" onSubmit={e=>{e.preventEvent?.();e.preventDefault();onSave({...form,subject_id:Number(form.subject_id)})}}><div className="modal-head"><div><span>Record</span><h2>Mark attendance</h2></div><button type="button" className="icon-button" onClick={onClose}><X/></button></div>
    <div className="form-grid"><label>Subject<select required value={form.subject_id} onChange={e=>update("subject_id",e.target.value)}>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Date<input required type="date" value={form.lecture_date} onChange={e=>update("lecture_date",e.target.value)}/></label><label>Start time<input type="time" value={form.start_time} onChange={e=>update("start_time",e.target.value)}/></label><label>End time<input type="time" value={form.end_time} onChange={e=>update("end_time",e.target.value)}/></label><label>Status<select value={form.status} onChange={e=>update("status",e.target.value)}>{["PRESENT","ABSENT","CANCELLED","HOLIDAY"].map(s=><option key={s}>{s}</option>)}</select></label><label>{form.status==="ABSENT"?"Reason":"Note"}<input value={form.status==="ABSENT"?form.reason:form.note} onChange={e=>update(form.status==="ABSENT"?"reason":"note",e.target.value)} placeholder={form.status==="ABSENT"?"Medical, travel, personal work…":"Optional note"}/></label></div>
    <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button" type="submit">Save record</button></div></form></div>
}

function CalendarPage({notify}) {
  const load=useLoad(()=>api.get("/calendar"));
  const subjects=useLoad(()=>api.get("/subjects"));
  const [modal,setModal]=useState(null);
  if(load.loading||subjects.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const events=load.data.map(l=>({
    id:String(l.id), title:l.subject_name,
    start:`${l.lecture_date}T${l.start_time}`, end:`${l.lecture_date}T${l.end_time}`,
    backgroundColor:l.status==="ABSENT"?"#ef4444":l.status==="PRESENT"?"#22c55e":"#6d5dfc",
    borderColor:"transparent"
  }));
  const save=async form=>{
    try{modal?.id?await api.put(`/calendar/${modal.id}`,form):await api.post("/calendar",form);notify(modal?.id?"Lecture updated":"Lecture added");setModal(null);load.reload()}catch(e){notify(e.message)}
  };
  const remove=async id=>{if(window.confirm("Delete this lecture?")){await api.delete(`/calendar/${id}`);notify("Lecture deleted");load.reload()}};
  return <>
    <PageHeader eyebrow="Plan" title="Academic calendar" subtitle="Lectures, timetable changes and attendance" action={<button className="button" onClick={()=>setModal({})}><Plus/>Add lecture</button>}/>
    <section className="panel calendar-panel"><FullCalendar plugins={[dayGridPlugin,timeGridPlugin,listPlugin]} initialView="dayGridMonth" headerToolbar={{left:"prev,next today",center:"title",right:"dayGridMonth,timeGridWeek,timeGridDay,listWeek"}} events={events} height="auto" eventClick={info=>{const lecture=load.data.find(l=>String(l.id)==info.event.id);setModal(lecture)}} /></section>
    {modal&&<LectureModal lecture={modal.id?modal:null} subjects={subjects.data} onClose={()=>setModal(null)} onSave={save} onDelete={modal.id?()=>remove(modal.id):null}/>}
  </>;
}

function LectureModal({lecture,subjects,onClose,onSave,onDelete}) {
  const [form,setForm]=useState(lecture||{subject_id:subjects[0]?.id||"",title:"",lecture_date:new Date().toISOString().slice(0,10),start_time:"09:00",end_time:"10:00",classroom:"",status:"SCHEDULED"});
  const update=(k,v)=>setForm(f=>({...f,[k]:v}));
  return <div className="modal-wrap"><form className="modal" onSubmit={e=>{e.preventDefault();onSave({...form,subject_id:Number(form.subject_id)})}}><div className="modal-head"><div><span>Calendar event</span><h2>{lecture?"Edit lecture":"Add lecture"}</h2></div><button type="button" className="icon-button" onClick={onClose}><X/></button></div>
    <div className="form-grid"><label>Subject<select required value={form.subject_id} onChange={e=>update("subject_id",e.target.value)}>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Title<input value={form.title||""} onChange={e=>update("title",e.target.value)} placeholder="Optional"/></label><label>Date<input required type="date" value={form.lecture_date} onChange={e=>update("lecture_date",e.target.value)}/></label><label>Classroom<input value={form.classroom||""} onChange={e=>update("classroom",e.target.value)}/></label><label>Start time<input required type="time" value={form.start_time} onChange={e=>update("start_time",e.target.value)}/></label><label>End time<input required type="time" value={form.end_time} onChange={e=>update("end_time",e.target.value)}/></label></div>
    <div className="modal-actions">{onDelete&&<button type="button" className="button danger" onClick={onDelete}><Trash2/>Delete</button>}<span/><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button" type="submit">Save lecture</button></div></form></div>
}

function Timetable({notify}) {
  const load=useLoad(()=>api.get("/timetable")); const subjects=useLoad(()=>api.get("/subjects"));
  const [modal,setModal]=useState(false);
  const [range,setRange]=useState({start_date:"2027-01-13",end_date:"2027-05-31"});
  if(load.loading||subjects.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const save=async form=>{try{await api.post("/timetable",form);notify("Timetable entry added");setModal(false);load.reload()}catch(e){notify(e.message)}};
  const remove=async id=>{if(window.confirm("Remove this timetable entry?")){await api.delete(`/timetable/${id}`);notify("Entry removed");load.reload()}};
  const generate=async()=>{try{const r=await api.post("/timetable/generate",range);notify(`${r.generated} lecture instances generated`)}catch(e){notify(e.message)}};
  return <>
    <PageHeader eyebrow="Schedule" title="Weekly timetable" subtitle="Create recurring lecture slots" action={<button className="button" onClick={()=>setModal(true)}><Plus/>Add timetable slot</button>}/>
    <section className="panel"><div className="panel-head"><div><span>Generate calendar</span><h3>Lecture instances</h3></div><div className="inline-form"><input type="date" value={range.start_date} onChange={e=>setRange({...range,start_date:e.target.value})}/><input type="date" value={range.end_date} onChange={e=>setRange({...range,end_date:e.target.value})}/><button className="button" onClick={generate}>Generate</button></div></div></section>
    {load.data.length?<div className="timetable-grid">{load.data.map(t=><article className="timetable-card" key={t.id}><div className="day-pill">{days[t.day_of_week]}</div><h3>{t.subject_name}</h3><p>{t.start_time} – {t.end_time}</p><span>{t.classroom||"No classroom"} · {t.teacher_name||"No teacher"}</span><button className="icon-button danger-text" onClick={()=>remove(t.id)}><Trash2/></button></article>)}</div>:<Empty title="No timetable entries"/>}
    {modal&&<TimetableModal subjects={subjects.data} onClose={()=>setModal(false)} onSave={save}/>}
  </>;
}
function TimetableModal({subjects,onClose,onSave}) {
  const [form,setForm]=useState({subject_id:subjects[0]?.id||"",teacher_name:"",day_of_week:1,start_time:"09:00",end_time:"10:00",classroom:""});
  const update=(k,v)=>setForm(f=>({...f,[k]:v}));
  return <div className="modal-wrap"><form className="modal" onSubmit={e=>{e.preventDefault();onSave({...form,subject_id:Number(form.subject_id),day_of_week:Number(form.day_of_week)})}}><div className="modal-head"><div><span>Recurring slot</span><h2>Add timetable entry</h2></div><button type="button" className="icon-button" onClick={onClose}><X/></button></div><div className="form-grid"><label>Subject<select value={form.subject_id} onChange={e=>update("subject_id",e.target.value)}>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Teacher<input value={form.teacher_name} onChange={e=>update("teacher_name",e.target.value)}/></label><label>Day<select value={form.day_of_week} onChange={e=>update("day_of_week",e.target.value)}>{["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].map((d,i)=><option key={d} value={i}>{d}</option>)}</select></label><label>Classroom<input value={form.classroom} onChange={e=>update("classroom",e.target.value)}/></label><label>Start time<input type="time" value={form.start_time} onChange={e=>update("start_time",e.target.value)}/></label><label>End time<input type="time" value={form.end_time} onChange={e=>update("end_time",e.target.value)}/></label></div><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button" type="submit">Save slot</button></div></form></div>
}

function Analytics() {
  const load=useLoad(()=>api.get("/analytics/overview")); const monthly=useLoad(()=>api.get("/analytics/monthly"));
  if(load.loading||monthly.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const subjectChart=(load.data.subjects||[]).map(s=>({name:s.subject.code,percentage:Number(s.percentage.toFixed(2)),conducted:s.conducted}));
  return <>
    <PageHeader eyebrow="Insights" title="Analytics" subtitle="Trends, comparisons and reports" action={<div className="button-group"><a className="button secondary" href="/api/analytics/export/csv"><Download/>CSV</a><a className="button" href="/api/analytics/export/pdf"><Download/>PDF</a></div>}/>
    <div className="stats-grid"><div className="stat-card"><span>Overall percentage</span><strong className={`attendance-${attendanceBand(load.data.overallPercentage)}`}>{load.data.overallPercentage.toFixed(2)}%</strong></div><div className="stat-card"><span>Total conducted</span><strong>{load.data.totalConducted}</strong></div><div className="stat-card"><span>Total attended</span><strong>{load.data.totalAttended}</strong></div></div>
    <div className="dashboard-grid">
      <section className="panel"><div className="panel-head"><div><span>Comparison</span><h3>Subject-wise attendance</h3></div></div><div className="chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={subjectChart}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name"/><YAxis domain={[0,100]}/><Tooltip/><Bar dataKey="percentage" radius={[6,6,0,0]}>{subjectChart.map(item=><Cell key={item.name} fill={attendanceColor(item.percentage)}/>)}</Bar></BarChart></ResponsiveContainer></div></section>
      <section className="panel"><div className="panel-head"><div><span>Monthly trend</span><h3>Present vs absent</h3></div></div><div className="chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={monthly.data}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="month"/><YAxis/><Tooltip/><Line type="monotone" dataKey="present" stroke="#22c55e" strokeWidth={3}/><Line type="monotone" dataKey="absent" stroke="#ef4444" strokeWidth={3}/></LineChart></ResponsiveContainer></div></section>
      <section className="panel wide"><div className="panel-head"><div><span>Reasons</span><h3>Absence history</h3></div></div>{load.data.absenceReasons.length?<div className="reason-grid">{load.data.absenceReasons.map((r,i)=><div className="reason-row" key={r.reason}><span className="reason-dot" style={{background:colors[i%colors.length]}}/><strong>{r.reason}</strong><span>{r.count} lecture{r.count>1?"s":""}</span></div>)}</div>:<Empty title="No absence reasons recorded"/>}</section>
    </div>
  </>;
}

function ProfilePage({notify}) {
  const { setUser } = useAuth();
  const load=useLoad(()=>api.get("/users/me"));
  const [profile,setProfile]=useState(null);
  const [passwords,setPasswords]=useState({current_password:"",new_password:"",confirm_password:""});
  useEffect(()=>{if(load.data)setProfile(load.data)},[load.data]);
  if(load.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  if(!profile)return <Loading/>;

  const saveProfile=async event=>{
    event.preventDefault();
    try{
      const updated=await api.put("/users/me",profile);
      setUser(updated);
      notify("Profile updated");
      load.reload();
    }catch(error){notify(error.message)}
  };
  const changePassword=async event=>{
    event.preventDefault();
    if(passwords.new_password!==passwords.confirm_password){notify("Passwords do not match");return;}
    try{
      await api.put("/auth/change-password",passwords);
      setPasswords({current_password:"",new_password:"",confirm_password:""});
      notify("Password changed");
    }catch(error){notify(error.message)}
  };
  const deleteAccount=async()=>{
    const password=window.prompt("Enter your current password to permanently delete your account:");
    if(!password)return;
    if(!window.confirm("Delete your AttendX account and all personal records? This cannot be undone."))return;
    try{
      await api.delete("/users/me",{data:{current_password:password}});
      setUser(null);
      window.location.assign("/login");
    }catch(error){notify(error.message)}
  };

  return <>
    <PageHeader eyebrow="Account" title="Profile" subtitle="Manage your personal AttendX account"/>
    <div className="profile-grid">
      <form className="panel profile-panel" onSubmit={saveProfile}>
        <div className="panel-head"><div><span>Personal information</span><h3>Account details</h3></div></div>
        <div className="settings-body">
          <label>Full name<input value={profile?.full_name||""} maxLength={100} onChange={e=>setProfile({...profile,full_name:e.target.value})}/></label>
          <label>Email address<input type="email" value={profile?.email||""} maxLength={254} onChange={e=>setProfile({...profile,email:e.target.value})}/></label>
          {profile&&profile.email!==load.data.email&&<label>Current password (required for email change)<input type="password" value={profile.current_password||""} onChange={e=>setProfile({...profile,current_password:e.target.value})}/></label>}
          <div className="profile-meta"><span>Account created</span><strong>{new Date(profile?.created_at).toLocaleString()}</strong></div>
          <div className="profile-meta"><span>Last login</span><strong>{profile?.last_login_at?new Date(profile.last_login_at).toLocaleString(): "Not available"}</strong></div>
        </div>
        <div className="settings-actions"><button className="button" type="submit">Save profile</button></div>
      </form>
      <form className="panel profile-panel" onSubmit={changePassword}>
        <div className="panel-head"><div><span>Security</span><h3>Change password</h3></div></div>
        <div className="settings-body">
          <label>Current password<input type="password" value={passwords.current_password} onChange={e=>setPasswords({...passwords,current_password:e.target.value})} required/></label>
          <label>New password<input type="password" value={passwords.new_password} onChange={e=>setPasswords({...passwords,new_password:e.target.value})} required/></label>
          <label>Confirm password<input type="password" value={passwords.confirm_password} onChange={e=>setPasswords({...passwords,confirm_password:e.target.value})} required/></label>
          <p className="password-hint">Use at least 12 characters with uppercase, lowercase, and a number.</p>
        </div>
        <div className="settings-actions"><button className="button" type="submit"><KeyRound/>Update password</button></div>
      </form>
      <section className="panel profile-danger">
        <div className="panel-head"><div><span>Danger zone</span><h3>Delete account</h3></div></div>
        <div className="settings-body"><p>This permanently removes your account, sessions, subjects, attendance records, timetable, and settings.</p></div>
        <div className="settings-actions"><button className="button danger" type="button" onClick={deleteAccount}><Trash2/>Delete account</button></div>
      </section>
    </div>
  </>;
}

function UserManagementPage({notify}) {
  const [search,setSearch]=useState("");
  const [status,setStatus]=useState("");
  const load=useLoad(()=>api.get("/admin/users"));
  const changeStatus=async user=>{
    const accountStatus=user.account_status==="active"?"disabled":"active";
    try{await api.put(`/admin/users/${user.id}/status`,{account_status:accountStatus});notify(`Account ${accountStatus}`);load.reload()}catch(error){notify(error.message)}
  };
  const revoke=async user=>{
    if(!window.confirm(`Revoke every session for ${user.full_name}?`))return;
    try{await api.delete(`/admin/users/${user.id}/sessions`);notify("Sessions revoked")}catch(error){notify(error.message)}
  };
  const removeUser=async user=>{
    if(!window.confirm(`Permanently delete ${user.full_name} and all their data?`))return;
    try{await api.delete(`/admin/users/${user.id}`);notify("Account deleted");load.reload()}catch(error){notify(error.message)}
  };
  if(load.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const stats=load.data.stats;
  const visibleUsers=load.data.users.filter(user=>{
    const matchesSearch=!search||`${user.full_name} ${user.email}`.toLowerCase().includes(search.toLowerCase());
    const matchesStatus=!status||user.account_status===status;
    return matchesSearch&&matchesStatus;
  });
  return <>
    <PageHeader eyebrow="Administration" title="User management" subtitle="Manage registered AttendX accounts"/>
    <div className="stats-grid admin-stats">
      {[["Total users",stats.total],["Active",stats.active],["Inactive",stats.inactive],["Registered in 7 days",stats.recently_registered],["Recently active",stats.recently_active]].map(([label,value])=><div className="stat-card" key={label}><span>{label}</span><strong>{value||0}</strong></div>)}
    </div>
    <div className="toolbar">
      <label className="search"><Search/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search name or email"/></label>
      <select className="admin-filter" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="disabled">Inactive</option></select>
    </div>
    <section className="panel">
      <div className="table-wrap"><table><thead><tr><th>User</th><th>Email</th><th>Registered</th><th>Last login</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{visibleUsers.map(user=><tr key={user.id}><td><strong>{user.full_name}</strong><small>#{user.id} · {user.role}</small></td><td>{user.email}</td><td>{new Date(user.created_at).toLocaleDateString()}</td><td>{user.last_login_at?new Date(user.last_login_at).toLocaleString(): "Never"}</td><td><span className={`badge ${user.account_status==="active"?"present":"cancelled"}`}>{user.account_status}</span></td><td><div className="admin-actions"><button className="button secondary" onClick={()=>changeStatus(user)}>{user.account_status==="active"?"Deactivate":"Activate"}</button><button className="button secondary" onClick={()=>revoke(user)}>Revoke</button><button className="button danger" onClick={()=>removeUser(user)}><Trash2/></button></div></td></tr>)}</tbody></table></div>
    </section>
  </>;
}

function Settings({notify}) {
  const load=useLoad(()=>api.get("/settings"));
  const [form,setForm]=useState(null);
  useEffect(()=>{if(load.data)setForm(load.data)},[load.data]);
  if(load.loading)return <Loading/>; if(load.error)return <ErrorState {...load}/>;
  const save=async e=>{e.preventDefault();try{await api.put("/settings",form);notify("Settings saved");load.reload()}catch(e){notify(e.message)}};
  return <><PageHeader eyebrow="Preferences" title="Settings" subtitle="Personalize AttendX"/><form className="settings-grid" onSubmit={save}><section className="panel"><div className="panel-head"><div><span>Attendance</span><h3>Target and calendar</h3></div></div><div className="settings-body"><label>Default target (%)<input type="number" min="1" max="100" value={form?.attendance_target||80} onChange={e=>setForm({...form,attendance_target:Number(e.target.value)})}/></label><label>Timezone<input value="Asia/Kolkata" readOnly/></label><label>Theme<select value={form?.theme||"dark"} onChange={e=>setForm({...form,theme:e.target.value})}><option value="dark">Dark</option><option value="light">Light</option></select></label></div></section><section className="panel"><div className="panel-head"><div><span>Google Calendar</span><h3>External synchronization</h3></div></div><div className="settings-body"><div className="integration-state"><span className={form?.google_sync?"online":"offline"}/><strong>{form?.google_sync?"Connected":"Not configured"}</strong></div><p>Internal calendar remains fully available. OAuth credentials must be provided through backend environment variables.</p></div></section><section className="panel wide"><div className="panel-head"><div><span>About</span><h3>AttendX</h3></div></div><div className="about-card"><img className="about-logo" src="/attendx-logo.png" alt="AttendX"/><div><strong>Built by Kaustubh Rathi</strong><p>B.Tech CSE (B) · G.H. Raisoni College of Engineering & Management, Nagpur</p><small>Official tracking start date: 13 January 2027</small></div></div></section><div className="settings-actions"><button className="button" type="submit">Save settings</button></div></form></>;
}

export default App;

