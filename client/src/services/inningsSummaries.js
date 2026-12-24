const summaryKey = (summary) => `${summary.matchId}:${summary.matchCycle}:${summary.innings}`;

// Inserts or replaces one innings summary and keeps the `limit` most recent innings,
// whatever order summaries arrive in (the API lists newest first, live events arrive oldest first).
export function mergeInningsSummary(summaries, summary, limit = 30) {
  const key = summaryKey(summary);
  return [...summaries.filter((item) => summaryKey(item) !== key), summary]
    .sort((a, b) => a.matchCycle - b.matchCycle || a.innings - b.innings)
    .slice(-limit);
}
