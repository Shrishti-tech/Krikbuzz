// 50-client WebSocket load test with prediction settlement and fan chat running at
// the same time as the simulator. Uses a real MongoDB (throwaway database) and the
// real app, WebSocket server and simulator. The simulator runs every 250 ms (12x
// the production 3 s interval) to stress delivery latency.
const testDatabase = `krikbuzz-test-load-${process.pid}-${Date.now()}`;
process.env.PORT = "5000";
process.env.CLIENT_ORIGIN = "http://localhost:5173";
process.env.MONGODB_URI = process.env.MONGODB_TEST_URI || `mongodb://127.0.0.1:27017/${testDatabase}`;
process.env.JWT_SECRET = "integration-test-secret-that-is-long-enough";
process.env.JWT_EXPIRES_IN = "1h";
process.env.AI_ENABLED = "true";
process.env.AI_CHAT_MODERATION_ENABLED = "true";
process.env.AI_COMMENTARY_ENABLED = "false";

const http = require("http");
const mongoose = require("mongoose");
const WebSocket = require("ws");
const { createApp } = require("../src/app");
const Match = require("../src/models/Match");
const Ball = require("../src/models/Ball");
const User = require("../src/models/User");
const Prediction = require("../src/models/Prediction");
const ChatMessage = require("../src/models/ChatMessage");
const { MatchSimulator } = require("../src/services/simulatorService");
const { MatchWebSocketServer } = require("../src/services/webSocketService");
const { createInitialState } = require("../src/services/scoringService");
const { signToken } = require("../src/utils/jwt");
const { aiService } = require("../src/services/aiService");

const CLIENTS = 50;
const FANS = 10;
const RUN_MS = 12_000;
const INTERVAL_MS = 250;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
jest.spyOn(aiService, "isConfigured").mockReturnValue(true);
const aiModerationMock = jest.spyOn(aiService, "completeJson").mockImplementation(async (task, request) => {
  // An innings can end inside the 12 s window depending on the simulated deliveries; answer its
  // summary with a grounded, number-free stub so it is not reported as an AI fallback error.
  if (task === "summary") {
    const ids = Object.keys(JSON.parse(request.user)).slice(0, 3);
    return { summary: "The innings is complete.", highlights: ids.map((factId) => ({ text: "Key moment of the innings.", factId })) };
  }
  if (task !== "moderation") throw new Error(`Unexpected AI load-test task: ${task}`);
  return { allowed: true, reason: null };
});

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000, runtimeAdapters: { os: require("os") } });
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), ChatMessage.init()]);
});

afterAll(async () => {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  jest.restoreAllMocks();
});

test("50 clients receive every delivery within one second while chat and predictions run", async () => {
  await Match.create(createInitialState("demo", 1));
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/api/matches/demo`;
  const socketServer = new MatchWebSocketServer(server);
  app.locals.webSocketServer = socketServer;

  // Record when each ball broadcast starts, to measure delivery latency.
  const sentAt = new Map();
  const originalBroadcast = socketServer.broadcast.bind(socketServer);
  socketServer.broadcast = (event) => {
    if (event.type === "ball" && !sentAt.has(event.seq)) sentAt.set(event.seq, Date.now());
    return originalBroadcast(event);
  };
  const errors = [];
  const errorSpy = jest.spyOn(console, "error").mockImplementation((...args) => errors.push(args.join(" ")));

  const simulator = new MatchSimulator(socketServer, { intervalMs: INTERVAL_MS });
  app.locals.matchRuntime = simulator;
  let ticks = 0;
  const originalTick = simulator.tick.bind(simulator);
  simulator.tick = () => { ticks += 1; return originalTick(); };

  const fans = [];
  for (let i = 0; i < FANS; i += 1) {
    const user = await User.create({ name: `Load Fan ${i}`, email: `load${i}@example.test`, passwordHash: "unused" });
    fans.push({ token: signToken(String(user._id), process.env.JWT_SECRET, "1h"), predicted: new Set() });
  }

  const latencies = [];
  const replayed = [];
  const clients = [];
  function openClient(index, since) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`);
      const client = clients[index] || { seqs: [], chat: 0, settled: 0, leaderboard: 0, windows: 0 };
      clients[index] = client;
      const connectedAt = Date.now();
      client.ws = ws;
      ws.on("message", (raw) => {
        const event = JSON.parse(raw.toString());
        if (event.type === "ball") {
          client.seqs.push(event.seq);
          // Live latency only: balls broadcast before this connection are replays.
          if (sentAt.has(event.seq) && sentAt.get(event.seq) >= connectedAt) latencies.push(Date.now() - sentAt.get(event.seq));
          else if (sentAt.has(event.seq)) replayed.push(event.seq);
        } else if (event.type === "chat_message") client.chat += 1;
        else if (event.type === "prediction_settled") client.settled += 1;
        else if (event.type === "leaderboard_update") client.leaderboard += 1;
        else if (event.type === "prediction_window") client.windows += 1;
      });
      ws.once("open", () => resolve(client));
      ws.once("error", reject);
    });
  }

  for (let i = 0; i < CLIENTS; i += 1) await openClient(i, 0);
  const connected = clients.filter((c) => c.ws.readyState === WebSocket.OPEN).length;
  await simulator.start();
  const startedAt = Date.now();
  let running = true;

  const chatResults = { 201: 0, 429: 0, other: 0 };
  const predictionResults = { 201: 0, 409: 0, 400: 0, other: 0 };
  const post = (url, fan, body) => fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${fan.token}` }, body: JSON.stringify(body)
  });

  const chatLoop = (async () => {
    let n = 0;
    while (running) {
      await Promise.all(fans.map(async (fan, i) => {
        const response = await post(`${base}/chat`, fan, { text: `load message ${i}-${n}` });
        chatResults[response.status] = (chatResults[response.status] || 0) + 1;
      }));
      n += 1;
      await sleep(1200);
    }
  })();

  const predictionLoop = (async () => {
    while (running) {
      const window = await (await fetch(`${base}/predictions/status`)).json();
      if (window.open) {
        await Promise.all(fans.map(async (fan, i) => {
          const key = `${window.matchCycle}:${window.innings}:${window.targetOver}`;
          if (fan.predicted.has(key)) return;
          const response = await post(`${base}/predictions`, fan, {
            innings: window.innings, over: window.targetOver, bucket: ["0-5", "6-10", "11+"][i % 3]
          });
          if (response.status === 201) fan.predicted.add(key);
          predictionResults[response.status] = (predictionResults[response.status] || 0) + 1;
        }));
      }
      await sleep(150);
    }
  })();

  // Client 0 drops out for two seconds mid-run, then reconnects from its last seq.
  await sleep(4000);
  const dropped = clients[0];
  dropped.ws.close();
  await sleep(2000);
  const lastSeen = dropped.seqs[dropped.seqs.length - 1] || 0;
  await openClient(0, lastSeen);

  await sleep(Math.max(0, RUN_MS - (Date.now() - startedAt)));
  running = false;
  simulator.stop();
  await Promise.all([chatLoop, predictionLoop]);
  await sleep(800);

  const finalSeq = (await Match.findOne({ matchId: "demo" }).lean()).currentSeq;
  const storedSeqs = (await Ball.find({ matchId: "demo" }).sort({ seq: 1 }).lean()).map((b) => b.seq);
  let missing = 0;
  let duplicates = 0;
  for (const client of clients) {
    const counts = new Map();
    for (const seq of client.seqs) counts.set(seq, (counts.get(seq) || 0) + 1);
    for (let seq = 1; seq <= finalSeq; seq += 1) if (!counts.has(seq)) missing += 1;
    for (const count of counts.values()) if (count > 1) duplicates += count - 1;
  }
  const reconnected = clients[0].seqs;
  const reconnectionSuccessful = reconnected.length === finalSeq && new Set(reconnected).size === finalSeq;

  const settledPredictions = await Prediction.countDocuments({ matchId: "demo", status: "settled" });
  const metrics = {
    successfulConnections: connected,
    runSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    simulatorTicks: ticks,
    deliveriesGenerated: finalSeq,
    deliveriesPerClientMin: Math.min(...clients.map((c) => c.seqs.length)),
    missingDeliveries: missing,
    duplicateDeliveries: duplicates,
    latencySamples: latencies.length,
    averageDeliveryLatencyMs: Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1)),
    p95DeliveryLatencyMs: percentile(latencies, 95),
    maxDeliveryLatencyMs: Math.max(...latencies),
    reconnectionSuccessful,
    replayedToReconnectedClient: replayed.length,
    chatPosts: chatResults,
    chatEventsPerClientMin: Math.min(...clients.slice(1).map((c) => c.chat)),
    predictionPosts: predictionResults,
    predictionsSettled: settledPredictions,
    settlementEventsPerClientMin: Math.min(...clients.slice(1).map((c) => c.settled)),
    leaderboardEventsPerClientMin: Math.min(...clients.slice(1).map((c) => c.leaderboard)),
    serverErrors: errors.length
  };
  console.log(JSON.stringify(metrics));

  clients.forEach((c) => c.ws.close());
  socketServer.close();
  socketServer.wss.close();
  await new Promise((resolve) => server.close(resolve));
  errorSpy.mockRestore();

  expect(connected).toBe(CLIENTS);
  expect(storedSeqs).toEqual(Array.from({ length: finalSeq }, (_, i) => i + 1));
  // The simulator kept producing: most ticks became deliveries (a tick is skipped
  // only while the previous delivery is still being written).
  expect(finalSeq).toBeGreaterThanOrEqual(Math.floor(ticks * 0.8));
  expect(missing).toBe(0);
  expect(duplicates).toBe(0);
  expect(metrics.maxDeliveryLatencyMs).toBeLessThan(1000);
  expect(reconnectionSuccessful).toBe(true);
  expect(replayed.length).toBeGreaterThan(0);
  expect(chatResults[201]).toBeGreaterThan(0);
  // Every chat post is either accepted or rate limited: no sequence conflicts.
  expect(Object.keys(chatResults).filter((status) => !["201", "429", "other"].includes(status))).toEqual([]);
  expect(metrics.chatEventsPerClientMin).toBe(chatResults[201]);
  expect(predictionResults[201]).toBeGreaterThan(0);
  expect(settledPredictions).toBeGreaterThan(0);
  expect(metrics.settlementEventsPerClientMin).toBeGreaterThan(0);
  expect(aiModerationMock).toHaveBeenCalled();
  expect(errors).toEqual([]);
}, 60_000);
