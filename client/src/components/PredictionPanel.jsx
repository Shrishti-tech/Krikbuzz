import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { api } from "../services/api";
import { useLiveMatchStore } from "../store/liveMatchStore";
import { useToast } from "./Toast";

const buckets = [
  { value: "0-5", label: "0–5 runs", detail: "Low scoring" },
  { value: "6-10", label: "6–10 runs", detail: "Steady over" },
  { value: "11+", label: "11+ runs", detail: "Big over" }
];

// Innings identifiers keep counting across simulated matches (1, 2, 3, 4, …);
// fans see the innings within the current match (1 or 2).
const inningsInMatch = (identifier) => (identifier ? ((identifier - 1) % 2) + 1 : null);

export default function PredictionPanel({ matchId, scoreboard, disabled = false }) {
  const [selected, setSelected] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const windowInfo = useLiveMatchStore((state) => state.predictionWindow);
  const myPredictions = useLiveMatchStore((state) => state.myPredictions);
  const toast = useToast();
  // The prediction for the over currently open (or locked), and the latest earlier one.
  const prediction = windowInfo?.targetOver
    ? myPredictions.find((item) => item.matchCycle === windowInfo.matchCycle && item.innings === windowInfo.innings && item.over === windowInfo.targetOver) || null
    : null;
  const previous = myPredictions.find((item) => item !== prediction) || null;

  async function refresh() {
    try {
      const [statusResponse, mineResponse] = await Promise.all([
        api.get(`/matches/${encodeURIComponent(matchId)}/predictions/status`),
        api.get(`/matches/${encodeURIComponent(matchId)}/predictions/me`)
      ]);
      useLiveMatchStore.setState({ predictionWindow: statusResponse.data });
      useLiveMatchStore.getState().setMyPredictions(mineResponse.data.predictions || []);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Prediction status could not be loaded.");
    }
  }

  useEffect(() => {
    refresh();
  }, [matchId]);

  async function submit(event) {
    event.preventDefault();
    if (!selected || !windowInfo?.open || prediction) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await api.post(`/matches/${encodeURIComponent(matchId)}/predictions`, {
        innings: windowInfo.innings,
        over: windowInfo.targetOver,
        bucket: selected
      });
      useLiveMatchStore.getState().upsertPrediction(response.data.prediction);
      setSelected("");
      toast("Prediction submitted.");
    } catch (requestError) {
      const message = requestError.response?.data?.message || "Prediction could not be submitted.";
      setError(message);
      toast(message, "error");
      await refresh();
    } finally {
      setSubmitting(false);
    }
  }

  const statusLabel = disabled
    ? "Unavailable while offline"
    : prediction?.status === "settled"
    ? prediction.pointsAwarded === 10
      ? "Correct prediction: +10 points"
      : prediction.pointsAwarded === 3
        ? "Adjacent prediction: +3 points"
        : "Incorrect prediction: +0 points"
    : prediction?.status === "cancelled"
      ? "Prediction cancelled"
      : prediction?.status === "pending"
        ? "Waiting for over completion"
        : windowInfo?.open
          ? "Predictions open"
          : "Predictions locked";

  return (
    <section className="phase4-card prediction-panel" aria-labelledby="prediction-heading">
      <div className="phase4-card-heading">
        <div><span className="eyebrow"><span className="eyebrow-line" /> NEXT OVER</span><h2 id="prediction-heading">Make your call</h2></div>
        <Trophy size={18} />
      </div>
      <div className="prediction-context">
        <span>Innings {inningsInMatch(windowInfo?.innings || scoreboard?.inningsIdentifier) || "—"}</span>
        <strong>{windowInfo?.targetOver ? `Over ${windowInfo.targetOver}` : "Unavailable"}</strong>
      </div>
      <p className={`prediction-status ${windowInfo?.open ? "status-open" : "status-locked"}`} role="status">{statusLabel}</p>
      {prediction ? (
        <div className="submitted-prediction">
          <span>Your prediction</span>
          <strong>{buckets.find((bucket) => bucket.value === prediction.bucket)?.label || prediction.bucket}</strong>
          {prediction.status === "settled" && (
            <small>Actual: {prediction.actualRuns ?? "—"} runs ({prediction.actualBucket || "—"}) · {prediction.pointsAwarded ?? 0} points</small>
          )}
        </div>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={disabled || !windowInfo?.open || submitting} className="prediction-options">
            <legend>Runs in the next over</legend>
            {buckets.map((bucket) => (
              <label key={bucket.value} className={`prediction-option ${selected === bucket.value ? "selected" : ""}`}>
                <input type="radio" name="prediction-bucket" value={bucket.value} checked={selected === bucket.value} onChange={() => setSelected(bucket.value)} />
                <span><strong>{bucket.label}</strong><small>{bucket.detail}</small></span>
              </label>
            ))}
          </fieldset>
          <button className="button button-green prediction-submit" type="submit" disabled={disabled || !selected || !windowInfo?.open || submitting}>
            {submitting ? "Submitting…" : "Submit Prediction"}
          </button>
        </form>
      )}
      {error && <p className="phase4-error" role="alert">{error}</p>}
      {previous && (
        <div className="submitted-prediction previous-prediction">
          <span>Previous: innings {inningsInMatch(previous.innings)}, over {previous.over}</span>
          <strong>{buckets.find((bucket) => bucket.value === previous.bucket)?.label || previous.bucket}</strong>
          <small>
            {previous.status === "settled"
              ? `Actual: ${previous.actualRuns ?? "—"} runs (${previous.actualBucket || "—"}) · +${previous.pointsAwarded ?? 0} points`
              : previous.status === "cancelled" ? "Cancelled: the over was not completed" : "Waiting for over completion"}
          </small>
        </div>
      )}
      <div className="prediction-rules">
        <span>Correct +10</span><span>Adjacent +3</span><span>Incorrect +0</span>
      </div>
    </section>
  );
}
