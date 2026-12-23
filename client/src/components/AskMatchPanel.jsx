import { useState } from "react";
import { Send } from "lucide-react";
import { api } from "../services/api";
import { useLiveMatchStore } from "../store/liveMatchStore";

export default function AskMatchPanel({ matchId }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const summaries = useLiveMatchStore((state) => state.inningsSummaries)
    .filter((summary) => summary.matchId === matchId)
    .sort((a, b) => b.matchCycle - a.matchCycle || b.innings - a.innings);

  async function submit(event) {
    event.preventDefault();
    if (!question.trim() || asking) return;
    setAsking(true);
    setError("");
    try {
      const response = await api.post(`/matches/${encodeURIComponent(matchId)}/ask`, { question });
      setAnswer(response.data);
      setQuestion("");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The match assistant could not answer right now.");
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="mc-grid ask-match-grid">
      <section className="mc-card" aria-labelledby="ask-match-heading">
        <h2 id="ask-match-heading">Ask the Match</h2>
        <p>Ask about the recorded score, players, recent overs or match events. Answers use this match's data.</p>
        <form className="ask-match-form" onSubmit={submit}>
          <label htmlFor="match-question">Your question</label>
          <textarea id="match-question" value={question} maxLength={300} rows={3} onChange={(event) => setQuestion(event.target.value)} placeholder="Who is the top scorer?" />
          <div className="ask-match-footer"><span>{question.length}/300</span><button className="button button-green button-small" type="submit" disabled={!question.trim() || asking}><Send size={14} /> {asking ? "Checking…" : "Ask"}</button></div>
        </form>
        {error && <p className="phase4-error" role="alert">{error}</p>}
        {answer && <article className="ask-match-answer" aria-live="polite"><strong>Answer</strong><p>{answer.answer}</p><small>{answer.source === "groq" ? "AI answer · grounded in match data" : "Verified match data"}</small></article>}
      </section>
      <section className="mc-card innings-summary-card" aria-labelledby="innings-summary-heading">
        <h2 id="innings-summary-heading">Innings summaries</h2>
        {!summaries.length ? <div className="mc-empty">A factual summary will appear when an innings ends.</div> : summaries.map((summary) => (
          <article className="innings-summary" key={`${summary.matchCycle}:${summary.innings}`}>
            <div className="innings-summary-title"><strong>{summary.team}</strong><span>Innings {summary.innings}</span><span>{summary.status === "pending" ? "Preparing…" : summary.status === "ready" ? "AI-assisted" : "Verified fallback"}</span></div>
            <p>{summary.summary}</p>
            <ul>{summary.highlights.map((highlight, index) => <li key={`${summary.innings}-${index}`}>{highlight}</li>)}</ul>
          </article>
        ))}
      </section>
    </div>
  );
}
