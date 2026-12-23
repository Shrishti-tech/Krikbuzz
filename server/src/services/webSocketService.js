const WebSocket = require("ws");
const matchService = require("./matchService");

class MatchWebSocketServer {
  constructor(httpServer) {
    this.wss = new WebSocket.Server({ noServer: true });
    this.clients = new Set();
    this.httpServer = httpServer;

    httpServer.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname !== "/ws") {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(request, socket, head, (ws) => this.wss.emit("connection", ws, request));
    });

    this.wss.on("connection", (ws, request) => this.attachClient(ws, request));
  }

  attachClient(ws, request) {
    const url = new URL(request.url, "http://localhost");
    const matchId = url.searchParams.get("matchId");
    const sinceRaw = url.searchParams.get("since");
    if (!matchId || typeof sinceRaw !== "string" || !/^\d+$/.test(sinceRaw)) {
      ws.close(1008, "matchId and non-negative since parameters are required");
      return;
    }

    const since = Number(sinceRaw);
    if (!Number.isSafeInteger(since)) {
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
      const missed = await matchService.getBalls(client.matchId, client.since);
      for (const ball of missed) {
        if (ball.seq <= latestSeq) {
          client.replayDelivered.add(ball.seq);
          await this.sendSafely(client, this.toBallMessage(ball));
        }
      }
      client.replaying = false;
      const seen = new Set(client.replayDelivered);
      // Non-ball events (chat, predictions) buffered during replay are sent first,
      // in arrival order; buffered balls follow in sequence order.
      const buffered = client.liveBuffer;
      const balls = buffered.filter((event) => event.type === "ball").sort((a, b) => a.seq - b.seq);
      const others = buffered.filter((event) => event.type !== "ball");
      for (const event of others) await this.sendSafely(client, event);
      for (const delivery of balls) {
        if (delivery.seq > client.since && !seen.has(delivery.seq)) {
          seen.add(delivery.seq);
          await this.sendSafely(client, delivery);
        }
      }
      client.liveBuffer = [];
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
      scoreboard
    };
  }

  async sendSafely(client, delivery) {
    if (client.ws.readyState !== WebSocket.OPEN) return false;
    if (client.ws.bufferedAmount > 1024 * 1024) {
      client.ws.close(1013, "Client too slow");
      return false;
    }
    try {
      client.ws.send(JSON.stringify(delivery));
      return true;
    } catch {
      return false;
    }
  }

  async broadcast(delivery) {
    for (const client of this.clients) {
      if (client.matchId !== delivery.matchId) continue;
      if (delivery.type !== "ball") {
        // Buffer during replay so chat and prediction events are not lost.
        if (client.replaying) {
          if (client.liveBuffer.length < 1000) client.liveBuffer.push(delivery);
        } else {
          await this.sendSafely(client, delivery);
        }
        continue;
      }
      if (client.replaying) {
        client.liveBuffer.push(delivery);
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
