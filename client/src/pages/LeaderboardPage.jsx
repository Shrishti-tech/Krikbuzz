import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Medal, Trophy } from "lucide-react";
import { api } from "../services/api";
import { useAuthStore } from "../store/authStore";
import { useLiveMatch } from "../hooks/useLiveMatch";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";

export default function LeaderboardPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const user = useAuthStore((state) => state.user);
  // The live connection delivers leaderboard_update events, so rankings refresh in place.
  const liveStore = useLiveMatch("demo");
  const rows = liveStore((state) => state.leaderboard);
  const mine = liveStore((state) => state.leaderboardCurrentUser);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/matches/demo/leaderboard?limit=100");
      liveStore.setState({ leaderboard: response.data.leaderboard || [], leaderboardCurrentUser: response.data.currentUser || null });
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Leaderboard could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="leaderboard-page">
      <header className="leaderboard-header"><Brand /><nav><Link to="/dashboard">Dashboard</Link><Link to="/matches/demo">Match Centre</Link></nav><ThemeToggle /></header>
      <main className="leaderboard-main">
        <Link to="/dashboard" className="mc-back"><ArrowLeft size={15} /> Back to live matches</Link>
        <div className="leaderboard-title"><div><span className="eyebrow"><span className="eyebrow-line" /> DEMO MATCH · ALL SIMULATED MATCHES</span><h1>Fan <em>Leaderboard</em></h1><p className="leaderboard-scope">Points are cumulative across every simulated India vs Australia match.</p></div><Trophy size={38} /></div>
        {loading && <div className="leaderboard-loading">{[1,2,3,4,5].map((item) => <div className="leaderboard-skeleton" key={item} />)}</div>}
        {error && <div className="leaderboard-error" role="alert"><p>{error}</p><button type="button" className="button button-outline" onClick={load}>Retry</button></div>}
        {!loading && !error && rows.length === 0 && <div className="leaderboard-empty"><Trophy size={30} /><h2>No rankings yet</h2><p>Settle your first prediction to join the leaderboard.</p></div>}
        {!loading && !error && rows.length > 0 && (
          <div className="leaderboard-table" role="table" aria-label="Fan leaderboard">
            {rows.map((row) => {
              const initials = row.displayName.split(/\s+/).map((part) => part[0]).join("").slice(0,2).toUpperCase();
              const isCurrent = Boolean(user?.id) && user.id === row.userId;
              return (
                <div className={`leaderboard-table-row rank-${row.rank} ${isCurrent ? "current-user" : ""}`} role="row" key={row.userId}>
                  <span className="leaderboard-rank">{row.rank === 1 ? <Trophy size={20} /> : row.rank <= 3 ? <Medal size={20} /> : row.rank}</span>
                  <span className="leaderboard-avatar">{initials}</span>
                  <div className="leaderboard-person"><strong>{row.displayName}</strong><small>{row.correct} correct · {row.adjacent} adjacent</small></div>
                  <span className="leaderboard-points"><strong>{row.totalPoints}</strong><small>points</small></span>
                  <span className="leaderboard-accuracy"><strong>{row.accuracy}%</strong><small>accuracy</small></span>
                </div>
              );
            })}
          </div>
        )}
        {!loading && mine && !rows.some((row) => row.userId === mine.userId) && (
          <p className="leaderboard-own-rank">Your rank: #{mine.rank} · {mine.totalPoints} points</p>
        )}
      </main>
    </div>
  );
}
