import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Activity, RefreshCw } from "lucide-react";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";
import { api } from "../services/api";
import { useAuthStore } from "../store/authStore";

function bytes(value) {
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export default function AdminPage() {
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await api.get("/admin/operations");
      setData(response.data);
      setError("");
    } catch (requestError) {
      setError(requestError.response?.status === 403
        ? "Administrator access is required."
        : "Operations status could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.role !== "admin") {
      navigate("/dashboard", { replace: true });
      return undefined;
    }
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    return () => window.clearInterval(timer);
  }, [navigate, refresh, user?.role]);

  async function verifyRedis() {
    setVerifying(true);
    setError("");
    try {
      await api.post("/admin/redis/verify");
      await refresh();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Redis verification failed.");
    } finally {
      setVerifying(false);
    }
  }

  const redis = data?.redis;
  const ai = data?.ai;
  return (
    <div className="admin-operations-page">
      <header className="mc-header">
        <Brand />
        <nav className="mc-nav" aria-label="Primary navigation">
          <Link to="/dashboard">Live Matches</Link>
          <Link to="/leaderboard">Leaderboard</Link>
          <span className="nav-current">Operations</span>
        </nav>
        <div className="mc-header-actions"><ThemeToggle /><button type="button" onClick={() => { logout(); navigate("/login"); }}>Logout</button></div>
      </header>
      <main className="admin-operations">
        <div className="admin-operations-heading">
          <div><div className="eyebrow"><span className="eyebrow-line" /> PROTECTED VIEW</div><h1>Operations</h1><p>Current instance health and process-local counters.</p></div>
          <button type="button" className="button button-outline button-small" onClick={refresh} disabled={loading}><RefreshCw size={14} /> Refresh</button>
        </div>
        {error && <p className="phase4-error" role="alert">{error}</p>}
        {loading && !data ? <div className="mc-loading">Loading operations…</div> : data && (
          <>
            <section className="operations-grid" aria-label="Service health">
              <article className="mc-card"><h2>Application instance</h2><strong>{data.instance.instanceId}</strong><p>Uptime: {Math.floor(data.uptimeSeconds / 60)} min · WebSocket clients on this instance: {data.websocket.connectedClients}</p><p>Memory: {bytes(data.memory.heapUsedBytes)} heap / {bytes(data.memory.rssBytes)} RSS</p></article>
              <article className="mc-card"><h2>MongoDB</h2><strong>{data.database.connected ? "Connected" : "Disconnected"}</strong><p>Connection state: {data.database.readyState}</p></article>
              <article className="mc-card"><h2>Redis</h2>{redis?.configured ? (
                <><strong>{redis.ready ? "Connected" : "Unavailable"}</strong><p>PING: {redis.lastVerification?.ping || "Not verified"} · Subscriber PING: {redis.lastVerification?.subscriberPing || "Not verified"}</p><p>Simulator leader: {data.simulator.leader ? "Yes" : "No"} · Fence: {data.simulator.fence ?? "—"}</p><button type="button" className="button button-outline button-small" onClick={verifyRedis} disabled={verifying}>{verifying ? "Verifying…" : "Verify Redis commands"}</button></>
              ) : (
                <><strong>Not used: single-instance mode</strong><p>This instance runs the simulator and delivers events itself; Redis is only required for distributed mode.</p><p>Simulator leader: {data.simulator.leader ? "Yes" : "No"}</p></>
              )}</article>
              <article className="mc-card">
                <h2>AI providers</h2>
                <strong>{ai?.configured ? "Configured" : "Not configured"}</strong>
                <p>Primary: {ai?.primaryProvider || "—"} · Secondary: {ai?.secondaryProvider || "None"} · Last used: {ai?.lastProviderUsed || "—"}</p>
                <p>Models: commentary {ai?.taskModels?.commentary || ai?.model || "—"} · moderation {ai?.taskModels?.moderation || ai?.model || "—"} · Ask {ai?.taskModels?.ask || ai?.model || "—"} · summary {ai?.taskModels?.summary || ai?.model || "—"}</p>
                <p>Quota: {ai?.providerDailyRequestsRemaining ?? "Unknown"} daily requests remaining · RPM limit {ai?.requestsPerMinuteLimit || "Unknown"} · last minute {ai?.requestsLastMinute ?? 0}</p>
                <p>In flight: {ai?.inFlight ?? 0} · Queued: {ai?.queued ?? 0} · Failovers: {ai?.providerFailovers ?? 0} · Errors: {ai?.failures ?? 0} · rate limits: {ai?.rateLimited ?? 0}</p>
                <p>Commentary: {ai?.commentaryCoverage ?? 0}% AI · {ai?.commentaryFallbackPercentage ?? 0}% deterministic · pending {ai?.commentaryJobs?.pending ?? 0}</p>
                <p>Summaries: ready {ai?.summaryJobs?.ready ?? 0} · fallback {ai?.summaryJobs?.fallback ?? 0} · pending {ai?.summaryJobs?.pending ?? 0}</p>
              </article>
              <article className="mc-card"><h2>Push notifications</h2><strong>{data.push.enabled ? "Configured" : "Not configured"}</strong><p>Wicket notifications are sent asynchronously to subscribed fans.</p></article>
            </section>
            <p className="operations-scope"><Activity size={14} /> Counters shown here are for this server process; they are not aggregated across all instances.</p>
          </>
        )}
      </main>
    </div>
  );
}
