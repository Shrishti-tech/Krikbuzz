const http = require("http");
const WebSocket = require("ws");

jest.mock("../src/services/matchService", () => ({
  getMatch: jest.fn(async (matchId) => matchId === "demo"
    ? { matchId: "demo", currentSeq: 200 }
    : null),
  getBalls: jest.fn(async (matchId, since) => {
    const balls = [];
    if (since === 0) return balls;
    for (let seq = since + 1; seq <= 200; seq += 1) {
      balls.push({
        seq,
        matchId: "demo",
        innings: 1,
        matchCycle: 1,
        over: Math.floor((seq - 1) / 6),
        ball: ((seq - 1) % 6) + 1,
        batsman: "Rohit Sharma",
        bowler: "Mitchell Starc",
        runs: seq % 6,
        extras: 0,
        wicket: false,
        isLegal: true,
        scoreAfterBall: { runs: seq, wickets: 0, legalBalls: seq }
      });
    }
    return balls;
  }),
  // The mocked deliveries predate the event journal, so they have no journal position.
  getBallEventSeq: jest.fn(async () => null),
  buildScoreboard: jest.fn()
}));

const { MatchWebSocketServer } = require("../src/services/webSocketService");

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

describe("native WebSocket 50-client load", () => {
  test("delivers ordered deliveries and reconnect replay without duplicates", async () => {
    const httpServer = http.createServer();
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = httpServer.address().port;
    const socketServer = new MatchWebSocketServer(httpServer);

    const sockets = [];
    for (let i = 0; i < 50; i += 1) {
      sockets.push(await connect(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`));
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
    const received = new Map(sockets.map((ws, index) => [index, []]));
    const latencies = [];
    sockets.forEach((ws, index) => {
      ws.on("message", (raw) => {
        const delivery = JSON.parse(raw.toString());
        latencies.push(Date.now() - delivery.sentAt);
        received.get(index).push(delivery.seq);
      });
    });

    for (let seq = 101; seq <= 130; seq += 1) {
      await socketServer.broadcast({
        type: "ball",
        seq,
        matchId: "demo",
        innings: 2,
        over: Math.floor((seq - 1) / 6),
        ball: ((seq - 1) % 6) + 1,
        batsman: "David Warner",
        bowler: "Jasprit Bumrah",
        runs: seq % 6,
        extras: 0,
        wicket: false,
        isLegal: true,
        sentAt: Date.now()
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));

    const missing = [];
    const duplicates = [];
    received.forEach((seqs) => {
      const counts = new Map();
      seqs.forEach((seq) => counts.set(seq, (counts.get(seq) || 0) + 1));
      for (let seq = 101; seq <= 130; seq += 1) if (!counts.has(seq)) missing.push(seq);
      counts.forEach((count) => { if (count > 1) duplicates.push(count); });
    });

    const replayed = [];
    const reconnect = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=125`);
    reconnect.on("message", (raw) => replayed.push(JSON.parse(raw.toString()).seq));
    await new Promise((resolve, reject) => {
      reconnect.once("open", resolve);
      reconnect.once("error", reject);
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    await socketServer.broadcast({
      type: "ball",
      seq: 131,
      matchId: "demo",
      innings: 2,
      over: 21,
      ball: 5,
      batsman: "David Warner",
      bowler: "Jasprit Bumrah",
      runs: 4,
      extras: 0,
      wicket: false,
      isLegal: true,
      sentAt: Date.now()
    });
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(missing).toHaveLength(0);
    expect(duplicates).toHaveLength(0);
    expect(replayed).toEqual(expect.arrayContaining([126, 127, 128, 129, 130, 131]));
    expect(new Set(replayed).size).toBe(replayed.length);

    const deliveryCounts = [...received.values()].map((seqs) => seqs.length);
    const averageLatency = latencies.length
      ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
      : 0;
    console.log(JSON.stringify({
      successfulConnections: sockets.length,
      deliveriesReceivedPerClient: deliveryCounts,
      missingDeliveries: missing.length,
      duplicateDeliveries: duplicates.length,
      averageDeliveryLatencyMs: averageLatency,
      reconnectionSuccessful: replayed.includes(131)
    }));

    reconnect.close();
    sockets.forEach((ws) => ws.close());
    socketServer.close();
    socketServer.wss.close();
    await new Promise((resolve) => httpServer.close(resolve));
  }, 10000);
});
