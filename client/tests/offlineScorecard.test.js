import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { loadOfflineScorecard, saveOfflineScorecard } from "../src/services/offlineScorecard.js";

beforeEach(() => {
  const indexedDB = new IDBFactory();
  globalThis.indexedDB = indexedDB;
  globalThis.window = { indexedDB };
});

function snapshot(matchId = "demo", matchCycle = 2, currentSeq = 10) {
  return {
    match: {
      matchId,
      matchCycle,
      currentSeq,
      status: "live",
      format: "T20",
      teams: [{ name: "India", shortName: "IND" }, { name: "Australia", shortName: "AUS" }],
      simulated: true,
      passwordHash: "must-not-be-persisted"
    },
    scoreboard: { status: "live", innings: 1, inningsIdentifier: 1, matchCycle, battingTeam: "India", runs: 40, wickets: 2, overs: "5.0", currentSeq, accessToken: "must-not-be-persisted" },
    scorecard: {
      matchId,
      matchCycle,
      innings: [{ inningsIdentifier: 1, team: "India", runs: 40, wickets: 2, overs: "5.0", batting: [{ name: "Batter", runs: 30, balls: 20, fours: 3, sixes: 1, notOut: true, strikeRate: "150.00" }], providerKey: "must-not-be-persisted" }],
      apiKey: "must-not-be-persisted"
    }
  };
}

test("persists only allow-listed public scorecard fields", async () => {
  const data = snapshot();
  assert.equal(await saveOfflineScorecard(data.match, data.scoreboard, data.scorecard), true);

  const cached = await loadOfflineScorecard("demo");
  assert.equal(cached.scoreboard.runs, 40);
  assert.equal(cached.scorecard.innings[0].batting[0].name, "Batter");
  assert.equal(JSON.stringify(cached).includes("must-not-be-persisted"), false);
});

test("rejects older sequences in the same cycle but accepts a new match cycle", async () => {
  const current = snapshot("demo", 2, 10);
  await saveOfflineScorecard(current.match, current.scoreboard, current.scorecard);

  const stale = snapshot("demo", 2, 9);
  assert.equal(await saveOfflineScorecard(stale.match, stale.scoreboard, stale.scorecard), false);
  assert.equal((await loadOfflineScorecard("demo")).currentSeq, 10);

  const nextCycle = snapshot("demo", 3, 1);
  assert.equal(await saveOfflineScorecard(nextCycle.match, nextCycle.scoreboard, nextCycle.scorecard), true);
  assert.equal((await loadOfflineScorecard("demo")).matchCycle, 3);
});

test("keeps the five most recently saved match scorecards", async () => {
  for (let index = 0; index < 6; index += 1) {
    const data = snapshot(`match-${index}`, 1, index);
    await saveOfflineScorecard(data.match, data.scoreboard, data.scorecard);
  }

  assert.equal(await loadOfflineScorecard("match-0"), null);
  assert.notEqual(await loadOfflineScorecard("match-5"), null);
});
