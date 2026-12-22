import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowRight, ShieldCheck } from "lucide-react";
import AuthLayout from "../layouts/AuthLayout";
import PasswordField from "../components/PasswordField";
import { authService } from "../services/authService";
import { useAuthStore } from "../store/authStore";
import { useToast } from "../components/Toast";

function passwordScore(password) {
  return [password.length >= 8, /[A-Z]/.test(password), /[a-z]/.test(password), /\d/.test(password), /[^A-Za-z0-9]/.test(password)].filter(Boolean).length;
}

export default function SignupPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { token, setCredentials } = useAuthStore();
  const navigate = useNavigate();
  const toast = useToast();
  const score = useMemo(() => passwordScore(password), [password]);

  if (token) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (name.trim().length < 2) return setError("Please enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 8) return setError("Your password must be at least 8 characters.");
    if (password !== confirmPassword) return setError("Those passwords don’t match yet.");

    setSubmitting(true);
    try {
      const credentials = await authService.signup({ name, email, password });
      setCredentials(credentials);
      toast("Your seat in the arena is yours.");
      navigate("/dashboard", { replace: true });
    } catch (requestError) {
      const message = requestError.response?.data?.message || requestError.response?.data?.errors?.[0]?.message || "Couldn’t create your account. Please try again.";
      setError(message);
      toast(message, "error");
    } finally {
      setSubmitting(false);
    }
  }

  const strengthLabel = score < 2 ? "NEEDS WORK" : score < 4 ? "GETTING THERE" : "SOLID DEFENCE";
  return (
    <AuthLayout mode="signup">
      <div className="form-eyebrow"><span className="eyebrow-line" /> COME ON IN</div>
      <h1 className="auth-title">Make yourself<br /><em>at home.</em></h1>
      <p className="auth-subtitle">Create an account to follow the live simulated match, scorecards, commentary and analytics.</p>
      <form className="auth-form signup-form" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="name">Full name</label>
          <input id="name" name="name" type="text" autoComplete="name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
        </div>
        <PasswordField id="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
        <div className="password-strength" aria-live="polite">
          <div className="strength-bars">{[1, 2, 3, 4, 5].map((item) => <span key={item} className={score >= item ? `strength-active strength-${score}` : ""} />)}</div>
          <span>{password ? strengthLabel : "8+ CHARACTERS"}</span>
        </div>
        <PasswordField id="confirmPassword" label="Confirm password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
        {error && <div className="form-alert" role="alert">{error}</div>}
        <button className="button button-green auth-submit" type="submit" disabled={submitting}>
          {submitting ? <><span className="spinner spinner-dark" /> Saving your seat…</> : <>Create my account <ArrowRight size={17} /></>}
        </button>
      </form>
      <p className="auth-switch">Already one of us? <Link to="/login">Sign in <ArrowRight size={14} /></Link></p>
      <div className="secure-note"><ShieldCheck size={15} /> Your details stay yours. Always.</div>
    </AuthLayout>
  );
}
