import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import { api } from "./api";
import { useAuth } from "./auth";

function AuthFrame({ label, title, description, children, footer }) {
  return (
    <main className="auth-page">
      <div className="auth-halo" />
      <section className="auth-card">
        <Link className="auth-brand" to="/" aria-label="AttendX home">
          <img src="/attendx-logo.png" alt="AttendX" />
          <span>EVERY LECTURE COUNTS.</span>
        </Link>
        <div className="auth-heading">
          <span>{label}</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        {children}
        <div className="auth-footer">{footer}</div>
      </section>
      <p className="auth-credit">Built by Kaustubh Rathi <i /> B.Tech CSE (B) | GHRCEM Nagpur</p>
    </main>
  );
}

function Field({ icon: Icon, label, type = "text", value, onChange, autoComplete, right, ...props }) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      <span className="auth-input-wrap">
        <Icon aria-hidden="true" />
        <input type={type} value={value} onChange={onChange} autoComplete={autoComplete} {...props} />
        {right}
      </span>
    </label>
  );
}

function PasswordField({ label, value, onChange, autoComplete, name }) {
  const [shown, setShown] = useState(false);
  return <Field
    icon={LockKeyhole}
    label={label}
    type={shown ? "text" : "password"}
    value={value}
    onChange={onChange}
    autoComplete={autoComplete}
    name={name}
    required
    right={<button className="reveal-password" type="button" onClick={() => setShown(current => !current)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? <EyeOff /> : <Eye />}</button>}
  />;
}

function AuthMessage({ error, success }) {
  if (!error && !success) return null;
  return <div className={`auth-message ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>{error || success}</div>;
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(location.state?.notice || "");
  const [busy, setBusy] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Enter a valid email address.");
    setBusy(true);
    try {
      const result = await api.post("/auth/login", { email: email.trim(), password });
      setUser(result.user);
      navigate("/", { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return <AuthFrame label="Welcome back" title="Sign in to AttendX" description="Your subjects, attendance, and academic progress are waiting.">
    <form className="auth-form" onSubmit={submit}>
      <AuthMessage error={error} success={notice} />
      <Field icon={Mail} label="Email address" type="email" name="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required maxLength={254} />
      <PasswordField label="Password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" name="password" />
      <div className="auth-form-meta"><Link to="/forgot-password">Forgot password?</Link></div>
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? <><span className="auth-spinner" />Signing in…</> : <>Sign in <ArrowRight /></>}</button>
    </form>
    <div className="auth-footer">New to AttendX? <Link to="/register">Create an account</Link></div>
  </AuthFrame>;
}

export function RegisterPage() {
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [form, setForm] = useState({ full_name: "", email: "", password: "", confirm_password: "" });
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const update = (key, value) => setForm(current => ({ ...current, [key]: value }));

  const submit = async event => {
    event.preventDefault();
    setError("");
    if (form.full_name.trim().length < 2) return setError("Enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return setError("Enter a valid email address.");
    if (form.password.length < 12 || !/[a-z]/.test(form.password) || !/[A-Z]/.test(form.password) || !/[0-9]/.test(form.password)) {
      return setError("Use at least 12 characters with uppercase, lowercase, and a number.");
    }
    if (form.password !== form.confirm_password) return setError("Passwords do not match.");
    setBusy(true);
    try {
      const result = await api.post("/auth/register", form);
      setUser(result.user);
      navigate("/", { replace: true, state: { notice: "Your AttendX account was created successfully." } });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const passwordInput = key => <label className="auth-field">
    <span>{key === "password" ? "Password" : "Confirm password"}</span>
    <span className="auth-input-wrap">
      <LockKeyhole aria-hidden="true" />
      <input type={shown ? "text" : "password"} name={key} value={form[key]} onChange={event => update(key, event.target.value)} autoComplete={key === "password" ? "new-password" : "new-password"} required />
      {key === "password" && <button className="reveal-password" type="button" onClick={() => setShown(current => !current)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? <EyeOff /> : <Eye />}</button>}
    </span>
  </label>;

  return <AuthFrame label="Start tracking" title="Create your account" description="Set up your personal academic attendance workspace.">
    <form className="auth-form" onSubmit={submit}>
      <AuthMessage error={error} />
      <Field icon={UserRound} label="Full name" name="full_name" value={form.full_name} onChange={event => update("full_name", event.target.value)} autoComplete="name" required maxLength={100} />
      <Field icon={Mail} label="Email address" type="email" name="email" value={form.email} onChange={event => update("email", event.target.value)} autoComplete="email" required maxLength={254} />
      {passwordInput("password")}
      {passwordInput("confirm_password")}
      <p className="password-hint">At least 12 characters, including uppercase, lowercase, and a number.</p>
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? <><span className="auth-spinner" />Creating account…</> : <>Create account <ArrowRight /></>}</button>
    </form>
    <div className="auth-footer">Already have an account? <Link to="/login">Sign in</Link></div>
  </AuthFrame>;
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault(); setError(""); setSuccess(""); setBusy(true);
    try {
      const result = await api.post("/auth/forgot-password", { email: email.trim() });
      setSuccess(result.message);
    } catch (requestError) {
      setError(requestError.message);
    } finally { setBusy(false); }
  };
  return <AuthFrame label="Account recovery" title="Reset your password" description="Enter the email address linked to your AttendX account.">
    <form className="auth-form" onSubmit={submit}>
      <AuthMessage error={error} success={success} />
      <Field icon={Mail} label="Email address" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required maxLength={254} />
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? <><span className="auth-spinner" />Sending…</> : <>Send reset link <ArrowRight /></>}</button>
    </form>
    <div className="auth-footer"><Link to="/login">Back to sign in</Link></div>
  </AuthFrame>;
}

export function ResetPasswordPage() {
  const [search] = useSearchParams();
  const token = search.get("token") || "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const submit = async event => {
    event.preventDefault(); setError("");
    if (password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    try {
      await api.post("/auth/reset-password", { token, password });
      navigate("/login", { replace: true, state: { notice: "Password updated. Sign in with your new password." } });
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  return <AuthFrame label="Account recovery" title="Choose a new password" description="Reset links expire after 30 minutes and can only be used once.">
    {!token ? <div className="auth-message error" role="alert">This password reset link is invalid or expired.</div> : <form className="auth-form" onSubmit={submit}>
      <AuthMessage error={error} />
      {[["password","New password"],["confirm","Confirm password"]].map(([key,label])=><label className="auth-field" key={key}><span>{label}</span><span className="auth-input-wrap"><LockKeyhole aria-hidden="true"/><input type={shown?"text":"password"} value={key==="password"?password:confirm} onChange={event=>key==="password"?setPassword(event.target.value):setConfirm(event.target.value)} autoComplete="new-password" required/>{key==="password"&&<button className="reveal-password" type="button" onClick={()=>setShown(value=>!value)} aria-label={shown?"Hide password":"Show password"}>{shown?<EyeOff/>:<Eye/>}</button>}</span></label>)}
      <p className="password-hint">At least 12 characters, including uppercase, lowercase, and a number.</p>
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? <><span className="auth-spinner" />Updating…</> : <>Update password <ArrowRight /></>}</button>
    </form>}
    <div className="auth-footer"><Link to="/login">Back to sign in</Link></div>
  </AuthFrame>;
}
