import { useEffect, useState } from "react";
import { Medal, Trophy } from "lucide-react";
import { api } from "../services/api";
import { useAuthStore } from "../store/authStore";
import { useLiveMatchStore } from "../store/liveMatchStore";

export default function LeaderboardPanel({ matchId = "demo", compact = false }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const leaderboard = useLiveMatchStore((state) => state.leaderboard);
  const mine = useLiveMatchStore((state) => state.leaderboardCurrentUser);
  const currentUser = useAuthStore((state) => state.user);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get(`/matches/${encodeURIComponent(matchId)}/leaderboard?limit=${compact ? 5 : 100}`);
      useLiveMatchStore.setState({ leaderboard: response.data.leaderboard || [], leaderboardCurrentUser: response.data.currentUser || null });
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Leaderboard could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [matchId]);

  if (loading) return <section className="phase4-card leaderboard-panel"><div className="leaderboard-skeleton" /><div className="leaderboard-skeleton" /><div className="leaderboard-skeleton" /></section>;
  if (error) return <section className="phase4-card leaderboard-panel"><p className="phase4-error" role="alert">{error}</p><button type="button" className="button button-outline button-small" onClick={load}>Retry</button></section>;
  if (!leaderboard.length) return <section className="phase4-card leaderboard-panel"><div className="phase4-card-heading"><h2>Leaderboard</h2></div><p className="phase4-empty">No settled predictions yet.</p></section>;

  return (
    <section className="phase4-card leaderboard-panel" aria-labelledby="leaderboard-heading">
      <div className="phase4-card-heading"><div><span className="eyebrow"><span className="eyebrow-line" /> FAN RANKINGS</span><h2 id="leaderboard-heading">Leaderboard</h2></div></div>
      <div className="leaderboard-list" role="table" aria-label="Fan leaderboard">
        {leaderboard.map((row) => {
          const initials = row.displayName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
          const isCurrent = Boolean(currentUser?.id) && currentUser.id === row.userId;
          return (
            <div key={row.userId} role="row" className={`leaderboard-row rank-${row.rank} ${isCurrent ? "current-user" : ""}`}>
              <span className="leaderboard-rank" aria-label={`Rank ${row.rank}`}>
                {row.rank === 1 ? <Trophy size={16} /> : row.rank === 2 ? <Medal size={16} /> : row.rank === 3 ? <Medal size={16} /> : row.rank}
              </span>
              <span className="leaderboard-avatar">{initials}</span>
              <span className="leaderboard-name">{row.displayName}</span>
              <span className="leaderboard-stats"><strong>{row.totalPoints}</strong><small>{row.accuracy}% accuracy</small></span>
            </div>
          );
        })}
      </div>
      {mine && !leaderboard.some((row) => row.userId === mine.userId) && (
        <p className="leaderboard-own-rank">Your rank: #{mine.rank} · {mine.totalPoints} points</p>
      )}
      <p className="leaderboard-scope">Cumulative across every simulated match of this fixture.</p>
    </section>
  );
}
