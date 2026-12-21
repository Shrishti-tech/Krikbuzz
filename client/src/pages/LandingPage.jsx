import { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowDown, ArrowRight, BarChart3, BellRing, ChevronRight, CircleDot, Crosshair, Menu, MessageCircle, Trophy, X } from "lucide-react";
import Brand from "../components/Brand";
import FeatureCard from "../components/FeatureCard";
import ThemeToggle from "../components/ThemeToggle";

const features = [
  { icon: CircleDot, number: "01", title: "Live, ball by ball", description: "Follow the rhythm of the match with clear, quick score updates.", comingSoon: true },
  { icon: MessageCircle, number: "02", title: "Commentary with character", description: "A richer match-day voice, made for the moments that matter.", comingSoon: true },
  { icon: Crosshair, number: "03", title: "Make your call", description: "Put your cricket instincts to the test with match predictions.", comingSoon: true },
  { icon: BellRing, number: "04", title: "Fan arena", description: "Celebrate the big moments alongside fans who get it.", comingSoon: true },
  { icon: Trophy, number: "05", title: "Your place on the board", description: "See how your cricket knowledge stacks up over the season.", comingSoon: true }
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
            <a href="#matches" onClick={closeMenu}>Live matches <span className="nav-soon">SOON</span></a>
            <a href="#features" onClick={closeMenu}>Features</a>
            <div className="nav-auth">
              <ThemeToggle />
              <Link to="/login" className="nav-login" onClick={closeMenu}>Log in</Link>
              <Link to="/signup" className="button button-green button-small" onClick={closeMenu}>Join the arena <ArrowRight size={15} /></Link>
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
          <p className="hero-description">The crack of the bat. The last-over nerves. Your cricket home is taking shape — made for fans who feel it all.</p>
          <div className="hero-actions">
            <a className="button button-green" href="#matches">Enter live match <ArrowRight size={16} /></a>
            <Link className="button button-outline" to="/signup">Join the fan arena <ChevronRight size={16} /></Link>
          </div>
          <div className="hero-footnote"><span className="footnote-dot" /> A NEW WAY TO EXPERIENCE CRICKET <span className="footnote-rule" /> PHASE ONE IS HERE</div>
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
            <span className="overlay-sub">Your match-day home is on its way.</span>
          </div>
          <div className="visual-caption"><span>01 / 05</span><span>THE STADIUM IS YOURS</span></div>
        </div>
        <a href="#matches" className="scroll-cue" aria-label="Scroll to match preview"><ArrowDown size={16} /> SCROLL TO EXPLORE</a>
      </section>

      <section id="matches" className="match-preview section-shell">
        <div className="section-heading">
          <div><div className="eyebrow"><span className="eyebrow-line" /> FIRST LOOK</div><h2>The match-day <em>feeling.</em></h2></div>
          <div className="demo-tag"><span /> VISUAL DEMO · NOT LIVE DATA</div>
        </div>
        <div className="scoreboard">
          <div className="scoreboard-top"><span className="scoreboard-series">INTERNATIONAL · MATCH PREVIEW</span><span className="demo-label">DEMO SCOREBOARD</span></div>
          <div className="scoreboard-content">
            <div className="team-score team-home"><span className="team-flag">IN</span><span className="team-name">INDIA</span><strong>184<span>/5</span></strong><small>20 overs</small></div>
            <div className="score-mid"><span className="score-mid-vs">VS</span><span className="score-mid-rule" /><span className="score-mid-status">PREVIEW</span></div>
            <div className="team-score team-away"><span className="team-flag team-flag-away">AU</span><span className="team-name">AUSTRALIA</span><strong>—<span>/—</span></strong><small>Yet to bat</small></div>
          </div>
          <div className="scoreboard-bottom"><span>DEMO ONLY — SCORE IS ILLUSTRATIVE, NOT A LIVE MATCH</span><span>PHASE 1 <ArrowRight size={13} /></span></div>
        </div>
        <p className="preview-disclaimer">This is a static design preview. Live scores and match coverage are coming in a future phase.</p>
      </section>

      <section id="features" className="features-section section-shell">
        <div className="section-heading">
          <div><div className="eyebrow"><span className="eyebrow-line" /> BUILT FOR THE LOVE OF IT</div><h2>More than the <em>score.</em></h2></div>
          <p className="section-intro">The innings is just getting started. Here’s what we’re building for your next match day.</p>
        </div>
        <div className="feature-grid">
          {features.map((feature) => <FeatureCard key={feature.number} {...feature} />)}
        </div>
        <div className="build-note"><BarChart3 size={17} /><span><strong>We’re building this together.</strong> Match coverage and fan features are not active yet — we’ll be ready when the first ball is bowled.</span></div>
      </section>

      <section className="closing-band">
        <div className="closing-inner"><div><div className="eyebrow eyebrow-light"><span className="eyebrow-line" /> YOUR SEAT IS WAITING</div><h2>The next great<br />innings starts <em>here.</em></h2></div><Link to="/signup" className="button button-green">Claim your seat <ArrowRight size={17} /></Link></div>
      </section>

      <footer className="site-footer">
        <div className="footer-main"><Brand /><p>Every ball. Every emotion. Live.</p><div className="footer-links"><a href="#home">Home</a><a href="#features">Features</a><Link to="/login">Log in</Link><Link to="/signup">Sign up</Link></div></div>
        <div className="footer-bottom"><span>© 2026 KRIKBUZZ LIVE</span><span>MADE FOR THE LOVE OF CRICKET <span className="footer-stitch">✳</span></span></div>
      </footer>
    </main>
  );
}
