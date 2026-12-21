import Brand from "../components/Brand";
import StadiumPanel from "../components/StadiumPanel";

export default function AuthLayout({ children, mode }) {
  return (
    <main className="auth-page">
      <div className="auth-brand-mobile"><Brand /></div>
      <div className="auth-stage">
        <StadiumPanel compact />
        <section className="auth-form-side">
          <div className="auth-form-brand"><Brand /></div>
          <div className="auth-form-content">
            <div className="auth-mobile-kicker">YOUR SEAT IN THE GAME</div>
            {children}
          </div>
          <div className="auth-footnote"><span>© 2026 KRIKBUZZ LIVE</span><span>{mode === "signup" ? "A NEW INNINGS STARTS HERE" : "GOOD TO HAVE YOU BACK"}</span></div>
        </section>
      </div>
    </main>
  );
}
