import test from "node:test";
import assert from "node:assert/strict";
import { mergeInningsSummary } from "../src/services/inningsSummaries.js";

const summary = (matchCycle, innings, extra = {}) => ({ matchId: "demo", matchCycle, innings, ...extra });

test("keeps the newest innings when the API lists summaries newest first", () => {
  let list = [];
  for (let innings = 41; innings >= 1; innings -= 1) list = mergeInningsSummary(list, summary(Math.ceil(innings / 2), innings));
  assert.equal(list.length, 30);
  assert.equal(list.at(-1).innings, 41);
  assert.equal(list[0].innings, 12);
});

test("a repeated innings replaces the earlier summary", () => {
  const list = mergeInningsSummary([summary(1, 1, { provider: "deterministic" })], summary(1, 1, { provider: "groq" }));
  assert.deepEqual(list, [summary(1, 1, { provider: "groq" })]);
});
