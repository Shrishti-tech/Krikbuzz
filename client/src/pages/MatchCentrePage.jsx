import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Activity, ArrowLeft, Menu, Radio, RefreshCw, Shield, X } from "lucide-react";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine
} from "recharts";
import { api } from "../services/api";
import { useAuthStore } from "../store/authStore";
import { useLiveMatch } from "../hooks/useLiveMatch";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";

const tabs = ["Overview", "Scorecard", "Commentary", "Analytics", "Match Info"];

function oversLabel(balls) {
  return `${Math.floor((balls || 0) / 6)}.${(balls || 0) % 6}`;
}

function deliveryLabel(delivery) {
  if (delivery.wicket) return "W";
  if (!delivery.isLegal) return delivery.extraType === "wide" ? "WD" : "NB";
  if (delivery.runs === 0) return "•";
  if (delivery.runs === 4) return "4";
  if (delivery.runs === 6) return "6";
  return String(delivery.runs);
}

export default function MatchCentrePage() {
  const { matchId } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const liveStore = useLiveMatch(matchId);
  const connectionState = liveStore((state) => state.connectionState);
  const scoreboard = liveStore((state) => state.scoreboard);
  const recentDeliveries = liveStore((state) => state.recentDeliveries);
  const lastSeq = liveStore((state) => state.lastSeq);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("Overview");
  const [match, setMatch] = useState(null);
  const [scorecard, setScorecard] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [commentary, setCommentary] = useState([]);
  const [commentaryFilter, setCommentaryFilter] = useState("all");
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [triggering, setTriggering] = useState(false);

  async function loadMatch() {
    setLoading(true);
    setError("");
    try {
      const [matchResponse, scorecardResponse, analyticsResponse, commentaryResponse] = await Promise.all([
        api.get(`/matches/${encodeURIComponent(matchId)}`),
        api.get(`/matches/${encodeURIComponent(matchId)}/scorecard`),
        api.get(`/matches/${encodeURIComponent(matchId)}/analytics`),
        api.get(`/matches/${encodeURIComponent(matchId)}/commentary?limit=20&filter=all`)
      ]);
      setMatch(matchResponse.data.match);
      setScorecard(scorecardResponse.data);
      setAnalytics(analyticsResponse.data);
      setCommentary(commentaryResponse.data.deliveries || []);
      setNextCursor(commentaryResponse.data.nextCursor);
    } catch (requestError) {
      setError(requestError.response?.status === 404 ? "This match could not be found." : "The match centre could not load.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMatch();
  }, [matchId]);

  useEffect(() => {
    if (!lastSeq) return;
    const timer = window.setTimeout(async () => {
      try {
        const [scorecardResponse, analyticsResponse] = await Promise.all([
          api.get(`/matches/${encodeURIComponent(matchId)}/scorecard`),
          api.get(`/matches/${encodeURIComponent(matchId)}/analytics`)
        ]);
        setScorecard(scorecardResponse.data);
        setAnalytics(analyticsResponse.data);
      } catch {
        // Preserve the last successful snapshot while the backend is unavailable.
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [lastSeq, matchId]);

  async function loadCommentary(cursor = 0) {
    try {
      const response = await api.get(`/matches/${encodeURIComponent(matchId)}/commentary`, {
        params: { limit: 20, cursor: cursor || undefined, filter: commentaryFilter }
      });
      const deliveries = response.data.deliveries || [];
      setCommentary((current) => cursor ? [...current, ...deliveries] : deliveries);
      setNextCursor(response.data.nextCursor);
    } catch {
      setError("Older commentary could not be loaded.");
    }
  }

  useEffect(() => {
    loadCommentary();
  }, [commentaryFilter]);

  async function triggerDelivery() {
    if (triggering) return;
    setTriggering(true);
    try {
      await api.post(`/matches/${encodeURIComponent(matchId)}/simulate`);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Delivery could not be triggered.");
    } finally {
      setTriggering(false);
    }
  }

  const current = scoreboard || matchServiceScore(match);
  const selectedAnalytics = analytics?.innings?.find((inning) => inning.inningsIdentifier === (current?.inningsIdentifier || 1))
    || analytics?.innings?.[0];

  if (loading) {
    return <MatchShell menuOpen={menuOpen} setMenuOpen={setMenuOpen} user={user} logout={logout} navigate={navigate} connectionState={connectionState}><div className="mc-loading"><span className="spinner" /> Loading match centre…</div></MatchShell>;
  }
  if (error && !match) {
    return <MatchShell menuOpen={menuOpen} setMenuOpen={setMenuOpen} user={user} logout={logout} navigate={navigate} connectionState={connectionState}><div className="mc-error"><h1>Match unavailable</h1><p>{error}</p><button className="button button-green" type="button" onClick={loadMatch}><RefreshCw size={16} /> Retry</button></div></MatchShell>;
  }

  return (
    <MatchShell menuOpen={menuOpen} setMenuOpen={setMenuOpen} user={user} logout={logout} navigate={navigate} connectionState={connectionState}>
      <main className="match-centre">
        <div className="mc-heading">
          <Link to="/dashboard" className="mc-back"><ArrowLeft size={15} /> Live matches</Link>
          <div className="mc-status-row">
            <span className={`connection-pill connection-${connectionState.toLowerCase().replaceAll(" ", "-")}`}><i /> {connectionState}</span>
            {match?.simulated && <span className="simulation-label">SIMULATED MATCH</span>}
          </div>
        </div>

        <section className="scoreboard-panel" aria-label="Live scoreboard">
          <div className="scoreboard-panel-top">
            <span>{match?.format || "T20"} · {match?.teams?.[0]?.name} vs {match?.teams?.[1]?.name}</span>
            <span className={current?.status === "live" ? "live-badge" : "completed-badge"}>{current?.status === "live" ? "LIVE" : "COMPLETED"}</span>
          </div>
          <div className="scoreboard-main">
            <div className="score-team">
              <span className="team-avatar">{teamCode(current?.battingTeam)}</span>
              <div><small>BAT / INNINGS {current?.innings}</small><strong>{current?.battingTeam}</strong></div>
              <b>{current?.runs}<em>/{current?.wickets}</em></b>
            </div>
            <div className="score-meta">
              <span>OVERS <strong>{current?.overs}</strong></span>
              <span>CRR <strong>{current?.currentRunRate}</strong></span>
              {current?.target && <span>TARGET <strong>{current.target}</strong></span>}
              {current?.target && <span>NEED <strong>{current.runsRemaining} in {current.legalBallsRemaining} balls</strong></span>}
              {current?.target && <span>RRR <strong>{current.requiredRunRate}</strong></span>}
            </div>
          </div>
          {current?.result ? <div className="match-result">{current.result}</div> : null}
          <div className="player-strip">
            <span>STRIKER <strong>{current?.striker || "—"}</strong></span>
            <span>NON-STRIKER <strong>{current?.nonStriker || "—"}</strong></span>
            <span>BOWLER <strong>{current?.bowler || "—"}</strong></span>
            <span>SEQ <strong>{lastSeq}</strong></span>
          </div>
          {connectionState !== "Live" && <div className="stale-note">Displayed score may be stale until synchronization resumes.</div>}
        </section>

        {user?.role === "admin" && (
          <section className="admin-controls">
            <div><Shield size={16} /><span><strong>Admin match controls</strong><small>Status: {current?.status || "live"} · Sequence: {lastSeq}</small></span></div>
            <button className="button button-outline button-small" type="button" onClick={triggerDelivery} disabled={triggering}>
              {triggering ? "Triggering…" : "Trigger Delivery"}
            </button>
          </section>
        )}

        <nav className="mc-tabs" role="tablist" aria-label="Match centre sections">
          {tabs.map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} className={activeTab === tab ? "active" : ""} onClick={() => setActiveTab(tab)}>{tab}</button>
          ))}
        </nav>

        {activeTab === "Overview" && (
          <div className="mc-grid">
            <section className="mc-card">
              <h2>Current over</h2>
              <DeliveryTimeline deliveries={recentDeliveries} />
            </section>
            <section className="mc-card">
              <h2>Latest commentary</h2>
              <CommentaryList deliveries={recentDeliveries} compact />
            </section>
          </div>
        )}

        {activeTab === "Scorecard" && <ScorecardView data={scorecard} />}
        {activeTab === "Commentary" && (
          <section className="mc-card commentary-card">
            <div className="commentary-toolbar">
              {["all", "boundaries", "wickets", "extras"].map((filter) => (
                <button key={filter} type="button" className={commentaryFilter === filter ? "active" : ""} onClick={() => setCommentaryFilter(filter)}>{filter}</button>
              ))}
            </div>
            <CommentaryList deliveries={commentary} />
            {nextCursor && <button className="button button-outline button-small load-older" type="button" onClick={() => loadCommentary(nextCursor)}>Load older commentary</button>}
          </section>
        )}
        {activeTab === "Analytics" && <AnalyticsView data={selectedAnalytics} />}
        {activeTab === "Match Info" && <MatchInfoView match={match} current={current} />}
      </main>
    </MatchShell>
  );
}

function MatchShell({ children, menuOpen, setMenuOpen, user, logout, navigate, connectionState }) {
  return (
    <div className="match-centre-page">
      <header className="mc-header">
        <button type="button" className="mc-menu-button" aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X /> : <Menu />}</button>
        <Brand />
        <nav className={menuOpen ? "mc-nav open" : "mc-nav"} aria-label="Primary navigation">
          <Link to="/dashboard" onClick={() => setMenuOpen(false)}>Live Matches</Link>
          <span className="nav-current">Match Centre</span>
          <span>Leaderboard <small>UPCOMING</small></span>
          <span>Ask the Match <small>UPCOMING</small></span>
        </nav>
        <div className="mc-header-actions"><ThemeToggle /><span className="mc-profile">{user?.name}</span><button type="button" onClick={() => { logout(); navigate("/login"); }}>Logout</button></div>
      </header>
      {children}
      {menuOpen && <button className="mc-scrim" type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}
    </div>
  );
}

function DeliveryTimeline({ deliveries }) {
  const items = useMemo(() => [...deliveries].slice(0, 12).reverse(), [deliveries]);
  if (!items.length) return <div className="mc-empty">Waiting for live deliveries…</div>;
  return <div className="delivery-timeline">{items.map((delivery) => (
    <span key={delivery.seq} className={`timeline-ball timeline-${delivery.wicket ? "wicket" : delivery.runs >= 6 ? "six" : delivery.runs >= 4 ? "four" : !delivery.isLegal ? "extra" : "neutral"}`}>
      {deliveryLabel(delivery)}
    </span>
  ))}</div>;
}

function CommentaryList({ deliveries, compact = false }) {
  if (!deliveries.length) return <div className="mc-empty">No commentary available.</div>;
  return <div className={compact ? "commentary-list compact" : "commentary-list"}>{deliveries.map((delivery) => (
    <article key={`${delivery.seq}-${delivery._id || ""}`}>
      <span className={`commentary-ball commentary-${delivery.wicket ? "wicket" : delivery.runs >= 6 ? "six" : delivery.runs >= 4 ? "four" : !delivery.isLegal ? "extra" : "neutral"}`}>
        {deliveryLabel(delivery)}
      </span>
      <div><strong>{delivery.over}.{delivery.ball} · {delivery.batsman} batting</strong><p>{delivery.wicket ? `Wicket: ${delivery.dismissalType || "dismissal"}` : delivery.extraType && delivery.extraType !== "none" ? `${delivery.extraType} · ${delivery.runs} run(s)` : `${delivery.runs} run(s) scored`} · bowler {delivery.bowler}</p></div>
    </article>
  ))}</div>;
}

function ScorecardView({ data }) {
  if (!data?.innings?.length) return <div className="mc-empty">No scorecard data has been recorded.</div>;
  return <div className="scorecard-tabs">{data.innings.map((inning) => (
    <details className="mc-card innings-card" open={data.innings[data.innings.length - 1] === inning} key={inning.inningsIdentifier}>
      <summary><span>{inning.team} innings</span><strong>{inning.runs}/{inning.wickets}</strong><small>{inning.overs} overs</small></summary>
      <div className="table-wrap">
        <table><thead><tr><th>Batter</th><th>Dismissal</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>
          {inning.batting.map((batter) => <tr key={batter.name}><td>{batter.name}</td><td>{batter.dismissed || "not out"}</td><td>{batter.runs}</td><td>{batter.balls}</td><td>{batter.fours}</td><td>{batter.sixes}</td><td>{batter.strikeRate}</td></tr>)}
        </tbody></table>
      </div>
      <div className="extras-row">Extras <strong>{inning.extras}</strong><span>wd {inning.extrasBreakdown.wide}, nb {inning.extrasBreakdown.noball}, b {inning.extrasBreakdown.bye}, lb {inning.extrasBreakdown.legbye}</span></div>
      <div className="table-wrap">
        <table><thead><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th><th>Wd/Nb</th></tr></thead><tbody>
          {inning.bowling.map((bowler) => <tr key={bowler.name}><td>{bowler.name}</td><td>{bowler.overs}</td><td>{bowler.maidens}</td><td>{bowler.runs}</td><td>{bowler.wickets}</td><td>{bowler.economy}</td><td>{bowler.wides}/{bowler.noBalls}</td></tr>)}
        </tbody></table>
      </div>
      {inning.fallOfWickets.length > 0 && <div className="fall-wickets">Fall of wickets: {inning.fallOfWickets.map((wicket) => `${wicket.runs}-${wicket.wickets}`).join(", ")}</div>}
    </details>
  ))}</div>;
}

function AnalyticsView({ data }) {
  if (!data) return <div className="mc-empty">No analytics have been recorded.</div>;
  const breakdown = [
    ["Dots", data.breakdown.dot], ["Singles", data.breakdown.single], ["Doubles", data.breakdown.double],
    ["Triples", data.breakdown.triple], ["Fours", data.breakdown.four], ["Sixes", data.breakdown.six], ["Extras", data.breakdown.extras]
  ].map(([name, value]) => ({ name, value }));
  return (
    <div className="analytics-grid">
      <section className="mc-card chart-card"><h2>Runs progression</h2><ResponsiveContainer width="100%" height={240}>
        <LineChart data={data.progression}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="ball" label={{ value: "Legal ball", position: "insideBottom", offset: -4 }} /><YAxis /><Tooltip /><ReferenceLine y={0} /><Line type="monotone" dataKey="runs" stroke="#22c55e" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer></section>
      <section className="mc-card chart-card"><h2>Runs per over</h2><ResponsiveContainer width="100%" height={240}>
        <BarChart data={data.runsPerOver}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="over" /><YAxis /><Tooltip /><Bar dataKey="runs" fill="#22c55e" />
        </BarChart>
      </ResponsiveContainer></section>
      <section className="mc-card chart-card"><h2>Scoring breakdown (deliveries)</h2><ResponsiveContainer width="100%" height={240}>
        <BarChart data={breakdown}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="value" fill="#3b82f6" />
        </BarChart>
      </ResponsiveContainer></section>
      <section className="mc-card match-stat-grid">
        <h2>Match statistics</h2>
        <div><span>Boundaries<strong>{data.stats.boundaries}</strong></span><span>Extras<strong>{data.stats.extras}</strong></span><span>Dot-ball percentage<strong>{data.stats.dotBallPercentage}%</strong></span><span>Highest partnership<strong>{data.stats.highestPartnership}</strong></span><span>Best scoring over<strong>{data.stats.bestScoringOver}</strong></span><span>Legal deliveries<strong>{data.stats.totalLegalDeliveries}</strong></span></div>
      </section>
    </div>
  );
}

function MatchInfoView({ match, current }) {
  return (
    <div className="mc-grid match-info-grid">
      <section className="mc-card"><h2>Match information</h2><dl><dt>Teams</dt><dd>{match?.teams?.map((team) => team.name).join(" vs ")}</dd><dt>Format</dt><dd>{match?.format || "T20"}</dd><dt>Status</dt><dd>{match?.status}</dd><dt>Current innings</dt><dd>{current?.innings}</dd><dt>Batting team</dt><dd>{current?.battingTeam}</dd></dl></section>
      <section className="mc-card"><h2>Simulation</h2><p>This is an always-live simulated cricket match. It is not an external or real-world live cricket data feed.</p><p><strong>Match rules:</strong> 20 overs, maximum 10 wickets per innings. The chase ends the match when the target is reached.</p>{match?.playingXI && <p>Playing XI data is available in the match model.</p>}</section>
    </div>
  );
}

function teamCode(name) {
  if (!name) return "—";
  return name === "India" ? "IN" : name === "Australia" ? "AU" : name.slice(0, 2).toUpperCase();
}

function matchServiceScore(match) {
  return match?.status ? { ...match } : null;
}
