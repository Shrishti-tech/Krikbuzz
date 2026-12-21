import { useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Bell, CalendarDays, CircleDot, Clock3, Home, LogOut, Menu, MessageCircle, Settings, Trophy, X } from "lucide-react";
import Brand from "../components/Brand";
import { useAuthStore } from "../store/authStore";
import { useToast } from "../components/Toast";
import ThemeToggle from "../components/ThemeToggle";

const upcoming = [
  { icon: CircleDot, title: "Live match centre", detail: "Ball-by-ball coverage", status: "IN THE WORKS" },
  { icon: MessageCircle, title: "Fan arena", detail: "Match-day conversation", status: "IN THE WORKS" },
  { icon: Trophy, title: "Season leaderboard", detail: "Back your cricket knowledge", status: "IN THE WORKS" }
];

export default function DashboardPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, logout } = useAuthStore();
  const toast = useToast();
  function handleLogout() {
    logout();
    toast("You’ve been signed out.");
  }
  const firstName = user?.name?.trim().split(/\s+/)[0] || "Fan";
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "K";

  return (
    <div className="dashboard-page">
      <aside className={`dashboard-sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand"><Brand /></div>
        <div className="sidebar-label">YOUR ARENA</div>
        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          <a className="sidebar-link active" href="#overview" onClick={() => setMenuOpen(false)}><Home size={17} /> Overview</a>
          <a className="sidebar-link disabled" href="#match-preview" onClick={(event) => event.preventDefault()}><Activity size={17} /> Match centre <span>SOON</span></a>
          <a className="sidebar-link disabled" href="#coming-soon" onClick={(event) => event.preventDefault()}><Trophy size={17} /> Fan features <span>SOON</span></a>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note"><span className="note-ball"><CircleDot size={13} /></span><span><strong>First innings</strong><small>We’re building your arena.</small></span></div>
          <button type="button" className="sidebar-link logout-link" onClick={handleLogout}><LogOut size={17} /> Sign out</button>
        </div>
      </aside>

      <div className="dashboard-main">
        <header className="dashboard-topbar">
          <button type="button" className="dashboard-menu-toggle" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? "Close menu" : "Open menu"}>{menuOpen ? <X /> : <Menu />}</button>
          <div className="breadcrumb">YOUR ARENA <span>/</span> OVERVIEW</div>
          <div className="topbar-profile"><ThemeToggle /><button type="button" className="notification-button" aria-label="Notifications (coming soon)"><Bell size={17} /><i /></button><div className="profile-divider" /><span className="profile-name">{user?.name}</span><span className="avatar">{initials}</span></div>
        </header>

        <main id="overview" className="dashboard-content">
          <div className="dashboard-greeting">
            <div><div className="eyebrow"><span className="eyebrow-line" /> YOUR MATCH-DAY STARTS HERE</div><h1>Good to have you,<br /><em>{firstName}.</em></h1><p>Your seat is ready. The rest of the arena is taking shape.</p></div>
            <span className="greeting-date"><CalendarDays size={15} /> PHASE ONE · FOUNDATION</span>
          </div>

          <section id="match-preview" className="dashboard-match">
            <div className="dashboard-match-top"><div><div className="eyebrow eyebrow-light"><span className="eyebrow-line" /> YOUR NEXT MATCH DAY</div><h2>Every great innings<br />starts <em>somewhere.</em></h2></div><span className="preview-stamp">VISUAL PREVIEW</span></div>
            <div className="dashboard-match-score"><div><span className="match-code">IN</span><span className="match-team">INDIA</span><strong>184<span>/5</span></strong><small>20 overs</small></div><span className="dashboard-vs">VS</span><div><span className="match-code match-code-gold">AU</span><span className="match-team">AUSTRALIA</span><strong>—<span>/—</span></strong><small>Yet to bat</small></div></div>
            <div className="dashboard-match-foot"><span><Clock3 size={14} /> STATIC DEMO — NOT LIVE MATCH DATA</span><span>LIVE CENTRE <span className="muted-soon">COMING SOON</span></span></div>
          </section>

          <section id="coming-soon" className="dashboard-upcoming">
            <div className="dashboard-section-title"><div><div className="eyebrow"><span className="eyebrow-line" /> THE INNINGS AHEAD</div><h2>On the <em>horizon.</em></h2></div><span className="section-count">03 FEATURES IN PROGRESS</span></div>
            <div className="upcoming-grid">{upcoming.map(({ icon: Icon, title, detail, status }, index) => <article className="upcoming-card" key={title}><span className="upcoming-icon"><Icon size={19} /></span><span className="upcoming-index">0{index + 1}</span><h3>{title}</h3><p>{detail}</p><div className="upcoming-status"><span />{status}</div></article>)}</div>
          </section>
          <div className="dashboard-footer-note"><Settings size={14} /><span>This is the foundation. Match coverage and fan features will arrive in upcoming phases.</span><Link to="/">Explore the homepage <ArrowRight size={14} /></Link></div>
        </main>
      </div>
      {menuOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}
    </div>
  );
}
