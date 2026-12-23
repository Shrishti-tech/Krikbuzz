import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, Volume2 } from "lucide-react";
import { api } from "../services/api";
import { useLiveMatchStore } from "../store/liveMatchStore";

export default function AskMatchPanel({ matchId, disabled = false }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const recognitionRef = useRef(null);
  const summaries = useLiveMatchStore((state) => state.inningsSummaries)
    .filter((summary) => summary.matchId === matchId)
    .sort((a, b) => b.matchCycle - a.matchCycle || b.innings - a.innings);

  useEffect(() => () => {
    recognitionRef.current?.stop();
    window.speechSynthesis?.cancel();
  }, []);

  function toggleVoiceInput() {
    setVoiceError("");
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError("Voice input is not supported by this browser.");
      return;
    }
    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) setQuestion((current) => `${current.trim() ? `${current.trim()} ` : ""}${transcript}`.slice(0, 300));
    };
    recognition.onerror = () => {
      setVoiceError("Voice input could not be completed. You can type your question instead.");
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setVoiceError("Voice input could not be started.");
      recognitionRef.current = null;
    }
  }

  function readAnswerAloud() {
    setVoiceError("");
    if (!answer?.answer || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setVoiceError("Read aloud is not supported by this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new window.SpeechSynthesisUtterance(answer.answer));
  }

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
          <textarea id="match-question" value={question} maxLength={300} rows={3} disabled={disabled} onChange={(event) => setQuestion(event.target.value)} placeholder="Who is the top scorer?" />
          <div className="ask-match-footer">
            <span>{question.length}/300</span>
            <div className="ask-match-actions">
              <button className="button button-outline button-small" type="button" onClick={toggleVoiceInput} aria-pressed={listening} aria-label={listening ? "Stop voice input" : "Start voice input"}>
                {listening ? <MicOff size={14} /> : <Mic size={14} />} {listening ? "Stop" : "Speak"}
              </button>
              <button className="button button-green button-small" type="submit" disabled={disabled || !question.trim() || asking}><Send size={14} /> {asking ? "Checking…" : "Ask"}</button>
            </div>
          </div>
        </form>
        {error && <p className="phase4-error" role="alert">{error}</p>}
        {voiceError && <p className="phase4-error" role="status">{voiceError}</p>}
        {answer && <article className="ask-match-answer" aria-live="polite"><div className="ask-answer-heading"><strong>Answer</strong><button className="button button-outline button-small" type="button" onClick={readAnswerAloud}><Volume2 size={14} /> Read aloud</button></div><p>{answer.answer}</p><small>{answer.source === "groq" ? "AI answer · grounded in match data" : "Verified match data"}</small></article>}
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
