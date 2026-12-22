// Integration tests against a real MongoDB server. A throwaway database is
// created per run and dropped afterwards. Override the server with
// MONGODB_TEST_URI (it must point at a disposable database).
const testDatabase = `krikbuzz-test-${process.pid}-${Date.now()}`;
process.env.PORT = "5000";
process.env.CLIENT_ORIGIN = "http://localhost:5173";
process.env.MONGODB_URI = process.env.MONGODB_TEST_URI || `mongodb://127.0.0.1:27017/${testDatabase}`;
process.env.JWT_SECRET = "integration-test-secret-that-is-long-enough";
process.env.JWT_EXPIRES_IN = "1h";

const http = require("http");
const mongoose = require("mongoose");
const request = require("supertest");
const WebSocket = require("ws");
const { createApp } = require("../src/app");
const Match = require("../src/models/Match");
const Ball = require("../src/models/Ball");
const User = require("../src/models/User");
const matchService = require("../src/services/matchService");
const { MatchSimulator } = require("../src/services/simulatorService");
const { MatchWebSocketServer } = require("../src/services/webSocketService");
const {
  createInitialState, AUSTRALIA_BATTING, INDIA_BATTING, INDIA_BOWLERS, AUSTRALIA_BOWLERS
} = require("../src/services/scoringService");
const { signToken } = require("../src/utils/jwt");

// Random rolls that select each outcome in scoringService.applyDelivery.
const ROLL = {
  wide: 0.01, noball: 0.06, dot: 0.2, one: 0.35, two: 0.5, three: 0.63,
  four: 0.7, six: 0.8, bowled: 0.9, caught: 0.95
};

const app = createApp();
app.locals.matchRuntime = new MatchSimulator(null, { enabled: false });

async function createMatch(matchId, overrides = {}) {
  return Match.create({ ...createInitialState(matchId, 1), ...overrides });
}

async function deliver(matchId, ...outcomes) {
  const deliveries = [];
  for (const outcome of outcomes) {
    if (!(outcome in ROLL)) throw new Error(`Unknown outcome ${outcome}`);
    deliveries.push(await matchService.generateDelivery(matchId, () => ROLL[outcome]));
  }
  return deliveries;
}

function ball(matchId, seq, values) {
  return {
    matchId, seq, innings: 1, matchCycle: 1, over: 0, ball: seq,
    runs: 0, extras: 0, extraType: "none", isLegal: true, wicket: false, bowlerWicket: false,
    dismissalType: "none", scoreAfterBall: { runs: 0, wickets: 0, legalBalls: seq },
    ...values
  };
}

beforeAll(async () => {
  try {
    // MongoDB driver 7 loads `os` with a dynamic import(), which Jest's VM sandbox
    // rejects; the driver then sends an empty handshake. Supplying `os` avoids it.
    await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      runtimeAdapters: { os: require("os") }
    });
  } catch (error) {
    throw new Error(`MongoDB is required for integration tests (${process.env.MONGODB_URI}): ${error.message}`);
  }
  await Promise.all([Match.init(), Ball.init(), User.init()]);
});

afterAll(async () => {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe("invalid match IDs", () => {
  test.each([
    "/api/matches/no-such-match",
    "/api/matches/no-such-match/scorecard",
    "/api/matches/no-such-match/analytics",
    "/api/matches/no-such-match/commentary",
    "/api/matches/no-such-match/balls?since=0"
  ])("GET %s returns 404", async (path) => {
    const response = await request(app).get(path);
    expect(response.status).toBe(404);
    expect(response.body.message).toBe("Match not found.");
  });

  test("replay rejects a negative sequence", async () => {
    await createMatch("since-check");
    const response = await request(app).get("/api/matches/since-check/balls?since=-1");
    expect(response.status).toBe(400);
  });
});

describe("empty innings", () => {
  beforeAll(() => createMatch("empty"));

  test("scorecard has a scoreboard and no innings", async () => {
    const response = await request(app).get("/api/matches/empty/scorecard");
    expect(response.status).toBe(200);
    expect(response.body.innings).toEqual([]);
    expect(response.body.scoreboard).toMatchObject({ runs: 0, wickets: 0, overs: "0.0", battingTeam: "India" });
  });

  test("analytics has no innings", async () => {
    const response = await request(app).get("/api/matches/empty/analytics");
    expect(response.status).toBe(200);
    expect(response.body.innings).toEqual([]);
  });

  test("commentary is empty with no cursor", async () => {
    const response = await request(app).get("/api/matches/empty/commentary");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deliveries: [], nextCursor: null });
  });
});

describe("scorecard and analytics statistics", () => {
  // Over 1 (Starc): 4, dot, 1, wide, 6, bowled, no-ball, 2. Over 2 (Cummins): 1.
  let deliveries;
  beforeAll(async () => {
    await createMatch("stats");
    deliveries = await deliver("stats", "four", "dot", "one", "wide", "six", "bowled", "noball", "two", "one");
  });

  test("deliveries carry the right over, ball and bowler", () => {
    expect(deliveries.map((d) => `${d.over}.${d.ball}`)).toEqual(
      ["0.1", "0.2", "0.3", "0.4", "0.4", "0.5", "0.6", "0.6", "1.1"]
    );
    // The sixth legal ball belongs to the bowler who bowled the over.
    expect(deliveries[7].bowler).toBe("Mitchell Starc");
    expect(deliveries[8].bowler).toBe("Pat Cummins");
    expect(deliveries.map((d) => d.batsman)).toEqual([
      "Rohit Sharma", "Rohit Sharma", "Rohit Sharma", "Yashasvi Jaiswal", "Yashasvi Jaiswal",
      "Yashasvi Jaiswal", "Suryakumar Yadav", "Suryakumar Yadav", "Rohit Sharma"
    ]);
  });

  test("scorecard batting, bowling, extras and fall of wickets", async () => {
    const response = await request(app).get("/api/matches/stats/scorecard");
    expect(response.status).toBe(200);
    expect(response.body.innings).toHaveLength(1);
    const [innings] = response.body.innings;
    expect(innings).toMatchObject({
      inningsIdentifier: 1, team: "India", runs: 16, wickets: 1, overs: "1.1", extras: 2,
      extrasBreakdown: { wide: 1, noball: 1, bye: 0, legbye: 0 },
      fallOfWickets: [{ runs: 12, wickets: 1, over: "0.5" }]
    });

    const batting = Object.fromEntries(innings.batting.map((b) => [b.name, b]));
    expect(innings.batting.map((b) => b.name)).toEqual(["Rohit Sharma", "Yashasvi Jaiswal", "Suryakumar Yadav"]);
    expect(batting["Rohit Sharma"]).toMatchObject({ runs: 6, balls: 4, fours: 1, sixes: 0, notOut: true, strikeRate: "150.00" });
    // Faced the six and the wicket ball; the wide is not a ball faced.
    expect(batting["Yashasvi Jaiswal"]).toMatchObject({ runs: 6, balls: 2, sixes: 1, notOut: false, dismissed: "bowled", strikeRate: "300.00" });
    // The no-ball counts as a ball faced; the wide does not.
    expect(batting["Suryakumar Yadav"]).toMatchObject({ runs: 2, balls: 2, notOut: true, strikeRate: "100.00" });
    expect(innings.yetToBat).toEqual(INDIA_BATTING.slice(3));

    const bowling = Object.fromEntries(innings.bowling.map((b) => [b.name, b]));
    expect(bowling["Mitchell Starc"]).toMatchObject({ overs: "1.0", legalBalls: 6, runs: 15, wickets: 1, wides: 1, noBalls: 1, economy: "15.00" });
    expect(bowling["Pat Cummins"]).toMatchObject({ overs: "0.1", legalBalls: 1, runs: 1, wickets: 0, economy: "6.00" });
  });

  test("analytics progression, runs per over, breakdown and stats", async () => {
    const response = await request(app).get("/api/matches/stats/analytics");
    expect(response.status).toBe(200);
    const [innings] = response.body.innings;
    expect(innings.progression.map((p) => p.runs)).toEqual([4, 4, 5, 6, 12, 12, 13, 15, 16]);
    expect(innings.progression[5].wicket).toBe(12);
    expect(innings.runsPerOver).toEqual([
      { over: 1, runs: 15, wickets: 1, extras: 2 },
      { over: 2, runs: 1, wickets: 0, extras: 0 }
    ]);
    expect(innings.breakdown).toEqual({ dot: 2, single: 2, double: 1, triple: 0, four: 1, six: 1, extras: 2 });
    expect(innings.stats).toEqual({
      boundaries: 2, extras: 2, dotBallPercentage: "28.6", highestPartnership: 12,
      bestScoringOver: 15, totalLegalDeliveries: 7
    });
  });

  test("an extra before the first legal ball has a valid label", async () => {
    await createMatch("opening-wide");
    await deliver("opening-wide", "wide", "dot");
    const response = await request(app).get("/api/matches/opening-wide/analytics");
    expect(response.body.innings[0].progression.map((p) => p.label)).toEqual(["0.0", "0.1"]);
  });
});

describe("bowler wickets versus run-outs", () => {
  beforeAll(async () => {
    await createMatch("dismissals");
    await Ball.create([
      ball("dismissals", 1, { batsman: "Rohit Sharma", bowler: "Mitchell Starc", runs: 1, wicket: true, dismissalType: "runout" }),
      ball("dismissals", 2, { batsman: "Suryakumar Yadav", bowler: "Mitchell Starc", runs: 1, extras: 1, extraType: "legbye" }),
      ball("dismissals", 3, { batsman: "Suryakumar Yadav", bowler: "Mitchell Starc", wicket: true, bowlerWicket: true, dismissalType: "caught" })
    ]);
  });

  test("run-outs dismiss the batter without crediting the bowler", async () => {
    const response = await request(app).get("/api/matches/dismissals/scorecard");
    const [innings] = response.body.innings;
    const batting = Object.fromEntries(innings.batting.map((b) => [b.name, b]));
    expect(batting["Rohit Sharma"]).toMatchObject({ dismissed: "run out", notOut: false, runs: 1 });
    expect(batting["Suryakumar Yadav"]).toMatchObject({ dismissed: "caught", notOut: false, runs: 0, balls: 2 });
    expect(innings.wickets).toBe(2);
    // Only the catch counts for the bowler, and leg byes are not charged to him.
    expect(innings.bowling[0]).toMatchObject({ name: "Mitchell Starc", wickets: 1, runs: 1 });
    expect(innings.extrasBreakdown.legbye).toBe(1);
  });

  test("simulated bowled and caught dismissals are bowler wickets", async () => {
    await createMatch("sim-dismissals");
    const [bowled, caught] = await deliver("sim-dismissals", "bowled", "caught");
    expect(bowled).toMatchObject({ wicket: true, dismissalType: "bowled", bowlerWicket: true });
    expect(caught).toMatchObject({ wicket: true, dismissalType: "caught", bowlerWicket: true });
  });
});

describe("commentary", () => {
  beforeAll(async () => {
    await createMatch("commentary");
    const outcomes = [];
    for (let i = 0; i < 25; i += 1) outcomes.push(i % 2 ? "one" : "dot");
    await deliver("commentary", ...outcomes);
    await createMatch("filters");
    await deliver("filters", "four", "dot", "six", "wide", "one", "bowled", "noball", "dot");
  });

  test("returns newest deliveries first", async () => {
    const response = await request(app).get("/api/matches/commentary/commentary?limit=5");
    expect(response.status).toBe(200);
    expect(response.body.deliveries.map((d) => d.seq)).toEqual([25, 24, 23, 22, 21]);
    expect(response.body.nextCursor).toBe(21);
  });

  test("cursor pagination covers every delivery once and ends with a null cursor", async () => {
    const seen = [];
    const cursors = [];
    let cursor = 0;
    for (let page = 0; page < 10; page += 1) {
      const response = await request(app).get(`/api/matches/commentary/commentary?limit=10${cursor ? `&cursor=${cursor}` : ""}`);
      seen.push(...response.body.deliveries.map((d) => d.seq));
      cursors.push(response.body.nextCursor);
      cursor = response.body.nextCursor;
      if (!cursor) break;
    }
    expect(cursors).toEqual([16, 6, null]);
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => 25 - i));
  });

  test("a full final page still ends with a null cursor on the next request", async () => {
    const first = await request(app).get("/api/matches/commentary/commentary?limit=5&cursor=6");
    expect(first.body.deliveries.map((d) => d.seq)).toEqual([5, 4, 3, 2, 1]);
    const last = await request(app).get(`/api/matches/commentary/commentary?limit=5&cursor=${first.body.nextCursor}`);
    expect(last.body).toEqual({ deliveries: [], nextCursor: null });
  });

  test("limit is clamped to 1..100 and invalid values fall back to 20", async () => {
    const big = await request(app).get("/api/matches/commentary/commentary?limit=500");
    expect(big.body.deliveries).toHaveLength(25);
    const invalid = await request(app).get("/api/matches/commentary/commentary?limit=abc");
    expect(invalid.body.deliveries).toHaveLength(20);
    const negative = await request(app).get("/api/matches/commentary/commentary?limit=-5");
    expect(negative.body.deliveries).toHaveLength(1);
  });

  test.each([
    ["boundaries", [3, 1]],
    ["wickets", [6]],
    ["extras", [7, 4]],
    ["all", [8, 7, 6, 5, 4, 3, 2, 1]],
    ["unknown", [8, 7, 6, 5, 4, 3, 2, 1]]
  ])("filter=%s", async (filter, expected) => {
    const response = await request(app).get(`/api/matches/filters/commentary?filter=${filter}`);
    expect(response.status).toBe(200);
    expect(response.body.deliveries.map((d) => d.seq)).toEqual(expected);
  });

  test("filters combine with pagination", async () => {
    const page = await request(app).get("/api/matches/filters/commentary?filter=boundaries&limit=1");
    expect(page.body.deliveries.map((d) => d.seq)).toEqual([3]);
    const next = await request(app).get(`/api/matches/filters/commentary?filter=boundaries&limit=1&cursor=${page.body.nextCursor}`);
    expect(next.body.deliveries.map((d) => d.seq)).toEqual([1]);
  });
});

describe("innings transitions", () => {
  test("first innings ending on 120 legal balls starts the chase", async () => {
    await createMatch("overs-up", { legalBalls: 119, inningsRuns: 150 });
    const [last] = await deliver("overs-up", "one");
    expect(last).toMatchObject({ innings: 1, over: 19, ball: 6 });
    const stored = await Ball.findOne({ matchId: "overs-up", seq: last.seq }).lean();
    // The stored score is the score after this ball, not the reset second innings.
    expect(stored.scoreAfterBall).toEqual({ runs: 151, wickets: 0, legalBalls: 120 });

    const match = await Match.findOne({ matchId: "overs-up" }).lean();
    expect(match).toMatchObject({
      currentInnings: 2, inningsIdentifier: 2, target: 152, battingTeam: "Australia",
      bowlingTeam: "India", striker: "David Warner", currentBowler: "Jasprit Bumrah", legalBalls: 0
    });

    const [first] = await deliver("overs-up", "dot");
    expect(first).toMatchObject({ innings: 2, over: 0, ball: 1, batsman: "David Warner", bowler: "Jasprit Bumrah" });
    const scorecard = await request(app).get("/api/matches/overs-up/scorecard");
    expect(scorecard.body.innings.map((i) => [i.inningsIdentifier, i.team])).toEqual([[1, "India"], [2, "Australia"]]);
  });

  test("ten wickets end the innings and the simulator keeps going", async () => {
    await createMatch("all-out");
    const outcomes = Array(10).fill("bowled");
    const deliveries = await deliver("all-out", ...outcomes);
    // Ten different batters are dismissed; the non-striker faces after the over ends.
    const batters = deliveries.map((d) => d.batsman);
    expect(new Set(batters).size).toBe(10);
    expect(batters.every((name) => INDIA_BATTING.includes(name))).toBe(true);
    expect(batters[6]).toBe("Yashasvi Jaiswal");
    expect(deliveries.every((d) => d.innings === 1)).toBe(true);
    const stored = await Ball.findOne({ matchId: "all-out", seq: 10 }).lean();
    expect(stored.scoreAfterBall).toEqual({ runs: 0, wickets: 10, legalBalls: 10 });

    const match = await Match.findOne({ matchId: "all-out" }).lean();
    expect(match).toMatchObject({ currentInnings: 2, target: 1, battingTeam: "Australia" });
    const [next] = await deliver("all-out", "dot");
    expect(next).toMatchObject({ innings: 2, batsman: "David Warner" });
  });

  test("a stalled match stored with an eight-player batting order is repaired", async () => {
    await createMatch("demo", {
      battingOrder: INDIA_BATTING.slice(0, 8), inningsWickets: 7, legalBalls: 30,
      striker: "", strikerIndex: 7, nonStriker: "Rohit Sharma", nonStrikerIndex: 0, nextBatterIndex: 8
    });
    const repaired = await matchService.initializeDemoMatch();
    expect(repaired.battingOrder).toEqual(INDIA_BATTING);
    expect(repaired).toMatchObject({ striker: "Jasprit Bumrah", strikerIndex: 8, nextBatterIndex: 9 });
    const [next] = await deliver("demo", "dot");
    expect(next.batsman).toBe("Jasprit Bumrah");
  });
});

describe("match cycle transitions", () => {
  const chaseState = {
    currentInnings: 2, inningsIdentifier: 2, target: 10, inningsRuns: 8, legalBalls: 30,
    battingTeam: "Australia", bowlingTeam: "India", battingOrder: AUSTRALIA_BATTING, bowlers: INDIA_BOWLERS,
    striker: "David Warner", nonStriker: "Travis Head", currentBowler: "Jasprit Bumrah"
  };

  test("a successful chase completes the match and starts the next cycle", async () => {
    await createMatch("cycle", chaseState);
    const [winning] = await deliver("cycle", "four");
    expect(winning).toMatchObject({ innings: 2, matchCycle: 1, bowler: "Jasprit Bumrah" });
    const stored = await Ball.findOne({ matchId: "cycle", seq: winning.seq }).lean();
    expect(stored.scoreAfterBall).toEqual({ runs: 12, wickets: 0, legalBalls: 31 });

    const match = await Match.findOne({ matchId: "cycle" }).lean();
    expect(match).toMatchObject({
      matchCycle: 2, currentInnings: 1, inningsIdentifier: 3, status: "live", result: "Australia won",
      battingTeam: "India", bowlingTeam: "Australia", target: null, inningsRuns: 0, legalBalls: 0,
      striker: "Rohit Sharma", currentBowler: AUSTRALIA_BOWLERS[0]
    });

    const [opening] = await deliver("cycle", "one");
    expect(opening).toMatchObject({ innings: 3, matchCycle: 2, batsman: "Rohit Sharma" });

    // Scorecard and analytics show only the current cycle.
    const scorecard = await request(app).get("/api/matches/cycle/scorecard");
    expect(scorecard.body.matchCycle).toBe(2);
    expect(scorecard.body.innings.map((i) => [i.inningsIdentifier, i.team, i.runs])).toEqual([[3, "India", 1]]);
    const analytics = await request(app).get("/api/matches/cycle/analytics");
    expect(analytics.body.innings.map((i) => i.inningsIdentifier)).toEqual([3]);

    const previous = await request(app).get("/api/matches/cycle/commentary?matchCycle=1");
    expect(previous.body.deliveries.map((d) => d.matchCycle)).toEqual([1]);
    const current = await request(app).get("/api/matches/cycle/commentary?matchCycle=2");
    expect(current.body.deliveries.map((d) => d.matchCycle)).toEqual([2]);
  });

  test("a failed chase is won by the bowling side", async () => {
    await createMatch("defended", { ...chaseState, legalBalls: 119, inningsRuns: 3 });
    await deliver("defended", "dot");
    const match = await Match.findOne({ matchId: "defended" }).lean();
    expect(match).toMatchObject({ matchCycle: 2, result: "India won", currentInnings: 1 });
  });
});

describe("admin-only endpoints", () => {
  let fanToken;
  let adminToken;
  beforeAll(async () => {
    await createMatch("admin");
    const [fan, admin] = await User.create([
      { name: "Fan", email: "fan@example.test", passwordHash: "unused", role: "fan" },
      { name: "Admin", email: "admin@example.test", passwordHash: "unused", role: "admin" }
    ]);
    fanToken = signToken(fan.id, process.env.JWT_SECRET, "1h");
    adminToken = signToken(admin.id, process.env.JWT_SECRET, "1h");
  });

  test("rejects requests without a token", async () => {
    const response = await request(app).post("/api/matches/admin/simulate");
    expect(response.status).toBe(401);
  });

  test("rejects fan accounts and records no delivery", async () => {
    const response = await request(app).post("/api/matches/admin/simulate").set("Authorization", `Bearer ${fanToken}`);
    expect(response.status).toBe(403);
    expect(await Ball.countDocuments({ matchId: "admin" })).toBe(0);
  });

  test("allows admins", async () => {
    const response = await request(app).post("/api/matches/admin/simulate").set("Authorization", `Bearer ${adminToken}`);
    expect(response.status).toBe(201);
    expect(response.body.delivery).toMatchObject({ type: "ball", seq: 1, matchId: "admin" });
    expect(await Ball.countDocuments({ matchId: "admin" })).toBe(1);
  });

  test("returns 404 to admins for unknown matches", async () => {
    const response = await request(app).post("/api/matches/no-such-match/simulate").set("Authorization", `Bearer ${adminToken}`);
    expect(response.status).toBe(404);
  });
});

describe("authentication against MongoDB", () => {
  test("signup creates a fan, login and me return the profile", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      name: "Integration Fan", email: "Integration@Example.test", password: "correct-horse-battery", role: "admin"
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user).toMatchObject({ email: "integration@example.test", role: "fan" });
    expect(signup.body.user.passwordHash).toBeUndefined();

    const duplicate = await request(app).post("/api/auth/signup").send({
      name: "Again", email: "integration@example.test", password: "correct-horse-battery"
    });
    expect(duplicate.status).toBe(409);

    const badLogin = await request(app).post("/api/auth/login").send({ email: "integration@example.test", password: "wrong-password-here" });
    expect(badLogin.status).toBe(401);

    const login = await request(app).post("/api/auth/login").send({ email: "integration@example.test", password: "correct-horse-battery" });
    expect(login.status).toBe(200);
    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${login.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ name: "Integration Fan", role: "fan" });
  });
});

describe("WebSocket replay with MongoDB", () => {
  test("replays missed deliveries after a reconnect without gaps or duplicates", async () => {
    await createMatch("ws-replay");
    const httpServer = http.createServer();
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const socketServer = new MatchWebSocketServer(httpServer);
    const url = (since) => `ws://127.0.0.1:${httpServer.address().port}/ws?matchId=ws-replay&since=${since}`;

    function collect(since, count) {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(url(since));
        const seqs = [];
        const timer = setTimeout(() => reject(new Error(`Only received ${seqs.join(",")}`)), 5000);
        ws.on("message", (raw) => {
          seqs.push(JSON.parse(raw.toString()).seq);
          if (seqs.length === count) { clearTimeout(timer); resolve({ ws, seqs }); }
        });
        ws.on("error", reject);
      });
    }

    try {
      await deliver("ws-replay", "dot", "one", "two", "four", "dot");
      const firstClient = collect(2, 4);
      // Wait for the replay of 3..5, then broadcast a live delivery.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const [live] = await deliver("ws-replay", "six");
      await socketServer.broadcast(live);
      const first = await firstClient;
      expect(first.seqs).toEqual([3, 4, 5, 6]);
      first.ws.close();

      // Deliveries 7 and 8 happen while the client is disconnected.
      for (const missed of await deliver("ws-replay", "one", "dot")) await socketServer.broadcast(missed);
      const second = await collect(6, 2);
      expect(second.seqs).toEqual([7, 8]);
      second.ws.close();
    } finally {
      socketServer.close();
      socketServer.wss.close();
      await new Promise((resolve) => httpServer.close(resolve));
    }
  });
});
