// Two-instance distributed verification for Krikbuzz Live (Phase 6 Part 1).
//
// Starts two real API processes (ports 5101 and 5102) against the configured Redis (REDIS_URL in
// server/.env) and a local MongoDB, with:
//   - an isolated throwaway MongoDB database (krikbuzz-qa-dist-*) that is dropped afterwards,
//   - an isolated Redis key prefix (krikbuzz-qa-*) whose keys are deleted with SCAN + DEL
//     (never FLUSHDB/FLUSHALL),
//   - a local mock Groq provider, so no real AI quota is used.
// It connects 25 WebSocket clients to each instance, exercises chat, predictions, rate limits,
// reconnection and leader failover, then verifies the streams and the persisted data.
//
// Usage (from the repository root): npm run verify:distributed --workspace=server
// Requires ports 5099, 5101 and 5102 to be free and MongoDB on 127.0.0.1:27017
// (override with VERIFY_MONGODB_BASE, e.g. mongodb://127.0.0.1:27017).
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const S = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(S, ".env") });
const WebSocket = require("ws");
const mongoose = require("mongoose");
const { createClient } = require("redis");

const stamp = Date.now();
const PREFIX = `krikbuzz-qa-${stamp}`;
const DB = `krikbuzz-qa-dist-${stamp}`;
const MONGO = `${(process.env.VERIFY_MONGODB_BASE || "mongodb://127.0.0.1:27017").replace(/\/+$/, "")}/${DB}`;
const MOCK_PORT = 5099;
const results = { checks: [], measurements: {}, notes: [] };
const check = (name, ok, detail = "") => { results.checks.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null; };
const stats = (arr) => arr.length ? { n: arr.length, avg: +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1), p95: pct(arr, 95), max: Math.max(...arr) } : { n: 0 };

// ---------- Mock Groq provider ----------
const mock = { byTask: {}, commentarySeqs: {}, summaries: [] };
const mockServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const payload = JSON.parse(body || "{}");
    const system = payload.messages?.[0]?.content || "";
    const user = payload.messages?.[1]?.content || "";
    let task = "other"; let content = {};
    if (/safety classifier/.test(system)) {
      task = "moderation";
      const text = JSON.parse(user).message || "";
      content = /watch your back|worthless/i.test(text) ? { allowed: false, reason: "threatening_content" } : { allowed: true, reason: null };
    } else if (/commentary sentence/.test(system)) {
      task = "commentary";
      // Commentary is requested in batches: [{ seq, facts }, ...] -> { lines: [{ seq, commentary, factIds }] }.
      // A single-delivery request (facts object) is still answered in the single-line format.
      const parsed = JSON.parse(user);
      const batch = Array.isArray(parsed) ? parsed : [{ seq: null, facts: parsed }];
      for (const { facts } of batch) {
        const key = `${facts.delivery.batsman}|${facts.delivery.over}|${facts.delivery.ball}|${facts.score.legalBalls}|${facts.score.runs}`;
        mock.commentarySeqs[key] = (mock.commentarySeqs[key] || 0) + 1;
      }
      const line = (facts) => `Mock: ${facts.delivery.batsman} faces ${facts.delivery.bowler}.`;
      content = Array.isArray(parsed)
        ? { lines: batch.map(({ seq, facts }) => ({ seq, commentary: line(facts), factIds: ["delivery"] })) }
        : { commentary: line(parsed), factIds: ["delivery"] };
    } else if (/Summarize this completed/.test(system)) {
      task = "summary";
      mock.summaries.push(Date.now());
      content = { summary: "Mock innings summary.", highlights: [
        { text: "Top batter highlight.", factId: "top_batter" },
        { text: "Best bowler highlight.", factId: "best_bowler" },
        { text: "Highest over highlight.", factId: "highest_over" }] };
    } else if (/Answer the fan/.test(system)) {
      task = "ask"; content = { answer: "Mock grounded answer.", factIds: ["score"] };
    }
    mock.byTask[task] = (mock.byTask[task] || 0) + 1;
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json", "x-ratelimit-remaining-requests": "100000" });
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }] }));
    }, 150);
  });
});

// ---------- Backend processes ----------
const procs = {};
function startBackend(name, port, instanceId) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      PORT: String(port), INSTANCE_ID: instanceId, MONGODB_URI: MONGO, REDIS_KEY_PREFIX: PREFIX,
      GROQ_API_KEY: "mock-key-not-a-secret", GROQ_API_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      AI_ENABLED: "true", AI_COMMENTARY_ENABLED: "true", AI_CHAT_MODERATION_ENABLED: "true",
      AI_REQUESTS_PER_MINUTE: "0", AI_DAILY_RESERVE: "0"
    };
    const child = spawn(process.execPath, ["src/server.js"], { cwd: S, env, stdio: ["ignore", "pipe", "pipe"] });
    const log = [];
    const onLine = (d) => {
      for (const line of d.toString().split(/\r?\n/).filter(Boolean)) {
        log.push(`${Date.now()} ${line.replace(/\/\/[^\s@/]*@/g, "//***@")}`);
        if (/listening on port/.test(line)) resolve();
      }
    };
    child.stdout.on("data", onLine); child.stderr.on("data", onLine);
    child.on("exit", (code) => { log.push(`${Date.now()} EXIT ${code}`); });
    procs[name] = { child, log, port, instanceId };
    setTimeout(() => reject(new Error(`${name} did not start: ${log.join(" / ")}`)), 40000);
  });
}

const api = (port) => async (method, p, body, token) => {
  const t = Date.now();
  const r = await fetch(`http://localhost:${port}/api${p}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, ms: Date.now() - t, retryAfter: r.headers.get("retry-after") };
};

// ---------- WebSocket client tracker ----------
let clientId = 0;
class Fan {
  constructor(port, side) { this.id = ++clientId; this.port = port; this.side = side; this.events = []; this.balls = []; this.maxEventSeq = 0; this.connects = []; }
  connect(since, sinceEvent = 0) {
    return new Promise((resolve) => {
      const opened = Date.now();
      this.ws = new WebSocket(`ws://localhost:${this.port}/ws?matchId=demo&since=${since}&sinceEvent=${sinceEvent}`);
      this.connects.push({ port: this.port, since, at: opened });
      this.ws.on("message", (raw) => {
        const now = Date.now(); const e = JSON.parse(raw);
        this.events.push({ ...e, _at: now, _port: this.port });
        if (e.eventSeq) this.maxEventSeq = Math.max(this.maxEventSeq, e.eventSeq);
        if (e.type === "ball") this.balls.push({ seq: e.seq, at: now, generatedAt: e.generatedAt, port: this.port, connectedAt: opened });
      });
      this.ws.on("open", () => resolve(Date.now() - opened));
      this.ws.on("close", () => { this.closedAt = Date.now(); });
      this.ws.on("error", () => {});
    });
  }
  lastSeq() { return this.balls.length ? this.balls[this.balls.length - 1].seq : this.connects[0].since; }
  close() { try { this.ws.close(); } catch {} }
}

async function adminStatus(port, token) { return (await api(port)("GET", "/admin/redis/status", null, token)).data; }

(async () => {
  await new Promise((r) => mockServer.listen(MOCK_PORT, "127.0.0.1", r));
  // ---------- 1. Startup ----------
  let t0 = Date.now();
  await startBackend("A", 5101, "qa-A");
  const startA = Date.now() - t0; t0 = Date.now();
  await startBackend("B", 5102, "qa-B");
  const startB = Date.now() - t0;
  check("Both backend instances start", true, `A ${startA} ms, B ${startB} ms`);
  const A = api(5101), B = api(5102);
  check("GET /api/health on both", JSON.stringify((await A("GET", "/health")).data) === '{"status":"ok"}' && JSON.stringify((await B("GET", "/health")).data) === '{"status":"ok"}');

  await mongoose.connect(MONGO);
  const db = mongoose.connection.db;
  const signup = async (callApi, name) => {
    const email = `${name.toLowerCase().replace(/\s/g, "")}-${stamp}@example.test`;
    const r = await callApi("POST", "/auth/signup", { name, email, password: "Distributed!2345" });
    return { email, token: r.data.token, id: r.data.user?.id || r.data.user?._id, status: r.status };
  };
  const admin = await signup(A, "QA Admin");
  await db.collection("users").updateOne({ email: admin.email }, { $set: { role: "admin" } });
  admin.token = (await B("POST", "/auth/login", { email: admin.email, password: "Distributed!2345" })).data.token;
  const fans = [await signup(A, "Fan One"), await signup(B, "Fan Two"), await signup(A, "Fan Three"), await signup(B, "Fan Four")];
  check("Signup/login through either instance", fans.every((f) => f.status === 201) && Boolean(admin.token));

  await sleep(4000);
  let sA = await adminStatus(5101, admin.token), sB = await adminStatus(5102, admin.token);
  const leaders = [sA, sB].filter((s) => s.simulator.leader);
  check("Exactly one simulator leader", leaders.length === 1, `A leader=${sA.simulator.leader} fence=${sA.simulator.fence}, B leader=${sB.simulator.leader}`);
  check("Redis PING/PONG + separate connections on both", sA.ping === "PONG" && sB.ping === "PONG" && sA.separateConnections && sB.separateConnections);
  let leaderName = sA.simulator.leader ? "A" : "B";
  const cmdStart = { A: { ...sA.commandsSent }, B: { ...sB.commandsSent }, at: Date.now() };

  const mA = (await A("GET", "/matches/demo")).data.match, mB = (await B("GET", "/matches/demo")).data.match;
  check("Both instances observe identical match state", mA.currentSeq === mB.currentSeq || Math.abs(mA.currentSeq - mB.currentSeq) <= 1, `seq A=${mA.currentSeq} B=${mB.currentSeq}`);

  // ---------- 2. 50 WebSocket clients ----------
  const since0 = (await A("GET", "/matches/demo")).data.match.currentSeq;
  const clients = [];
  for (let i = 0; i < 25; i++) clients.push(new Fan(5101, "A"));
  for (let i = 0; i < 25; i++) clients.push(new Fan(5102, "B"));
  const openMs = await Promise.all(clients.map((c) => c.connect(since0)));
  check("50 concurrent WebSocket clients connected (25 A + 25 B)", clients.every((c) => c.ws.readyState === 1), `open ${stats(openMs).avg} ms avg`);
  await sleep(6000);

  // ---------- 3. Chat across instances ----------
  const c1 = await A("POST", "/matches/demo/chat", { text: "Hello from instance A", clientMessageId: `m1-${stamp}` }, fans[0].token);
  const c2 = await B("POST", "/matches/demo/chat", { text: "Hello from instance B", clientMessageId: `m2-${stamp}` }, fans[1].token);
  const dup = await B("POST", "/matches/demo/chat", { text: "Hello from instance A", clientMessageId: `m1-${stamp}` }, fans[0].token);
  const abusive = await A("POST", "/matches/demo/chat", { text: "I know where you live, watch your back tonight.", clientMessageId: `m3-${stamp}` }, fans[1].token);
  const wordList = await B("POST", "/matches/demo/chat", { text: "this bowler is a bitch", clientMessageId: `m4-${stamp}` }, fans[1].token);
  await sleep(2500);
  const msgIds = [c1.data?.message?.messageId || c1.data?.message?.id, c2.data?.message?.messageId || c2.data?.message?.id];
  const chatCounts = clients.map((c) => c.events.filter((e) => e.type === "chat_message").length);
  check("Chat posted via A and via B", c1.status === 201 && c2.status === 201, `${c1.status}/${c2.status}`);
  check("Every client on both instances received each chat message exactly once", chatCounts.every((n) => n === 2), `per-client chat events: min ${Math.min(...chatCounts)} max ${Math.max(...chatCounts)}`);
  check("Duplicate clientMessageId via the other instance is deduplicated", dup.status === 200 && dup.data?.duplicate === true, `status ${dup.status}`);
  check("AI moderation (mock) rejects abuse across instances", abusive.status === 422 && wordList.status === 422, `AI ${abusive.status} ${abusive.data?.reason}, word list ${wordList.status}`);
  const chatEvent = clients[0].events.find((e) => e.type === "chat_message");
  results.measurements.chatEventKeys = chatEvent ? Object.keys(chatEvent).filter((k) => !k.startsWith("_")) : [];
  const history = await B("GET", "/matches/demo/chat");
  check("Persistent chat history readable from the other instance", (history.data?.messages || []).length >= 2, `${(history.data?.messages || []).length} messages`);

  // ---------- 4. Predictions ----------
  let win = (await B("GET", "/matches/demo/predictions/status")).data;
  for (let i = 0; i < 20 && !win.open; i++) { await sleep(1000); win = (await B("GET", "/matches/demo/predictions/status")).data; }
  win.over = win.targetOver;
  results.measurements.predictionWindow = win;
  const buckets = ["0-5", "6-10", "11+", "6-10"];
  const pred = [];
  for (let i = 0; i < fans.length; i++) {
    const callApi = i % 2 ? B : A;
    let r = await callApi("POST", "/matches/demo/predictions", { innings: win.innings, over: win.over, bucket: buckets[i] }, fans[i].token);
    if (r.status === 400 && i === 0) {
      // The window moved on at an over boundary between reading and submitting: read it again.
      await sleep(1000);
      win = (await B("GET", "/matches/demo/predictions/status")).data; win.over = win.targetOver;
      r = await callApi("POST", "/matches/demo/predictions", { innings: win.innings, over: win.over, bucket: buckets[i] }, fans[i].token);
    }
    pred.push(r);
  }
  const predDup = await (fans.length % 2 ? A : B)("POST", "/matches/demo/predictions", { innings: win.innings, over: win.over, bucket: "11+" }, fans[0].token);
  check("Predictions accepted through either instance", pred.every((p) => p.status === 201), pred.map((p) => p.status).join(","));
  check("Duplicate prediction via the other instance rejected", predDup.status >= 400 && predDup.status < 500, `status ${predDup.status}: ${predDup.data?.message}`);
  const predictedOver = win.over;

  // ---------- 5. Admin simulation coordination ----------
  const nonLeader = leaderName === "A" ? B : A, leaderApi = leaderName === "A" ? A : B;
  const simNon = await nonLeader("POST", "/matches/demo/simulate", null, admin.token);
  check("Manual admin simulation on the non-leader is refused", simNon.status === 409, `status ${simNon.status}: ${simNon.data?.message}`);
  let simLead; for (let i = 0; i < 5; i++) { simLead = await leaderApi("POST", "/matches/demo/simulate", null, admin.token); if (simLead.status === 201) break; await sleep(300); }
  check("Manual admin simulation on the leader goes through the fenced path", simLead.status === 201, `status ${simLead.status}`);
  const fanSim = await leaderApi("POST", "/matches/demo/simulate", null, fans[0].token);
  check("Admin authorization enforced for simulate", fanSim.status === 403, `fan -> ${fanSim.status}`);

  // ---------- 6. Distributed rate limits ----------
  const askStatuses = [];
  for (let i = 0; i < 11; i++) askStatuses.push(await (i % 2 ? B : A)("POST", "/matches/demo/ask", { question: "What is the score?" }));
  const ask11 = askStatuses[10];
  check("Ask the Match limit shared across instances (10/min)", askStatuses.slice(0, 10).every((r) => r.status === 200) && ask11.status === 429 && Number(ask11.retryAfter) > 0, `${askStatuses.map((r) => r.status).join(",")}; Retry-After ${ask11.retryAfter}`);
  const burst = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? B : A)("POST", "/matches/demo/chat", { text: `Burst message ${i}`, clientMessageId: `b${i}-${stamp}` }, fans[2].token)));
  const accepted = burst.filter((r) => r.status === 201).length, limited = burst.filter((r) => r.status === 429);
  check("Chat limit atomic under 20 concurrent posts across instances (5/10 s)", accepted === 5 && limited.length === 15 && limited.every((r) => Number(r.retryAfter) > 0), `${accepted} accepted, ${limited.length} limited, other ${burst.filter((r) => ![201, 429].includes(r.status)).map((r) => r.status)}`);

  // ---------- 7. Reconnect to the other instance ----------
  const movers = clients.filter((c) => c.side === "A").slice(0, 5);
  for (const c of movers) c.close();
  await sleep(9000);
  const seqBefore = (await B("GET", "/matches/demo")).data.match.currentSeq;
  const reconnectTimes = [];
  await Promise.all(movers.map(async (c) => {
    const last = c.lastSeq(), sinceEvent = c.maxEventSeq; c.port = 5102; c.side = "A->B";
    const t = Date.now(); await c.connect(last, sinceEvent);
    while (c.lastSeq() < seqBefore && Date.now() - t < 10000) await sleep(20);
    reconnectTimes.push(Date.now() - t);
  }));
  check("Clients moved from A to B recovered missed balls", movers.every((c) => c.lastSeq() >= seqBefore), `recovery ${stats(reconnectTimes).avg} ms avg, max ${stats(reconnectTimes).max} ms`);
  results.measurements.reconnectRecoveryMs = stats(reconnectTimes);

  // ---------- 7b. Quiet window: Redis commands with no API traffic ----------
  const q0 = { A: (await adminStatus(5101, admin.token)).commandsSent, B: (await adminStatus(5102, admin.token)).commandsSent, at: Date.now() };
  await sleep(60000);
  const q1 = { A: (await adminStatus(5101, admin.token)).commandsSent, B: (await adminStatus(5102, admin.token)).commandsSent, at: Date.now() };
  const qd = (e, st) => Object.fromEntries(Object.keys(e).map((k) => [k, (e[k] || 0) - (st[k] || 0)]).filter(([, v]) => v));
  results.measurements.redisCommandsQuietMinute = { seconds: Math.round((q1.at - q0.at) / 1000), A: qd(q1.A, q0.A), B: qd(q1.B, q0.B), note: "includes 1 admin status call (ping/set/get/del) per instance per snapshot" };

  // ---------- 8. Wait for prediction settlement ----------
  let settled = null;
  for (let i = 0; i < 40 && !settled; i++) {
    const mine = (await A("GET", "/matches/demo/predictions/me", null, fans[0].token)).data.predictions || [];
    const p = mine.find((x) => x.over === predictedOver && x.innings === win.innings);
    if (p && p.status !== "pending") settled = p;
    else await sleep(2000);
  }
  check("Prediction settled", Boolean(settled), settled ? `status ${settled.status}, points ${settled.pointsAwarded ?? settled.points}` : "not settled in 80 s");
  await sleep(2000);
  const sA2 = await adminStatus(5101, admin.token), sB2 = await adminStatus(5102, admin.token);
  const cmdMid = { A: sA2.commandsSent, B: sB2.commandsSent, at: Date.now() };

  // ---------- 9. Failover: kill the leader ----------
  leaderName = sA2.simulator.leader ? "A" : "B";
  const survivor = leaderName === "A" ? "B" : "A";
  const survivorPort = procs[survivor].port;
  const watchers = clients.filter((c) => c.port === survivorPort);
  const lastBeforeKill = Math.max(...watchers.map((c) => c.lastSeq()));
  const killedAt = Date.now();
  procs[leaderName].child.kill("SIGKILL");
  // Clients of the dead instance reconnect to the survivor.
  const orphans = clients.filter((c) => c.port === procs[leaderName].port);
  await sleep(300);
  const orphanTimes = [];
  const orphanJobs = orphans.map(async (c) => {
    const t = Date.now(); c.port = survivorPort; c.side += `->${survivor}`;
    await c.connect(c.lastSeq(), c.maxEventSeq); orphanTimes.push(Date.now() - t);
  });
  let firstNew = null;
  while (!firstNew && Date.now() - killedAt < 40000) {
    for (const c of watchers) { const b = c.balls.find((x) => x.seq > lastBeforeKill); if (b) { firstNew = b; break; } }
    await sleep(50);
  }
  await Promise.all(orphanJobs);
  const failoverMs = firstNew ? firstNew.at - killedAt : null;
  check("Survivor took over the simulator after the leader was killed", Boolean(firstNew), firstNew ? `first new ball seq ${firstNew.seq} ${failoverMs} ms after kill (lease 10 s, poll 3 s)` : "no new ball in 40 s");
  results.measurements.failoverMs = failoverMs;
  results.measurements.orphanReconnectMs = stats(orphanTimes);
  const sSurv = await adminStatus(survivorPort, admin.token);
  check("Survivor reports leadership with a higher fence", sSurv.simulator.leader && sSurv.simulator.fence > sA.simulator.fence + sB.simulator.fence - 0, `fence ${sSurv.simulator.fence}`);

  // Restart the old leader: it must not become a second simulator.
  const restartedName = leaderName + "2";
  await startBackend(restartedName, procs[leaderName].port, `qa-${leaderName}-restarted`);
  await sleep(8000);
  const sR = await adminStatus(procs[restartedName].port, admin.token), sS = await adminStatus(survivorPort, admin.token);
  check("Restarted former leader does not start a second simulator", !sR.simulator.leader && sS.simulator.leader, `restarted leader=${sR.simulator.leader}, survivor leader=${sS.simulator.leader}`);
  await sleep(12000);

  // ---------- 10. Auth limit across instances ----------
  const authStatuses = [];
  for (let i = 0; i < 40; i++) {
    const r = await (i % 2 ? api(survivorPort) : api(procs[restartedName].port))("POST", "/auth/login", { email: `nobody-${i}@example.test`, password: "WrongPassword!1" });
    authStatuses.push(r.status); if (r.status === 429) { results.measurements.authRetryAfter = r.retryAfter; break; }
  }
  const authAllowed = authStatuses.filter((s) => s !== 429).length;
  // 6 signup/login requests were made earlier from this IP.
  check("Authentication limit shared across instances (30 / 15 min per IP)", authStatuses.at(-1) === 429 && authAllowed + 6 === 30, `${authAllowed} more allowed before 429 (+6 earlier = ${authAllowed + 6}); Retry-After ${results.measurements.authRetryAfter}`);

  const sEnd1 = await adminStatus(survivorPort, admin.token), sEnd2 = await adminStatus(procs[restartedName].port, admin.token);
  for (const c of clients) c.close();
  await sleep(500);
  for (const p of Object.values(procs)) if (p.child.exitCode === null) p.child.kill("SIGKILL");

  // ---------- 11. Client stream analysis ----------
  let missing = 0, dups = 0, ooo = 0, received = 0, expected = 0;
  const latLocal = [], latRemote = [], prop = [];
  const firstArrival = {};
  for (const c of clients) for (const b of c.balls) firstArrival[b.seq] = Math.min(firstArrival[b.seq] || Infinity, b.at);
  for (const c of clients) {
    const seqs = c.balls.map((b) => b.seq);
    received += seqs.length;
    const uniq = new Set(seqs); dups += seqs.length - uniq.size;
    for (let i = 1; i < seqs.length; i++) if (seqs[i] < seqs[i - 1]) ooo += 1;
    const lo = since0 + 1, hi = Math.max(...seqs);
    expected += hi - lo + 1;
    const miss = []; for (let s = lo; s <= hi; s++) if (!uniq.has(s)) miss.push(s);
    missing += miss.length;
    if (miss.length) (results.measurements.missingDetail ||= []).push({ client: c.id, path: c.side, missing: miss, connects: c.connects.map((x) => `${x.port}@since${x.since}`) });
    for (const b of c.balls) {
      if (!b.generatedAt) continue;
      const lat = b.at - b.generatedAt;
      if (b.generatedAt < b.connectedAt) continue; // generated before this connection: replay, not live
      (b.port === 5101 ? latLocal : latRemote).push(lat);
      (results.measurements.slowest ||= []).push({ seq: b.seq, lat, port: b.port, client: c.id, sinceKillMs: b.at - killedAt });
      prop.push(b.at - firstArrival[b.seq]);
    }
  }
  check("No missing balls on any client (incl. moved and failed-over clients)", missing === 0, `expected ${expected}, received ${received}, missing ${missing}`);
  check("No duplicate balls", dups === 0, `${dups}`);
  check("No out-of-order balls", ooo === 0, `${ooo}`);
  const allLat = latLocal.concat(latRemote);
  results.measurements.slowest = results.measurements.slowest.sort((x, y) => y.lat - x.lat).slice(0, 8);
  const steadyLat = [];
  for (const c of clients) for (const b of c.balls) { const lat = b.at - b.generatedAt; if (b.generatedAt && b.generatedAt >= b.connectedAt && (b.at < killedAt - 1000 || b.at > killedAt + 30000)) steadyLat.push(lat); }
  results.measurements.normalOperationLatencyMs = stats(steadyLat);
  check("Normal-operation delivery latency below 1 s (excluding the failover window)", steadyLat.length > 0 && Math.max(...steadyLat) < 1000, JSON.stringify(stats(steadyLat)));
  results.measurements.liveLatencyMs = { all: stats(allLat), port5101: stats(latLocal), port5102: stats(latRemote), spreadBetweenClientsSameBall: stats(prop) };
  check("Live delivery latency below 1 s incl. failover window (p95 and max)", allLat.length > 0 && pct(allLat, 95) < 1000 && Math.max(...allLat) < 1000, JSON.stringify(stats(allLat)));
  const typeCounts = {};
  for (const e of clients[30].events) typeCounts[e.type] = (typeCounts[e.type] || 0) + 1;
  results.measurements.eventTypesOnOneBClient = typeCounts;
  let evDup = 0;
  for (const c of clients) { const s = c.events.filter((e) => e.eventSeq).map((e) => e.eventSeq); evDup += s.length - new Set(s).size; }
  check("No duplicate journal events on any client", evDup === 0, `${evDup}`);
  const settleEvents = clients.map((c) => c.events.filter((e) => e.type === "prediction_settled" && (e.settlements || []).some((x) => x.over === predictedOver && x.innings === win.innings)).length);
  check("Prediction settlement event delivered exactly once per client", settleEvents.every((n) => n === 1), `min ${Math.min(...settleEvents)} max ${Math.max(...settleEvents)}`);
  const privateKeys = new Set();
  for (const c of clients) for (const e of c.events) for (const k of Object.keys(e)) if (/email|password|token|hash/i.test(k)) privateKeys.add(`${e.type}.${k}`);
  const leaderboardEvent = clients[0].events.find((e) => e.type === "leaderboard_update");
  results.measurements.leaderboardEventKeys = leaderboardEvent ? Object.keys(leaderboardEvent).filter((k) => !k.startsWith("_")) : [];
  check("No private fields (email, password, token) in broadcast events", privateKeys.size === 0, [...privateKeys].join(","));
  const commentaryEvents = clients.map((c) => c.events.filter((e) => e.type === "commentary_update"));
  check("AI commentary updates reach clients on both instances", commentaryEvents.every((l) => l.length > 0), `per client min ${Math.min(...commentaryEvents.map((l) => l.length))}`);

  // ---------- 12. Database-level verification ----------
  const balls = await db.collection("balls").find({ matchId: "demo" }).sort({ seq: 1 }).toArray();
  let gaps = 0, chain = 0;
  for (let i = 1; i < balls.length; i++) {
    if (balls[i].seq !== balls[i - 1].seq + 1) gaps += 1;
    const prev = balls[i - 1], cur = balls[i];
    if (cur.innings === prev.innings && cur.matchCycle === prev.matchCycle &&
      (cur.scoreAfterBall.runs !== prev.scoreAfterBall.runs + cur.runs || cur.scoreAfterBall.wickets !== prev.scoreAfterBall.wickets + (cur.wicket ? 1 : 0))) chain += 1;
  }
  const seqDupes = balls.length - new Set(balls.map((b) => b.seq)).size;
  check("MongoDB: ball sequence contiguous and unique", gaps === 0 && seqDupes === 0, `${balls.length} balls, seq ${balls[0]?.seq}..${balls.at(-1)?.seq}`);
  check("MongoDB: runs and wickets consistent ball to ball", chain === 0, `${chain} inconsistencies`);
  const preds = await db.collection("predictions").find({}).toArray();
  const badPoints = preds.filter((p) => p.status === "settled" && ![0, 3, 10].includes(p.pointsAwarded ?? p.points));
  const overRuns = (p) => balls.filter((b) => b.matchCycle === p.matchCycle && b.innings === p.innings && b.over + 1 === p.over).reduce((t, b) => t + b.runs, 0);
  const bucketOf = (r) => (r <= 5 ? "0-5" : r <= 10 ? "6-10" : "11+");
  const order = ["0-5", "6-10", "11+"];
  const wrong = preds.filter((p) => p.status === "settled").filter((p) => {
    const actual = bucketOf(overRuns(p)); const d = Math.abs(order.indexOf(actual) - order.indexOf(p.bucket));
    return (p.pointsAwarded ?? p.points) !== (d === 0 ? 10 : d === 1 ? 3 : 0);
  });
  check("Predictions scored 10/3/0 correctly against persisted balls", badPoints.length === 0 && wrong.length === 0, `${preds.filter((p) => p.status === "settled").length} settled, ${wrong.length} wrong`);
  results.measurements.predictionDocs = preds.map((p) => ({ over: p.over, bucket: p.bucket, status: p.status, points: p.pointsAwarded ?? p.points, overRuns: overRuns(p) }));
  const events = await db.collection("realtimeevents").find({ matchId: "demo" }).project({ eventSeq: 1, type: 1 }).toArray();
  check("MongoDB: event journal sequence unique", events.length === new Set(events.map((e) => e.eventSeq)).size, `${events.length} events`);
  const summaries = await db.collection("inningssummaries").find({}).toArray();
  const sumKeys = summaries.map((s) => `${s.matchCycle}/${s.innings}`);
  check("Innings summaries: one per innings", sumKeys.length === new Set(sumKeys).size, `${summaries.length} summaries; statuses ${summaries.map((s) => s.status + "/" + s.provider).join(",")}; mock summary calls ${mock.summaries.length}`);
  const statusCounts = {};
  for (const b of balls) { const k = `${b.commentaryStatus}/${b.commentaryProvider}`; statusCounts[k] = (statusCounts[k] || 0) + 1; }
  const commentaryDupCalls = Object.values(mock.commentarySeqs).filter((n) => n > 1).length;
  check("AI commentary: one provider call per ball (no cross-instance duplication)", commentaryDupCalls === 0, `${Object.keys(mock.commentarySeqs).length} balls requested, ${commentaryDupCalls} requested twice; persisted ${JSON.stringify(statusCounts)}`);
  results.measurements.mockProviderCalls = mock.byTask;

  // ---------- 13. Redis command consumption ----------
  const minutes = (cmdMid.at - cmdStart.at) / 60000;
  const delta = (end, start) => Object.fromEntries(Object.keys(end).map((k) => [k, (end[k] || 0) - (start[k] || 0)]));
  results.measurements.redisCommandsSteadyState = { minutes: +minutes.toFixed(2), A: delta(cmdMid.A, cmdStart.A), B: delta(cmdMid.B, cmdStart.B) };
  results.measurements.redisCommandsAfterFailover = { survivor: sEnd1.commandsSent, restarted: sEnd2.commandsSent };
  const ballsInWindow = balls.filter((b) => b.generatedAt >= cmdStart.at && b.generatedAt <= cmdMid.at).length;
  results.measurements.ballsInCommandWindow = ballsInWindow;

  results.logs = Object.fromEntries(Object.entries(procs).map(([k, p]) => [k, p.log.filter((l) => !/listening|leadership|instance=/.test(l)).slice(0, 15).concat(p.log.filter((l) => /leadership|instance=/.test(l)))]));

  // ---------- Cleanup ----------
  await db.dropDatabase(); await mongoose.disconnect();
  const r = createClient({ url: process.env.REDIS_URL }); await r.connect();
  let removed = 0;
  for await (const keys of r.scanIterator({ MATCH: `${PREFIX}:*`, COUNT: 200 })) { const list = [].concat(keys); if (list.length) removed += await r.del(list); }
  results.cleanup = { droppedDatabase: DB, redisKeysDeleted: removed };
  await r.quit(); mockServer.close();
  if (process.env.VERIFY_OUTPUT) require("fs").writeFileSync(process.env.VERIFY_OUTPUT, JSON.stringify(results, null, 1));
  console.log("\nMEASUREMENTS", JSON.stringify(results.measurements, null, 1));
  console.log("CLEANUP", JSON.stringify(results.cleanup));
  console.log("LOGS", JSON.stringify(results.logs, null, 1));
  console.log(`\n${results.checks.filter((c) => c.ok).length}/${results.checks.length} checks passed`);
  process.exit(results.checks.every((c) => c.ok) ? 0 : 1);
})().catch(async (e) => {
  console.error("HARNESS ERROR", e.stack);
  for (const p of Object.values(procs)) { try { p.child.kill("SIGKILL"); } catch {} console.error(p.log.slice(-10).join("\n")); }
  try { await mongoose.connection.db?.dropDatabase(); } catch {}
  try { const r = createClient({ url: process.env.REDIS_URL }); await r.connect(); for await (const keys of r.scanIterator({ MATCH: `${PREFIX}:*`, COUNT: 200 })) { const list = [].concat(keys); if (list.length) await r.del(list); } await r.quit(); } catch {}
  process.exit(1);
});
