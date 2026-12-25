const WebSocket = require("ws");
const matchService = require("./matchService");
const Match = require("../models/Match");
const RealtimeEvent = require("../models/RealtimeEvent");

class MatchWebSocketServer {
  constructor(httpServer, { allowedOrigins = null } = {}) {
    this.wss = new WebSocket.Server({ noServer: true });
    this.clients = new Set();
    this.httpServer = httpServer;
    // null keeps the previous behaviour (any origin) for tests and tools.
    this.allowedOrigins = allowedOrigins;

    httpServer.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname !== "/ws") {
        socket.destroy();
        return;
      }
      if (!this.isOriginAllowed(request.headers.origin)) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      this.wss.handleUpgrade(request, socket, head, (ws) => this.wss.emit("connection", ws, request));
    });

    this.wss.on("connection", (ws, request) => this.attachClient(ws, request));
  }

  // Browsers always send Origin on WebSocket upgrades; non-browser clients may omit it,
  // matching the HTTP CORS policy, which also admits requests without an Origin.
  isOriginAllowed(origin) {
    if (!this.allowedOrigins || !origin) return true;
    return this.allowedOrigins.includes("*") || this.allowedOrigins.includes(origin);
  }

  attachClient(ws, request) {
    const url = new URL(request.url, "http://localhost");
    const matchId = url.searchParams.get("matchId");
    const sinceRaw = url.searchParams.get("since");
    const sinceEventRaw = url.searchParams.get("sinceEvent") || "0";
    if (!matchId || typeof sinceRaw !== "string" || !/^\d+$/.test(sinceRaw)) {
      ws.close(1008, "matchId and non-negative since parameters are required");
      return;
    }

    const since = Number(sinceRaw);
    const sinceEvent = Number(sinceEventRaw);
    if (!Number.isSafeInteger(since) || !Number.isSafeInteger(sinceEvent) || sinceEvent < 0) {
      ws.close(1008, "Invalid since sequence");
      return;
    }

    matchService.getMatch(matchId).then((match) => {
      if (!match) {
        ws.close(1008, "Match not found");
        return;
      }
      const client = {
        ws,
        matchId,
        since,
        sinceEvent,
        lastSeq: since,
        // lastEventSeq is a contiguous watermark: every event at or below it was delivered.
        // Events above it that arrived early (journal sequences are allocated before
        // cross-instance publication, so they can arrive out of order) are tracked
        // individually, so a late lower-numbered event is still delivered.
        lastEventSeq: sinceEvent,
        seenEvents: new Set(),
        replaying: true,
        liveBuffer: [],
        alive: true,
        replayDelivered: new Set()
      };
      this.clients.add(client);
      ws.on("pong", () => { client.alive = true; });
      ws.on("close", () => this.clients.delete(client));
      ws.on("error", () => this.clients.delete(client));
      this.startReplay(client);
    }).catch(() => ws.close(1011, "Unable to validate connection"));
  }

  async startReplay(client) {
    try {
      const match = await matchService.getMatch(client.matchId);
      const latestSeq = match ? match.currentSeq : client.since;
      // Events journalled up to the client's last ball are already reflected in what it holds
      // (or are recovered over REST), so a stale or zero event cursor must not replay them.
      if (client.since > 0) {
        const lastBallEventSeq = await matchService.getBallEventSeq(client.matchId, client.since);
        if (lastBallEventSeq !== null && lastBallEventSeq > client.lastEventSeq) client.lastEventSeq = lastBallEventSeq;
      }
      const missed = await matchService.getBalls(client.matchId, client.since);
      for (const ball of missed.filter((entry) => !Number.isSafeInteger(entry.eventSeq))) {
        if (ball.seq <= latestSeq) {
          client.replayDelivered.add(ball.seq);
          await this.sendSafely(client, this.toBallMessage(ball));
        }
      }
      const eventHighWatermark = Number.isSafeInteger(match?.eventSeq)
        ? match.eventSeq
        : client.lastEventSeq;
      await this.replayPersistedEvents(client, eventHighWatermark);
      client.replaying = false;
      const seen = new Set(client.replayDelivered);
      // Preserve the journal order for buffered events; old balls without a journal
      // sequence fall back to their cricket sequence.
      const buffered = client.liveBuffer.sort((a, b) => {
        if (a.eventSeq && b.eventSeq) return a.eventSeq - b.eventSeq;
        if (a.type === "ball" && b.type === "ball") return a.seq - b.seq;
        return (a.eventSeq || 0) - (b.eventSeq || 0);
      });
      for (const event of buffered) {
        if (event.type !== "ball" || (event.seq > client.lastSeq && !seen.has(event.seq))) {
          if (event.type === "ball") seen.add(event.seq);
          await this.sendSafely(client, event);
        }
      }
      client.liveBuffer = [];
      if (client.recoverAfterReplay) {
        client.recoverAfterReplay = false;
        await this.replayPersistedEvents(client);
      }
    } catch (error) {
      client.ws.close(1011, "Replay failed");
    }
  }

  toBallMessage(ball) {
    const scoreboard = {
      status: "live",
      innings: ball.innings,
      inningsIdentifier: ball.innings,
      matchCycle: ball.matchCycle,
      eventSeq: ball.eventSeq,
      runs: ball.scoreAfterBall.runs,
      wickets: ball.scoreAfterBall.wickets,
      overs: `${Math.floor(ball.scoreAfterBall.legalBalls / 6)}.${ball.scoreAfterBall.legalBalls % 6}`,
      currentRunRate: ball.scoreAfterBall.legalBalls === 0
        ? "0.00"
        : ((ball.scoreAfterBall.runs * 6) / ball.scoreAfterBall.legalBalls).toFixed(2)
    };
    return {
      type: "ball",
      seq: ball.seq,
      eventSeq: ball.eventSeq,
      matchId: ball.matchId,
      innings: ball.innings,
      over: ball.over,
      ball: ball.ball,
      batsman: ball.batsman,
      bowler: ball.bowler,
      runs: ball.runs,
      extras: ball.extras,
      wicket: ball.wicket,
      extraType: ball.extraType,
      dismissalType: ball.dismissalType,
      bowlerWicket: ball.bowlerWicket,
      matchCycle: ball.matchCycle,
      isLegal: ball.isLegal,
      inningsComplete: ball.inningsComplete,
      commentary: ball.commentary ?? null,
      commentaryStatus: ball.commentaryStatus ?? null,
      generatedAt: ball.generatedAt ?? null,
      scoreboard
    };
  }

  async replayPersistedEvents(client, highWatermark) {
    const ownsReplay = !client.replaying;
    if (ownsReplay) client.replaying = true;
    let cursor = client.lastEventSeq;
    try {
      let upperBound = highWatermark;
      if (!Number.isSafeInteger(upperBound)) {
        const match = await Match.findOne({ matchId: client.matchId }).select("eventSeq").lean();
        upperBound = match?.eventSeq || cursor;
      }
      while (cursor < upperBound) {
        const events = await RealtimeEvent.find({
          matchId: client.matchId,
          eventSeq: { $gt: cursor, $lte: upperBound }
        }).sort({ eventSeq: 1 }).limit(500).lean();
        if (!events.length) break;
        for (const entry of events) {
          const event = entry.payload;
          if (event.type === "ball" && event.seq <= client.lastSeq) {
            this.markEventSeen(client, entry.eventSeq);
            cursor = entry.eventSeq;
            continue;
          }
          if (event.type === "ball" && event.seq > client.lastSeq) {
            await this.sendSafely(client, event);
          } else {
            await this.sendSafely(client, event);
          }
          cursor = entry.eventSeq;
        }
      }
    } finally {
      if (ownsReplay) {
        client.replaying = false;
        const buffered = client.liveBuffer.sort((a, b) => (a.eventSeq || 0) - (b.eventSeq || 0));
        client.liveBuffer = [];
        for (const event of buffered) {
          if (event.eventSeq && this.isEventSeen(client, event.eventSeq)) continue;
          if (event.type === "ball" && event.seq <= client.lastSeq) continue;
          await this.sendSafely(client, event);
        }
      }
    }
  }

  async sendSafely(client, delivery) {
    if (client.ws.readyState !== WebSocket.OPEN) return false;
    if (delivery.type === "ball" && delivery.seq <= client.lastSeq) return false;
    if (delivery.eventSeq && this.isEventSeen(client, delivery.eventSeq)) return false;
    if (client.ws.bufferedAmount > 1024 * 1024) {
      client.ws.close(1013, "Client too slow");
      return false;
    }
    try {
      client.ws.send(JSON.stringify(delivery));
      if (delivery.type === "ball") client.lastSeq = Math.max(client.lastSeq, delivery.seq);
      if (Number.isSafeInteger(delivery.eventSeq)) this.markEventSeen(client, delivery.eventSeq);
      return true;
    } catch {
      return false;
    }
  }

  isEventSeen(client, eventSeq) {
    return eventSeq <= client.lastEventSeq || client.seenEvents.has(eventSeq);
  }

  markEventSeen(client, eventSeq) {
    if (!Number.isSafeInteger(eventSeq) || eventSeq <= client.lastEventSeq) return;
    client.seenEvents.add(eventSeq);
    // A journal sequence that was allocated but never published would otherwise hold the
    // watermark back forever; bound the tracked set by skipping past such a gap.
    if (client.seenEvents.size > 1000) {
      client.lastEventSeq = Math.min(...client.seenEvents);
      client.seenEvents.delete(client.lastEventSeq);
    }
    while (client.seenEvents.has(client.lastEventSeq + 1)) {
      client.lastEventSeq += 1;
      client.seenEvents.delete(client.lastEventSeq);
    }
  }

  bufferEvent(client, event) {
    if (client.liveBuffer.length >= 1000) {
      client.ws.close(1013, "Replay buffer exceeded");
      return;
    }
    client.liveBuffer.push(event);
  }

  async broadcast(delivery) {
    for (const client of this.clients) {
      if (client.matchId !== delivery.matchId) continue;
      if (delivery.eventSeq && this.isEventSeen(client, delivery.eventSeq)) continue;
      if (delivery.type !== "ball") {
        // Buffer during replay so chat and prediction events are not lost.
        if (client.replaying) {
          this.bufferEvent(client, delivery);
        } else {
          await this.sendSafely(client, delivery);
        }
        continue;
      }
      if (delivery.seq <= client.lastSeq) continue;
      if (client.replaying) {
        this.bufferEvent(client, delivery);
      } else {
        if (client.replayDelivered && client.replayDelivered.has(delivery.seq)) continue;
        await this.sendSafely(client, delivery);
      }
    }
  }

  startHeartbeat() {
    this.heartbeat = setInterval(() => {
      for (const client of this.clients) {
        if (!client.alive) {
          client.ws.terminate();
          this.clients.delete(client);
          continue;
        }
        client.alive = false;
        if (client.ws.readyState === WebSocket.OPEN) client.ws.ping();
      }
    }, 30000);
  }

  close() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const client of this.clients) client.ws.close(1001, "Server shutdown");
  }
}

module.exports = { MatchWebSocketServer };
