import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowRight, ShieldCheck } from "lucide-react";
import AuthLayout from "../layouts/AuthLayout";
import PasswordField from "../components/PasswordField";
import { authService } from "../services/authService";
import { useAuthStore } from "../store/authStore";
import { useToast } from "../components/Toast";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { token, setCredentials } = useAuthStore();
  const navigate = useNavigate();
  const toast = useToast();

  if (token) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const credentials = await authService.login({ email, password });
      setCredentials(credentials);
      toast("You’re back in the game.");
      navigate("/dashboard", { replace: true });
    } catch (requestError) {
      const message = requestError.response?.data?.message || "Couldn’t sign you in. Please try again.";
      setError(message);
      toast(message, "error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout mode="login">
      <div className="form-eyebrow"><span className="eyebrow-line" /> YOUR SEAT IS SAVED</div>
      <h1 className="auth-title">Welcome<br /><em>back.</em></h1>
      <p className="auth-subtitle">The game’s better with you here. Sign in to pick up where you left off.</p>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
        </div>
        <PasswordField value={password} onChange={(event) => setPassword(event.target.value)} />
        {error && <div className="form-alert" role="alert">{error}</div>}
        <button className="button button-green auth-submit" type="submit" disabled={submitting}>
          {submitting ? <><span className="spinner spinner-dark" /> Getting you back in…</> : <>Let’s get in <ArrowRight size={17} /></>}
        </button>
      </form>
      <p className="auth-switch">New around here? <Link to="/signup">Create your account <ArrowRight size={14} /></Link></p>
      <div className="secure-note"><ShieldCheck size={15} /> Your account is protected with secure sign-in.</div>
    </AuthLayout>
  );
}
