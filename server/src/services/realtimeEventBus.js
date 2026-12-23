const { randomUUID } = require("crypto");
const Match = require("../models/Match");
const Ball = require("../models/Ball");
const RealtimeEvent = require("../models/RealtimeEvent");

const CHANNEL = "krikbuzz:realtime:v1";

function channelFor(prefix = "krikbuzz") {
  return `${prefix}:realtime:v1`;
}

class RealtimeEventBus {
  constructor({ redisService, webSocketServer, pushService = null, instanceId = randomUUID(), prefix = "krikbuzz" }) {
    this.redisService = redisService;
    this.channel = channelFor(prefix);
    this.webSocketServer = webSocketServer;
    this.pushService = pushService;
    this.instanceId = instanceId;
    this.started = false;
  }

  async start() {
    if (this.started) return;
    if (this.redisService) {
      await this.redisService.subscribe(this.channel, async (raw) => {
        try {
          const message = JSON.parse(raw);
          if (message.origin === this.instanceId || !message.event) return;
          await this.webSocketServer.broadcast(message.event);
        } catch (error) {
          console.error("Redis realtime message could not be processed:", error.code || error.name || "ERROR");
        }
      });
    }
    this.started = true;
    this.redisService?.subscriber?.on("ready", () => {
      if (this.started) this.recoverConnectedClients().catch((error) => {
        console.error("Redis realtime recovery failed:", error.code || error.name || "ERROR");
      });
    });
  }

  // Events from this instance are journalled and sent one at a time, so local clients and
  // other instances receive them in journal order.
  broadcast(event) {
    const run = (this.tail || Promise.resolve()).catch(() => {}).then(() => this.broadcastNow(event));
    this.tail = run;
    return run;
  }

  async broadcastNow(event) {
    const updated = await Match.findOneAndUpdate(
      { matchId: event.matchId },
      { $inc: { eventSeq: 1 } },
      { returnDocument: "after" }
    );
    if (!updated) throw new Error(`Cannot publish an event for unknown match ${event.matchId}.`);
    const eventSeq = updated.eventSeq;
    const publicEvent = { ...event, eventSeq };
    const ballSeq = event.type === "ball" ? event.seq : null;
    await RealtimeEvent.create({
      matchId: event.matchId,
      eventSeq,
      type: event.type,
      ballSeq,
      payload: publicEvent
    });
    if (ballSeq) {
      await Ball.updateOne({ matchId: event.matchId, seq: ballSeq }, { $set: { eventSeq } });
    }

    if (publicEvent.type === "ball" && publicEvent.wicket && this.pushService) {
      this.pushService.enqueueWicket(publicEvent).catch((error) => {
        console.error("Wicket notification could not be queued:", error.code || error.name || "ERROR");
      });
    }
    await this.webSocketServer.broadcast(publicEvent);
    if (this.redisService) {
      try {
        await this.redisService.publish(this.channel, JSON.stringify({ origin: this.instanceId, event: publicEvent }));
      } catch (error) {
        console.error("Redis publish failed; event was persisted for recovery:", error.code || error.name || "ERROR");
      }
    }
    return publicEvent;
  }

  async recoverConnectedClients() {
    for (const client of this.webSocketServer.clients) {
      if (client.ws.readyState !== 1) continue;
      if (client.replaying) {
        client.recoverAfterReplay = true;
        continue;
      }
      await this.webSocketServer.replayPersistedEvents(client);
    }
  }
}

module.exports = { RealtimeEventBus, CHANNEL, channelFor };
