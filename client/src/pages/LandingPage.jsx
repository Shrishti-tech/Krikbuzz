import { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Activity, ArrowDown, ArrowRight, BarChart3, ChevronRight, CircleDot, Menu, MessageCircle, Trophy, X } from "lucide-react";
import Brand from "../components/Brand";
import FeatureCard from "../components/FeatureCard";
import ThemeToggle from "../components/ThemeToggle";

const features = [
  { icon: CircleDot, number: "01", title: "Live, ball by ball", description: "Follow an always-live simulated match with automatic scoreboard updates." },
  { icon: MessageCircle, number: "02", title: "Ball-by-ball commentary", description: "Review delivery details, outcomes and commentary from the current match." },
  { icon: Activity, number: "03", title: "Full scorecards", description: "Explore innings batting and bowling figures, extras and fall of wickets." },
  { icon: BarChart3, number: "04", title: "Match analytics", description: "See scoring progression and statistics calculated from recorded deliveries." }
  ,{ icon: Trophy, number: "05", title: "Predictions and rankings", description: "Predict the next over, earn points and compete on the live leaderboard." }
  ,{ icon: MessageCircle, number: "06", title: "Fan Arena chat", description: "Join moderated real-time match conversation with other fans." }
];

export default function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <main className="landing-page">
      <header className="site-header">
        <div className="header-inner">
          <Brand />
          <button type="button" className="mobile-menu-toggle" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? "Close navigation" : "Open navigation"}>
            {menuOpen ? <X /> : <Menu />}
          </button>
          <nav className={`main-nav ${menuOpen ? "main-nav-open" : ""}`} aria-label="Main navigation">
            <a href="#home" onClick={closeMenu}>Home</a>
            <a href="#matches" onClick={closeMenu}>Live matches</a>
            <a href="#features" onClick={closeMenu}>Features</a>
            <div className="nav-auth">
              <ThemeToggle />
              <Link to="/login" className="nav-login" onClick={closeMenu}>Log in</Link>
              <Link to="/signup" className="button button-green button-small" onClick={closeMenu}>Create account <ArrowRight size={15} /></Link>
            </div>
          </nav>
        </div>
      </header>

      <section id="home" className="hero">
        <div className="hero-copy">
          <motion.div className="eyebrow" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
            <span className="eyebrow-line" /> THE GAME, CLOSER
          </motion.div>
          <motion.h1 initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.55 }}>
            Feel every ball.<br /><span>Live every moment.</span>
          </motion.h1>
          <p className="hero-description">Follow every delivery in an always-live simulated T20, with a persistent scoreboard, match commentary, scorecards and analytics.</p>
          <div className="hero-actions">
            <Link className="button button-green" to="/login">Enter live match <ArrowRight size={16} /></Link>
            <Link className="button button-outline" to="/signup">Create an account <ChevronRight size={16} /></Link>
          </div>
          <div className="hero-footnote"><span className="footnote-dot" /> ALWAYS-LIVE SIMULATED MATCH <span className="footnote-rule" /> EVERY BALL. EVERY EMOTION. LIVE.</div>
        </div>

        <div className="hero-visual">
          <div className="hero-art" aria-hidden="true">
            <div className="hero-lights hero-lights-one" /><div className="hero-lights hero-lights-two" />
            <div className="hero-stands hero-stands-back" /><div className="hero-stands hero-stands-front" />
            <div className="hero-crowd" /><div className="hero-field" /><div className="hero-pitch" />
            <div className="hero-ring hero-ring-one" /><div className="hero-ring hero-ring-two" />
            <div className="hero-ball" />
          </div>
          <div className="hero-score-overlay">
            <span className="overlay-label"><i /> THE HEART OF THE GAME</span>
            <strong>ONE BALL.<br />A THOUSAND FEELINGS.</strong>
            <span className="overlay-sub">Every delivery, followed live.</span>
          </div>
          <div className="visual-caption"><span>LIVE</span><span>SIMULATED MATCH</span></div>
        </div>
        <a href="#matches" className="scroll-cue" aria-label="Scroll to match preview"><ArrowDown size={16} /> SCROLL TO EXPLORE</a>
      </section>

      <section id="matches" className="match-preview section-shell">
        <div className="section-heading">
          <div><div className="eyebrow"><span className="eyebrow-line" /> THE LIVE MATCH CENTRE</div><h2>Every ball, <em>in view.</em></h2></div>
          <div className="demo-tag"><span /> ALWAYS-LIVE SIMULATION</div>
        </div>
        <div className="landing-live-card">
          <div className="landing-live-copy"><span className="live-badge"><i /> ALWAYS LIVE</span><h3>India <em>vs</em> Australia</h3><p>Open the match centre to follow the current simulated score, delivery timeline, scorecard, commentary and analytics.</p></div>
          <Link className="button button-green" to="/login">Open match centre <ArrowRight size={16} /></Link>
        </div>
        <p className="preview-disclaimer">Krikbuzz Live currently covers its always-live simulated match; it is not an external real-world data feed.</p>
      </section>

      <section id="features" className="features-section section-shell">
        <div className="section-heading">
          <div><div className="eyebrow"><span className="eyebrow-line" /> BUILT FOR THE LOVE OF IT</div><h2>More than the <em>score.</em></h2></div>
          <p className="section-intro">Follow the live simulation with connected match details that update from recorded deliveries.</p>
        </div>
        <div className="feature-grid">
          {features.map((feature) => <FeatureCard key={feature.number} {...feature} />)}
        </div>
        <div className="build-note"><BarChart3 size={17} /><span><strong>Every view is grounded in match data.</strong> Scoreboard, scorecard, commentary and analytics use the same persistent simulated deliveries.</span></div>
      </section>

      <section className="closing-band">
        <div className="closing-inner"><div><div className="eyebrow eyebrow-light"><span className="eyebrow-line" /> YOUR MATCH CENTRE</div><h2>Follow every<br />delivery <em>live.</em></h2></div><Link to="/signup" className="button button-green">Create your account <ArrowRight size={17} /></Link></div>
      </section>

      <footer className="site-footer">
        <div className="footer-main"><Brand /><p>Every ball. Every emotion. Live.</p><div className="footer-links"><a href="#home">Home</a><a href="#features">Features</a><Link to="/login">Log in</Link><Link to="/signup">Sign up</Link></div></div>
        <div className="footer-bottom"><span>© 2026 KRIKBUZZ LIVE</span><span>MADE FOR THE LOVE OF CRICKET <span className="footer-stitch">✳</span></span></div>
      </footer>
    </main>
  );
}
