import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Activity, ArrowRight, Menu, RefreshCw, Trophy, X } from "lucide-react";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";
import InstallAppButton from "../components/InstallAppButton";
import { useAuthStore } from "../store/authStore";
import { useLiveMatch } from "../hooks/useLiveMatch";
import { api } from "../services/api";

export default function DashboardPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const liveStore = useLiveMatch("demo");
  const connectionState = liveStore((state) => state.connectionState);
  const scoreboard = liveStore((state) => state.scoreboard);

  async function loadMatches() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/matches");
      setMatches(response.data.matches || []);
    } catch {
      setError("Live match data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMatches();
  }, []);

  function handleLogout() {
    logout();
    navigate("/login");
  }

  const firstName = user?.name?.trim().split(/\s+/)[0] || "Fan";
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "KF";

  return (
    <div className="dashboard-page">
      <aside className={`dashboard-sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand"><Brand /></div>
        <div className="sidebar-label">MATCH CENTRE</div>
        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          <Link className="sidebar-link active" to="/dashboard" onClick={() => setMenuOpen(false)}><Activity size={17} /> Live Matches</Link>
          <Link className="sidebar-link" to="/leaderboard"><Trophy size={17} /> Leaderboard</Link>
          {user?.role === "admin" && <Link className="sidebar-link" to="/admin"><Activity size={17} /> Operations</Link>}
        </nav>
        <div className="sidebar-bottom">
          <button type="button" className="sidebar-link logout-link" onClick={handleLogout}><X size={17} /> Sign out</button>
        </div>
      </aside>

      <div className="dashboard-main">
        <header className="dashboard-topbar">
          <button type="button" className="dashboard-menu-toggle" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? "Close menu" : "Open menu"}>{menuOpen ? <X /> : <Menu />}</button>
          <div className="breadcrumb">LIVE MATCHES</div>
          <div className="topbar-profile"><InstallAppButton /><ThemeToggle /><span className="profile-name">{user?.name}</span><span className="avatar">{initials}</span></div>
        </header>

        <main className="dashboard-content">
          <div className="dashboard-greeting">
            <div><div className="eyebrow"><span className="eyebrow-line" /> LIVE NOW</div><h1>Every ball,<br /><em>{firstName}.</em></h1><p>Follow the always-live simulated match centre.</p></div>
          </div>

          {loading && <div className="matches-grid" aria-label="Loading matches">{[1, 2, 3].map((item) => <div className="match-card skeleton-card" key={item}><span /><span /><span /></div>)}</div>}
          {error && <div className="match-error"><div><strong>Unable to load matches</strong><p>{error}</p></div><button className="button button-outline button-small" type="button" onClick={loadMatches}><RefreshCw size={15} /> Retry</button></div>}
          {!loading && !error && matches.length === 0 && <div className="match-empty"><strong>No live matches</strong><p>There are no matches available from the backend.</p></div>}

          {!loading && !error && matches.length > 0 && (
            <section className="matches-grid" aria-label="Available matches">
              {matches.map((match) => (
                <article className={`match-card ${match.matchId === "demo" ? "featured-match" : ""}`} key={match.matchId}>
                  {match.matchId === "demo" && <span className="featured-label">ALWAYS-LIVE DEMO</span>}
                  <div className="match-card-top"><span>{match.format || "T20"}</span><span className={`match-card-status status-${match.status}`}><i /> {match.status === "live" ? "LIVE" : match.status}</span></div>
                  <div className="match-card-teams">
                    {match.teams?.map((team) => <div key={team.name}><span className="team-avatar">{team.shortName}</span><strong>{team.name}</strong></div>)}
                  </div>
                  <div className="match-card-score">
                    {match.matchId === "demo" && scoreboard ? (
                      <>
                        <strong>{scoreboard.runs}<em>/{scoreboard.wickets}</em></strong>
                        <span>{scoreboard.overs} overs · CRR {scoreboard.currentRunRate}</span>
                        {scoreboard.target && <span>Target {scoreboard.target} · RRR {scoreboard.requiredRunRate}</span>}
                      </>
                    ) : (
                      <><strong>{match.inningsRuns || 0}<em>/{match.inningsWickets || 0}</em></strong><span>{match.status === "completed" ? (match.result || "Match completed") : "Match centre available"}</span></>
                    )}
                  </div>
                  <div className="match-card-foot">
                    <span className={connectionState === "Live" ? "connection-live" : ""}><i /> {match.matchId === "demo" ? connectionState : "REST data"}</span>
                    <Link className="button button-green button-small" to={`/matches/${encodeURIComponent(match.matchId)}`}>View Match <ArrowRight size={14} /></Link>
                  </div>
                </article>
              ))}
            </section>
          )}

          <section className="dashboard-upcoming">
            <div className="dashboard-section-title"><div><div className="eyebrow"><span className="eyebrow-line" /> MATCH ASSISTANT</div><h2>Ask the Match.</h2></div></div>
            <div className="upcoming-grid">
              <Link className="upcoming-card" to="/matches/demo?tab=ask"><Activity size={18} /><h3>Ask the Match</h3><p>Get answers grounded in this match's score and player statistics.</p><div className="upcoming-status">OPEN MATCH ASSISTANT</div></Link>
            </div>
          </section>
        </main>
      </div>
      {menuOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}
    </div>
  );
}
