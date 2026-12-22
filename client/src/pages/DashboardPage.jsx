import { useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Bell, CalendarDays, CircleDot, Clock3, Home, LogOut, Menu, MessageCircle, Settings, Trophy, X } from "lucide-react";
import Brand from "../components/Brand";
import { useAuthStore } from "../store/authStore";
import { useToast } from "../components/Toast";
import ThemeToggle from "../components/ThemeToggle";
import { useLiveMatch } from "../hooks/useLiveMatch";

const upcoming = [
  { icon: CircleDot, title: "Live match centre", detail: "Ball-by-ball coverage", status: "IN THE WORKS" },
  { icon: MessageCircle, title: "Fan arena", detail: "Match-day conversation", status: "IN THE WORKS" },
  { icon: Trophy, title: "Season leaderboard", detail: "Back your cricket knowledge", status: "IN THE WORKS" }
];

function commentaryFor(delivery) {
  if (delivery.wicket) return `WICKET! ${delivery.scoreboard?.battingTeam || "The batting team"} lose another wicket.`;
  if (!delivery.isLegal && delivery.extras > 0) return delivery.extras === 1 ? "Wide ball. One extra run." : "No ball. One extra run.";
  if (delivery.runs >= 6) return "SIX! Six runs from this delivery.";
  if (delivery.runs >= 4) return "FOUR! Four runs added to the batting team total.";
  if (delivery.runs === 0) return "Dot ball. No runs scored.";
  if (delivery.runs === 1) return "One run added.";
  if (delivery.runs === 2) return "Two runs added.";
  return "Three runs added.";
}

export default function DashboardPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, logout } = useAuthStore();
  const toast = useToast();
  const liveStore = useLiveMatch("demo");
  const connectionState = liveStore((state) => state.connectionState);
  const scoreboard = liveStore((state) => state.scoreboard);
  const recentDeliveries = liveStore((state) => state.recentDeliveries);
  const lastSeq = liveStore((state) => state.lastSeq);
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

          <section id="match-preview" className="dashboard-match live-match">
            <div className="dashboard-match-top">
              <div>
                <div className="eyebrow eyebrow-light"><span className="eyebrow-line" /> T20 SIMULATION · DEMO</div>
                <h2>India <em>vs</em> Australia</h2>
              </div>
              <div className="live-match-status"><span className="live-badge"><i /> LIVE</span><span className={connectionState === "Live" ? "connection-live" : ""}>{connectionState}</span></div>
            </div>
            {scoreboard ? (
              <>
                <div className="dashboard-match-score live-match-score">
                  <div><span className="match-code">IN</span><span className="match-team">{scoreboard.battingTeam}</span><strong>{scoreboard.runs}<span>/{scoreboard.wickets}</span></strong><small>{scoreboard.overs} overs · RR {scoreboard.currentRunRate}</small></div>
                  <span className="dashboard-vs">VS</span>
                  <div><span className="match-code match-code-gold">AU</span><span className="match-team">{scoreboard.bowlingTeam}</span><strong>{scoreboard.target ? "T" : "—"}<span>{scoreboard.target ? scoreboard.target : ""}</span></strong><small>{scoreboard.target ? `RRR ${scoreboard.requiredRunRate || "—"}` : "Yet to bat"}</small></div>
                </div>
                <div className="live-match-meta">
                  <span>STRIKE <strong>{scoreboard.striker || "—"}</strong></span>
                  <span>NON-STRIKE <strong>{scoreboard.nonStriker || "—"}</strong></span>
                  <span>BOWLER <strong>{scoreboard.bowler || "—"}</strong></span>
                  <span>SEQ <strong>{lastSeq}</strong></span>
                </div>
                <div className="recent-deliveries" aria-label="Recent deliveries">
                  {recentDeliveries.length === 0 ? <span className="delivery-empty">Catching up with deliveries…</span> : recentDeliveries.slice(0, 8).map((delivery) => (
                    <span key={delivery.seq} className={`delivery-ball delivery-${delivery.wicket ? "wicket" : delivery.runs >= 6 ? "six" : delivery.runs >= 4 ? "four" : delivery.isLegal ? "neutral" : "extra"}`} title={`Sequence ${delivery.seq}`}>
                      {delivery.wicket ? "W" : !delivery.isLegal ? (delivery.extras === 1 ? "WD/NB" : "EX") : delivery.runs === 0 ? "•" : delivery.runs}
                    </span>
                  ))}
                </div>
                <div className="commentary-feed" aria-live="polite">
                  {recentDeliveries.slice(0, 5).map((delivery) => (
                    <div key={`commentary-${delivery.seq}`}><span>#{delivery.seq}</span>{commentaryFor(delivery)}</div>
                  ))}
                </div>
              </>
            ) : (
              <div className="live-match-loading"><span className="spinner" /> Waiting for the first delivery…</div>
            )}
            <div className="dashboard-match-foot"><span><Clock3 size={14} /> SIMULATED MATCH — NOT REAL-WORLD LIVE DATA</span><span>DELIVERY <strong>#{lastSeq}</strong></span></div>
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
