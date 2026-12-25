import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Activity, ArrowLeft, Menu, Radio, RefreshCw, Shield, X } from "lucide-react";
import { api } from "../services/api";
import { useAuthStore } from "../store/authStore";
import { useLiveMatch } from "../hooks/useLiveMatch";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";
import PredictionPanel from "../components/PredictionPanel";
import FanChatPanel from "../components/FanChatPanel";
import LeaderboardPanel from "../components/LeaderboardPanel";
import AskMatchPanel from "../components/AskMatchPanel";
import InstallAppButton from "../components/InstallAppButton";
import WicketNotifications from "../components/WicketNotifications";
import { useLiveMatchStore } from "../store/liveMatchStore";
import { loadOfflineScorecard, saveOfflineScorecard } from "../services/offlineScorecard";
import { commentaryUpdatesByKey, commentaryView, mergeDeliveries, missingAfter } from "../services/commentaryFeed";

// Recharts is only downloaded when the Analytics tab is first opened.
const AnalyticsView = lazy(() => import("../components/AnalyticsView"));

const tabs = ["Overview", "Scorecard", "Commentary", "Analytics", "Match Info", "Predictions", "Fan Arena", "Leaderboard", "Ask the Match"];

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
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const liveStore = useLiveMatch(matchId);
  const connectionState = liveStore((state) => state.connectionState);
  const scoreboard = liveStore((state) => state.scoreboard);
  const recentDeliveries = liveStore((state) => state.recentDeliveries);
  const aiCommentaries = liveStore((state) => state.aiCommentaries);
  const lastSeq = liveStore((state) => state.lastSeq);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState(() => searchParams.get("tab") === "ask" ? "Ask the Match" : "Overview");
  const [match, setMatch] = useState(null);
  const [scorecard, setScorecard] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [commentary, setCommentary] = useState([]);
  const [commentaryFilter, setCommentaryFilter] = useState("all");
  const [nextCursor, setNextCursor] = useState(null);
  const commentaryRef = useRef(null);
  const commentaryFilterRef = useRef("all");
  // Newest delivery the Commentary tab has accounted for, whatever the filter.
  const commentarySeenSeqRef = useRef(0);
  const commentaryScrollRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [triggering, setTriggering] = useState(false);
  const [offlineMode, setOfflineMode] = useState(() => !navigator.onLine);
  const [offlineReason, setOfflineReason] = useState(() => navigator.onLine ? "unavailable" : "offline");
  const [offlineSnapshot, setOfflineSnapshot] = useState(null);
  const [recoverySnapshotReady, setRecoverySnapshotReady] = useState(false);
  const [cacheError, setCacheError] = useState("");
  const matchRef = useRef({ matchId, match });

  useEffect(() => { matchRef.current = { matchId, match }; }, [matchId, match]);

  const restoreOfflineSnapshot = useCallback(async () => {
    try {
      const cached = await loadOfflineScorecard(matchId);
      if (!cached) return false;
      setOfflineSnapshot(cached);
      setMatch(cached.match);
      setScorecard(cached.scorecard);
      setError("");
      setLoading(false);
      return true;
    } catch {
      return false;
    }
  }, [matchId]);

  const loadMatch = useCallback(async () => {
    if (matchRef.current.matchId !== matchId || !matchRef.current.match) setLoading(true);
    setError("");
    try {
      const [matchResponse, scorecardResponse, analyticsResponse, commentaryResponse] = await Promise.all([
        api.get(`/matches/${encodeURIComponent(matchId)}`),
        api.get(`/matches/${encodeURIComponent(matchId)}/scorecard`),
        api.get(`/matches/${encodeURIComponent(matchId)}/analytics`),
        api.get(`/matches/${encodeURIComponent(matchId)}/commentary?limit=20&filter=all`)
      ]);
      const latestMatch = matchResponse.data.match;
      const latestScoreboard = matchResponse.data.scoreboard;
      setMatch(latestMatch);
      setScorecard(scorecardResponse.data);
      setAnalytics(analyticsResponse.data);
      const firstPage = commentaryResponse.data.deliveries || [];
      setCommentary((current) => mergeDeliveries(current, firstPage, commentaryFilterRef.current));
      commentarySeenSeqRef.current = Math.max(commentarySeenSeqRef.current, firstPage[0]?.seq || 0);
      useLiveMatchStore.getState().mergeAiCommentaries((commentaryResponse.data.deliveries || []).filter((delivery) => delivery.commentary));
      if (commentaryFilterRef.current === "all") setNextCursor(commentaryResponse.data.nextCursor);
      const updatedAt = Date.now();
      setOfflineSnapshot({
        matchId,
        matchCycle: scorecardResponse.data.matchCycle ?? latestMatch.matchCycle,
        currentSeq: latestScoreboard.currentSeq ?? latestMatch.currentSeq ?? 0,
        match: latestMatch,
        scoreboard: latestScoreboard,
        scorecard: scorecardResponse.data,
        updatedAt
      });
      try {
        await saveOfflineScorecard(latestMatch, latestScoreboard, scorecardResponse.data);
        setCacheError("");
      } catch {
        setCacheError("This device could not save an offline scorecard.");
      }
      if (navigator.onLine) setRecoverySnapshotReady(true);
      setError("");
    } catch (requestError) {
      const networkFailure = !navigator.onLine || !requestError.response || requestError.response.status >= 500;
      if (networkFailure) {
        setOfflineMode(true);
        setOfflineReason(navigator.onLine ? "unavailable" : "offline");
        setRecoverySnapshotReady(false);
        const restored = await restoreOfflineSnapshot();
        if (!restored) {
          setError(navigator.onLine
            ? "The live match service is unavailable and no saved scorecard is available."
            : "You're offline and no saved scorecard is available. Reconnect to load this match.");
        }
      } else {
        setError(requestError.response?.status === 404 ? "This match could not be found." : "The match centre could not load.");
      }
    } finally {
      setLoading(false);
    }
  }, [matchId, restoreOfflineSnapshot]);

  useEffect(() => {
    loadMatch();
  }, [loadMatch]);

  useEffect(() => {
    const onOffline = () => {
      setOfflineMode(true);
      setOfflineReason("offline");
      setRecoverySnapshotReady(false);
    };
    const onOnline = () => {
      setRecoverySnapshotReady(false);
      loadMatch();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [loadMatch]);

  // The socket can come back without an "online" event (the backend was briefly unavailable
  // while the browser stayed online, or the page was reloaded offline). Reload the match once
  // it is Live so offline mode can clear instead of staying on the saved scorecard.
  useEffect(() => {
    if (offlineMode && connectionState === "Live" && navigator.onLine && !recoverySnapshotReady) loadMatch();
  }, [offlineMode, connectionState, recoverySnapshotReady, loadMatch]);

  useEffect(() => {
    if (connectionState === "Live" && navigator.onLine && recoverySnapshotReady) {
      setOfflineMode(false);
      setOfflineReason("");
      setRecoverySnapshotReady(false);
      setOfflineSnapshot(null);
    }
  }, [connectionState, recoverySnapshotReady]);

  useEffect(() => {
    if (searchParams.get("tab") === "ask") setActiveTab("Ask the Match");
  }, [searchParams]);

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
        if (match) {
          const currentScoreboard = useLiveMatchStore.getState().scoreboard || matchServiceScore(match);
          const updatedAt = Date.now();
          setOfflineSnapshot({
            matchId,
            matchCycle: scorecardResponse.data.matchCycle ?? match.matchCycle,
            currentSeq: currentScoreboard.currentSeq ?? match.currentSeq ?? 0,
            match,
            scoreboard: currentScoreboard,
            scorecard: scorecardResponse.data,
            updatedAt
          });
          try {
            await saveOfflineScorecard(match, currentScoreboard, scorecardResponse.data);
            setCacheError("");
          } catch {
            setCacheError("This device could not save an offline scorecard.");
          }
        }
      } catch {
        // Preserve the last successful snapshot while the backend is unavailable.
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [lastSeq, match, matchId]);

  async function loadCommentary(cursor = 0) {
    const filter = commentaryFilter;
    const seenAtRequest = useLiveMatchStore.getState().lastSeq;
    try {
      const response = await api.get(`/matches/${encodeURIComponent(matchId)}/commentary`, {
        params: { limit: 20, cursor: cursor || undefined, filter }
      });
      if (filter !== commentaryFilterRef.current) return;
      const deliveries = response.data.deliveries || [];
      useLiveMatchStore.getState().mergeAiCommentaries(deliveries.filter((delivery) => delivery.commentary));
      // A fresh first page keeps any live deliveries that arrived while it was loading.
      setCommentary((current) => cursor
        ? mergeDeliveries(current, deliveries, filter)
        : mergeDeliveries(deliveries, current.filter((delivery) => delivery.seq > (deliveries[0]?.seq || 0)), filter));
      if (!cursor) commentarySeenSeqRef.current = Math.max(seenAtRequest, deliveries[0]?.seq || 0);
      setNextCursor(response.data.nextCursor);
    } catch {
      setError("Older commentary could not be loaded.");
    }
  }

  useEffect(() => {
    commentaryFilterRef.current = commentaryFilter;
    loadCommentary();
  }, [commentaryFilter]);

  // Live commentary: new deliveries from the existing WebSocket stream are added to the open list.
  // Deliveries missed while disconnected (more than the store keeps) are fetched once from REST.
  useEffect(() => {
    const seenBefore = commentarySeenSeqRef.current;
    // Wait for the first page; deliveries the tab has already accounted for are skipped.
    const live = recentDeliveries.filter((delivery) => delivery.matchId === matchId && delivery.seq > seenBefore);
    if (!seenBefore || !live.length) return;
    const filter = commentaryFilterRef.current;
    const gapAfter = missingAfter(seenBefore, live.map((delivery) => delivery.seq));
    commentarySeenSeqRef.current = Math.max(...live.map((delivery) => delivery.seq));
    const prepend = (deliveries) => {
      setCommentary((current) => {
        const next = mergeDeliveries(current, deliveries, filter);
        const section = commentaryRef.current;
        // Keep the reader's place when they have scrolled into the list to read older commentary.
        // Recorded only when lines are really added, so no stale height is applied later.
        if (next !== current && section && section.getBoundingClientRect().top < 0) {
          commentaryScrollRef.current = document.documentElement.scrollHeight;
        }
        return next;
      });
    };
    prepend(live);
    if (gapAfter === null) return;
    api.get(`/matches/${encodeURIComponent(matchId)}/commentary`, { params: { since: gapAfter, limit: 100, filter } })
      .then((response) => {
        if (filter !== commentaryFilterRef.current) return;
        const missed = response.data.deliveries || [];
        useLiveMatchStore.getState().mergeAiCommentaries(missed.filter((delivery) => delivery.commentary));
        if (missed.length === 100) loadCommentary();
        else prepend(missed);
      })
      .catch(() => {});
  }, [recentDeliveries, matchId]);

  useLayoutEffect(() => {
    if (commentaryScrollRef.current === null) return;
    const grown = document.documentElement.scrollHeight - commentaryScrollRef.current;
    commentaryScrollRef.current = null;
    // Instant, so the page does not visibly glide (the site uses smooth scrolling).
    if (grown > 0) window.scrollBy({ top: grown, behavior: "instant" });
  }, [commentary]);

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

  const current = offlineMode && offlineSnapshot
    ? offlineSnapshot.scoreboard
    : scoreboard || matchServiceScore(match);
  const selectedAnalytics = analytics?.innings?.find((inning) => inning.inningsIdentifier === (current?.inningsIdentifier || 1))
    || analytics?.innings?.[0];

  if (loading) {
    return <MatchShell menuOpen={menuOpen} setMenuOpen={setMenuOpen} user={user} logout={logout} navigate={navigate} connectionState={connectionState}><div className="mc-loading"><span className="spinner" /> Loading match centre…</div></MatchShell>;
  }
  if (error && !match) {
    return <MatchShell menuOpen={menuOpen} setMenuOpen={setMenuOpen} user={user} logout={logout} navigate={navigate} connectionState={connectionState}><div className="mc-error"><h1>{offlineMode ? "No saved scorecard" : "Match unavailable"}</h1><p>{error}</p><button className="button button-green" type="button" onClick={loadMatch}><RefreshCw size={16} /> Retry</button></div></MatchShell>;
  }

  return (
    <MatchShell menuOpen={menuOpen} setMenuOpen={setMenuOpen} user={user} logout={logout} navigate={navigate} connectionState={connectionState} onAsk={() => setActiveTab("Ask the Match")}>
      <main className="match-centre">
        {offlineMode && (
          <aside className="offline-banner" role="status" aria-live="polite">
            <strong>{offlineReason === "offline" ? "You're offline." : "Live connection unavailable."}</strong> Showing the last saved scorecard.
            {offlineSnapshot?.updatedAt && <span>Last updated {new Date(offlineSnapshot.updatedAt).toLocaleString()}.</span>}
            <p>Predictions, chat and Ask the Match need a connection and are disabled.</p>
          </aside>
        )}
        {cacheError && !offlineMode && <p className="offline-cache-warning" role="status">{cacheError}</p>}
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
            <span className={offlineMode ? "completed-badge" : current?.status === "live" ? "live-badge" : "completed-badge"}>{offlineMode ? "LAST KNOWN" : current?.status === "live" ? "LIVE" : "COMPLETED"}</span>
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
          {current?.result ? <div className="match-result">{current.status === "live" ? `Previous match: ${current.result}` : current.result}</div> : null}
          <div className="player-strip">
            <span>STRIKER <strong>{current?.striker || "—"}</strong></span>
            <span>NON-STRIKER <strong>{current?.nonStriker || "—"}</strong></span>
            <span>BOWLER <strong>{current?.bowler || "—"}</strong></span>
            <span>SEQ <strong>{offlineMode && offlineSnapshot ? offlineSnapshot.currentSeq : lastSeq}</strong></span>
          </div>
          {connectionState !== "Live" && <div className="stale-note">Displayed score may be stale until synchronization resumes.</div>}
        </section>

        {user?.role === "admin" && (
          <section className="admin-controls">
            <div><Shield size={16} /><span><strong>Admin match controls</strong><small>Status: {current?.status || "live"} · Sequence: {lastSeq}</small></span></div>
            <button className="button button-outline button-small" type="button" onClick={triggerDelivery} disabled={triggering || offlineMode}>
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
              <h2>Recent deliveries</h2>
              <DeliveryTimeline deliveries={recentDeliveries} />
            </section>
            <section className="mc-card">
              <h2>Latest commentary</h2>
              <CommentaryList deliveries={recentDeliveries} compact aiCommentaries={aiCommentaries} />
            </section>
          </div>
        )}

        {activeTab === "Scorecard" && <ScorecardView data={offlineMode && offlineSnapshot ? offlineSnapshot.scorecard : scorecard} />}
        {activeTab === "Commentary" && (
          <section className="mc-card commentary-card" ref={commentaryRef}>
            <div className="commentary-toolbar">
              {["all", "boundaries", "wickets", "extras"].map((filter) => (
                <button key={filter} type="button" className={commentaryFilter === filter ? "active" : ""} onClick={() => setCommentaryFilter(filter)}>{filter}</button>
              ))}
            </div>
            <CommentaryList deliveries={commentary} aiCommentaries={aiCommentaries} />
            {nextCursor && <button className="button button-outline button-small load-older" type="button" onClick={() => loadCommentary(nextCursor)}>Load older commentary</button>}
          </section>
        )}
        {activeTab === "Analytics" && (
          <Suspense fallback={<div className="mc-empty"><span className="spinner" /> Loading analytics…</div>}>
            <AnalyticsView data={selectedAnalytics} />
          </Suspense>
        )}
        {activeTab === "Match Info" && <><WicketNotifications matchId={matchId} /><MatchInfoView match={match} current={current} /></>}
        {activeTab === "Predictions" && <PredictionPanel matchId={matchId} scoreboard={current} disabled={offlineMode} />}
        {activeTab === "Fan Arena" && <FanChatPanel matchId={matchId} connectionState={connectionState} disabled={offlineMode} />}
        {activeTab === "Leaderboard" && <LeaderboardPanel matchId={matchId} />}
        {activeTab === "Ask the Match" && <AskMatchPanel matchId={matchId} disabled={offlineMode} />}
      </main>
    </MatchShell>
  );
}

function MatchShell({ children, menuOpen, setMenuOpen, user, logout, navigate, connectionState, onAsk }) {
  return (
    <div className="match-centre-page">
      <header className="mc-header">
        <button type="button" className="mc-menu-button" aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X /> : <Menu />}</button>
        <Brand />
        <nav className={menuOpen ? "mc-nav open" : "mc-nav"} aria-label="Primary navigation">
          <Link to="/dashboard" onClick={() => setMenuOpen(false)}>Live Matches</Link>
          <span className="nav-current">Match Centre</span>
          <Link to="/leaderboard">Leaderboard</Link>
          {onAsk ? <button type="button" className="mc-nav-link" onClick={() => { onAsk(); setMenuOpen(false); }}>Ask the Match</button> : <span>Ask the Match</span>}
        </nav>
        <div className="mc-header-actions"><InstallAppButton /><ThemeToggle /><span className="mc-profile">{user?.name}</span><button type="button" onClick={() => { logout(); navigate("/login"); }}>Logout</button></div>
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

function CommentaryList({ deliveries, compact = false, aiCommentaries = [] }) {
  if (!deliveries.length) return <div className="mc-empty">No commentary available.</div>;
  const updates = commentaryUpdatesByKey(aiCommentaries, deliveries[0]?.matchId);
  return <div className={compact ? "commentary-list compact" : "commentary-list"}>{deliveries.map((delivery) => {
    const view = commentaryView(delivery, updates);
    return (
    <article key={delivery.seq} data-seq={delivery.seq}>
      <span className={`commentary-ball commentary-${delivery.wicket ? "wicket" : delivery.runs >= 6 ? "six" : delivery.runs >= 4 ? "four" : !delivery.isLegal ? "extra" : "neutral"}`}>
        {deliveryLabel(delivery)}
      </span>
      <div><strong>{delivery.over}.{delivery.ball} · {delivery.batsman} batting</strong><p>{view.text || (delivery.wicket ? `Wicket: ${delivery.dismissalType || "dismissal"}` : delivery.extraType && delivery.extraType !== "none" ? `${delivery.extraType} · ${delivery.runs} run(s)` : `${delivery.runs} run(s) scored`)}</p><small>{view.label}</small></div>
    </article>
    );
  })}</div>;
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
