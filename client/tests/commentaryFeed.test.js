import test from "node:test";
import assert from "node:assert/strict";
import { commentaryUpdatesByKey, commentaryView, matchesCommentaryFilter, mergeDeliveries, missingAfter } from "../src/services/commentaryFeed.js";

const ball = (seq, extra = {}) => ({ matchId: "demo", matchCycle: 3, innings: 1, seq, runs: 1, extras: 0, wicket: false, ...extra });

test("new live deliveries are added newest first without duplicates", () => {
  const history = [ball(12, { commentary: "stored line", commentaryStatus: "fallback" }), ball(11), ball(10)];
  const merged = mergeDeliveries(history, [ball(14), ball(13), ball(12)]);
  assert.deepEqual(merged.map((item) => item.seq), [14, 13, 12, 11, 10]);
  // The REST copy (with its commentary) is kept, not replaced by the live ball message.
  assert.equal(merged.find((item) => item.seq === 12).commentary, "stored line");
  assert.equal(mergeDeliveries(merged, [ball(14), ball(13)]), merged);
});

test("out-of-order arrivals still produce sequence order", () => {
  assert.deepEqual(mergeDeliveries([ball(5)], [ball(7), ball(6), ball(8)]).map((item) => item.seq), [8, 7, 6, 5]);
});

test("filters match the server's commentary filters", () => {
  const four = ball(1, { runs: 4 });
  const wicket = ball(2, { runs: 0, wicket: true });
  const wide = ball(3, { runs: 1, extras: 1 });
  const single = ball(4);
  assert.deepEqual([four, wicket, wide, single].filter((item) => matchesCommentaryFilter(item, "boundaries")), [four]);
  assert.deepEqual([four, wicket, wide, single].filter((item) => matchesCommentaryFilter(item, "wickets")), [wicket]);
  assert.deepEqual([four, wicket, wide, single].filter((item) => matchesCommentaryFilter(item, "extras")), [wide]);
  assert.deepEqual(mergeDeliveries([], [single, four], "boundaries").map((item) => item.seq), [1]);
});

test("a reconnect gap is detected from the newest delivery the tab has seen", () => {
  assert.equal(missingAfter(20, [21, 22]), null);
  assert.equal(missingAfter(20, [35, 34, 33]), 20);
  assert.equal(missingAfter(20, [18, 19]), null);
  assert.equal(missingAfter(0, [5]), null);
});

test("a commentary_update upgrades a deterministic line to AI commentary and its label", () => {
  const delivery = ball(9, { commentary: "1 run from A off B.", commentaryStatus: "fallback" });
  assert.deepEqual(commentaryView(delivery), { text: "1 run from A off B.", status: "fallback", label: "Verified fallback" });
  const updates = commentaryUpdatesByKey([{ matchId: "demo", matchCycle: 3, innings: 1, seq: 9, commentary: "A nudges a single off B.", commentaryStatus: "ready", provider: "groq" }], "demo");
  assert.deepEqual(commentaryView(delivery, updates), { text: "A nudges a single off B.", status: "ready", label: "AI-assisted" });
});

test("a live ball without commentary yet is shown as generating, never as AI", () => {
  assert.equal(commentaryView(ball(10)).label, "Generating…");
  const fallbackUpdate = commentaryUpdatesByKey([{ matchId: "demo", matchCycle: 3, innings: 1, seq: 10, commentary: "1 run.", commentaryStatus: "fallback" }], "demo");
  assert.equal(commentaryView(ball(10), fallbackUpdate).label, "Verified fallback");
  // Updates for another match or innings never apply.
  const other = commentaryUpdatesByKey([{ matchId: "other", matchCycle: 3, innings: 1, seq: 10, commentary: "x", commentaryStatus: "ready" }], "demo");
  assert.equal(commentaryView(ball(10), other).label, "Generating…");
});
