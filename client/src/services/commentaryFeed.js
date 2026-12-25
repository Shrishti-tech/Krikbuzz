// Pure helpers for the live Commentary tab. The list is ordered newest first and keyed by the
// match-wide delivery sequence number, which is unique and increasing.

// Mirrors the server's commentary filters (matchService.getCommentary).
export function matchesCommentaryFilter(delivery, filter = "all") {
  if (filter === "boundaries") return delivery.runs >= 4;
  if (filter === "wickets") return Boolean(delivery.wicket);
  if (filter === "extras") return delivery.extras > 0;
  return true;
}

// Adds deliveries not yet in the list (by seq) that match the filter, keeping newest-first order.
// Entries already in the list are kept as they are, so REST-loaded commentary is never replaced
// by a live ball message that carries no commentary yet.
export function mergeDeliveries(list, incoming, filter = "all") {
  const known = new Set(list.map((delivery) => delivery.seq));
  const added = incoming.filter((delivery) => Number.isSafeInteger(delivery?.seq) && !known.has(delivery.seq) && matchesCommentaryFilter(delivery, filter));
  if (!added.length) return list;
  const unique = new Map([...list, ...added].map((delivery) => [delivery.seq, delivery]));
  return [...unique.values()].sort((a, b) => b.seq - a.seq);
}

// Returns the sequence after which deliveries are missing from what the tab has seen, or null.
// `seenSeq` is the newest delivery the tab has accounted for; `liveSeqs` are the live deliveries
// currently held in memory (the store keeps only the most recent few).
export function missingAfter(seenSeq, liveSeqs) {
  const newer = liveSeqs.filter((seq) => seq > seenSeq);
  if (!seenSeq || !newer.length) return null;
  return Math.min(...newer) > seenSeq + 1 ? seenSeq : null;
}

const updateKey = (item) => `${item.matchCycle}:${item.innings}:${item.seq}`;

// Commentary text and label for one delivery, preferring a later commentary_update over the
// status the delivery was loaded with (a deterministic line can be upgraded to AI commentary).
export function commentaryView(delivery, updates = new Map()) {
  const update = updates.get(updateKey(delivery));
  const text = update?.commentary || delivery.commentary || null;
  const status = update?.commentaryStatus || delivery.commentaryStatus || (text ? "ready" : "pending");
  const label = status === "fallback" ? "Verified fallback" : status === "ready" && text ? "AI-assisted" : "Generating…";
  return { text, status, label };
}

export function commentaryUpdatesByKey(updates, matchId) {
  return new Map(updates.filter((item) => item.matchId === matchId).map((item) => [updateKey(item), item]));
}
