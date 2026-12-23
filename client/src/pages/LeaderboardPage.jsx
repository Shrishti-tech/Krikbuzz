import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Medal, Trophy } from "lucide-react";
import { api } from "../services/api";
import { useAuthStore } from "../store/authStore";
import Brand from "../components/Brand";
import ThemeToggle from "../components/ThemeToggle";

export default function LeaderboardPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const user = useAuthStore((state) => state.user);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/matches/demo/leaderboard?limit=100");
      setRows(response.data.leaderboard || []);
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
        <div className="leaderboard-title"><div><span className="eyebrow"><span className="eyebrow-line" /> DEMO MATCH</span><h1>Fan <em>Leaderboard</em></h1></div><Trophy size={38} /></div>
        {loading && <div className="leaderboard-loading">{[1,2,3,4,5].map((item) => <div className="leaderboard-skeleton" key={item} />)}</div>}
        {error && <div className="leaderboard-error" role="alert"><p>{error}</p><button type="button" className="button button-outline" onClick={load}>Retry</button></div>}
        {!loading && !error && rows.length === 0 && <div className="leaderboard-empty"><Trophy size={30} /><h2>No rankings yet</h2><p>Settle your first prediction to join the leaderboard.</p></div>}
        {!loading && !error && rows.length > 0 && (
          <div className="leaderboard-table" role="table" aria-label="Fan leaderboard">
            {rows.map((row) => {
              const initials = row.displayName.split(/\s+/).map((part) => part[0]).join("").slice(0,2).toUpperCase();
              const isCurrent = user?.name === row.displayName;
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
      </main>
    </div>
  );
}
