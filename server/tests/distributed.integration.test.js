// Distributed-runtime safety checks against a real MongoDB server (no Redis required).
// A throwaway database is created per run and dropped afterwards.
const testDatabase = `krikbuzz-test-dist-${process.pid}-${Date.now()}`;
process.env.MONGODB_URI = process.env.MONGODB_TEST_URI || `mongodb://127.0.0.1:27017/${testDatabase}`;
process.env.JWT_SECRET = "integration-test-secret-that-is-long-enough";
process.env.AI_ENABLED = "false";
process.env.AI_CHAT_MODERATION_ENABLED = "false";

const mongoose = require("mongoose");
const Match = require("../src/models/Match");
const Ball = require("../src/models/Ball");
const matchService = require("../src/services/matchService");
const { MatchSimulator } = require("../src/services/simulatorService");
const { MatchWebSocketServer } = require("../src/services/webSocketService");
const { SimulatorLeadership } = require("../src/services/simulatorLeadership");

jest.setTimeout(30000);

beforeAll(async () => {
  // Jest's VM cannot load the driver's dynamic import of "os"; pass it in directly.
  await mongoose.connect(process.env.MONGODB_URI, { runtimeAdapters: { os: require("os") } });
});

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await matchService.initializeDemoMatch();
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const fixedRandom = () => 0.35; // one run, legal delivery

describe("Database fencing of simulator leaders", () => {
  test("a stale leader cannot commit a delivery after a newer leader took the fence", async () => {
    await Match.updateOne({ matchId: "demo" }, { $set: { simulatorFence: 2, simulatorOwner: "new-leader" } });
    const before = await Match.findOne({ matchId: "demo" }).lean();

    await expect(matchService.generateDelivery("demo", fixedRandom, null, { owner: "old-leader", fence: 1 }))
      .rejects.toMatchObject({ code: "STALE_SIMULATOR_LEADER", status: 409 });

    const after = await Match.findOne({ matchId: "demo" }).lean();
    expect(after.currentSeq).toBe(before.currentSeq);
    expect(await Ball.countDocuments({ matchId: "demo" })).toBe(0);

    const delivery = await matchService.generateDelivery("demo", fixedRandom, null, { owner: "new-leader", fence: 2 });
    expect(delivery.seq).toBe(before.currentSeq + 1);
    expect(typeof delivery.generatedAt).toBe("number");
  });
});

describe("Leadership change recovery", () => {
  test("a new leader broadcasts a committed but unbroadcast delivery before generating new ones", async () => {
    await Match.updateOne({ matchId: "demo" }, { $set: { simulatorFence: 1, simulatorOwner: "crashed" } });
    // The previous leader committed this ball and died before journalling or broadcasting it.
    const orphan = await matchService.generateDelivery("demo", fixedRandom, null, { owner: "crashed", fence: 1 });
    expect((await Ball.findOne({ matchId: "demo", seq: orphan.seq }).lean()).eventSeq).toBeNull();

    await Match.updateOne({ matchId: "demo" }, { $set: { simulatorFence: 2, simulatorOwner: "survivor" } });
    const sent = [];
    let eventSeq = 0;
    const bus = {
      webSocketServer: { toBallMessage: MatchWebSocketServer.prototype.toBallMessage },
      async broadcast(event) {
        eventSeq += 1;
        sent.push({ ...event, eventSeq });
        if (event.type === "ball") await Ball.updateOne({ matchId: "demo", seq: event.seq }, { $set: { eventSeq } });
      }
    };
    const leadership = { instanceId: "survivor", fence: 2, isLeader: () => true };
    const simulator = new MatchSimulator(bus, { leadership, enabled: false });

    await simulator.tick();
    await simulator.tick();

    const balls = sent.filter((event) => event.type === "ball").map((event) => event.seq);
    expect(balls).toEqual([orphan.seq, orphan.seq + 1, orphan.seq + 2]);
    // Deliveries from before the event journal existed (no generatedAt) are never re-sent.
    expect(await Ball.countDocuments({ matchId: "demo", eventSeq: null })).toBe(0);
  });
});

describe("Leadership under Redis failure", () => {
  test("renewal errors drop leadership and acquisition errors never grant it", async () => {
    const failingRenew = {
      acquire: jest.fn().mockResolvedValue({ key: "k", token: "t", ttlMs: 5000, lost: false }),
      renew: jest.fn().mockRejectedValue(Object.assign(new Error("Redis down"), { code: "REDIS_LOCK_UNAVAILABLE" })),
      release: jest.fn().mockRejectedValue(new Error("Redis down"))
    };
    const changes = [];
    const leader = new SimulatorLeadership(failingRenew, { instanceId: "a", pollMs: 60000, onChange: (value) => changes.push(value) });
    await leader.start();
    expect(leader.isLeader()).toBe(true);
    await leader.tick();
    expect(leader.isLeader()).toBe(false);
    await leader.stop();
    expect(changes).toEqual([true, false]);
    expect((await Match.findOne({ matchId: "demo" }).lean()).simulatorOwner).toBeNull();

    const unavailable = {
      acquire: jest.fn().mockRejectedValue(Object.assign(new Error("Redis down"), { code: "REDIS_LOCK_UNAVAILABLE" })),
      renew: jest.fn(),
      release: jest.fn()
    };
    const follower = new SimulatorLeadership(unavailable, { instanceId: "b", pollMs: 60000 });
    await follower.start();
    await follower.tick();
    expect(follower.isLeader()).toBe(false);
    expect(follower.status().lastError).toBe("REDIS_LOCK_UNAVAILABLE");
    await follower.stop();
  });
});

describe("Cross-instance event ordering", () => {
  function fakeClient() {
    const sent = [];
    return {
      sent,
      client: {
        ws: { readyState: 1, bufferedAmount: 0, send: (raw) => sent.push(JSON.parse(raw)) },
        matchId: "demo", lastSeq: 0, lastEventSeq: 0, seenEvents: new Set(), replaying: false, liveBuffer: []
      }
    };
  }

  test("an event that arrives after a higher-numbered event from another instance is still delivered once", async () => {
    const server = new MatchWebSocketServer({ on() {} });
    const { client, sent } = fakeClient();
    server.clients.add(client);

    await server.broadcast({ type: "chat_message", matchId: "demo", eventSeq: 2 });
    await server.broadcast({ type: "ball", matchId: "demo", seq: 1, eventSeq: 1 });
    await server.broadcast({ type: "ball", matchId: "demo", seq: 1, eventSeq: 1 });
    await server.broadcast({ type: "chat_message", matchId: "demo", eventSeq: 2 });
    await server.broadcast({ type: "chat_message", matchId: "other", eventSeq: 3 });

    expect(sent.map((event) => event.eventSeq)).toEqual([2, 1]);
    expect(client.lastEventSeq).toBe(2);
    expect(client.seenEvents.size).toBe(0);
  });
});

describe("Distributed authentication limit", () => {
  const request = require("supertest");
  const { createApp } = require("../src/app");

  test("uses the shared Redis limiter, returns 429 with Retry-After, and fails closed", async () => {
    const app = createApp();
    const calls = [];
    app.locals.redisRateLimiter = {
      check: async (scope, identity, options) => {
        calls.push({ scope, options });
        return { allowed: false, retryAfterSeconds: 42 };
      }
    };
    const limited = await request(app).post("/api/auth/login").send({ email: "fan@example.test", password: "irrelevant-password" });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBe("42");
    expect(calls[0]).toEqual({ scope: "auth", options: { limit: 30, windowMs: 900000 } });

    app.locals.redisRateLimiter = { check: async () => { throw Object.assign(new Error("down"), { code: "REDIS_RATE_LIMIT_UNAVAILABLE" }); } };
    const unavailable = await request(app).post("/api/auth/signup").send({ name: "Fan", email: "fan@example.test", password: "irrelevant-password" });
    expect(unavailable.status).toBe(503);
  });
});

describe("Distributed AI job safety", () => {
  const InningsSummary = require("../src/models/InningsSummary");
  const inningsSummaryService = require("../src/services/inningsSummaryService");
  const commentaryService = require("../src/services/commentaryService");

  test("concurrent summary workers persist one summary and late workers cannot overwrite results", async () => {
    await InningsSummary.init();
    await InningsSummary.deleteMany({});
    let last;
    for (let i = 0; i < 6; i++) last = await matchService.generateDelivery("demo", fixedRandom);
    const job = { matchId: "demo", matchCycle: last.matchCycle, innings: last.innings, sourceSeq: last.seq };

    const [one, two] = await Promise.all([
      inningsSummaryService.createForCompletedInnings(job),
      inningsSummaryService.createForCompletedInnings(job)
    ]);
    expect(await InningsSummary.countDocuments({ matchId: "demo" })).toBe(1);
    expect(one.status).toBe("fallback");
    expect(String(one._id)).toBe(String(two._id));
    expect(one.highlights).toHaveLength(3);

    await InningsSummary.updateOne({ _id: one._id }, { $set: { status: "ready", provider: "groq", summary: "Newer AI summary." } });
    const again = await inningsSummaryService.createForCompletedInnings(job);
    expect(again.summary).toBe("Newer AI summary.");

    // Commentary already finalised by another worker is left untouched.
    await Ball.updateOne({ matchId: "demo", seq: last.seq }, { $set: { commentary: "Final AI text.", commentaryStatus: "ready", commentaryProvider: "groq" } });
    await commentaryService.processBall("demo", last.seq, null);
    expect((await Ball.findOne({ matchId: "demo", seq: last.seq }).lean()).commentary).toBe("Final AI text.");
  });
});
