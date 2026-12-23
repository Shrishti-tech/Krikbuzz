const matchService = require("./matchService");
const commentaryService = require("./commentaryService");
const inningsSummaryService = require("./inningsSummaryService");

class MatchSimulator {
  constructor(webSocketServer, options = {}) {
    this.webSocketServer = webSocketServer;
    this.intervalMs = options.intervalMs || 3000;
    this.enabled = options.enabled !== false;
    this.timer = null;
    this.running = false;
    this.deliveryLock = false;
    this.leadership = options.leadership || null;
  }

  async start() {
    if (this.timer || !this.enabled) return;
    await matchService.initializeDemoMatch();
    if (this.leadership) await this.leadership.start();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return this.leadership?.stop();
  }

  async tick() {
    if (this.running || (this.leadership && !this.leadership.isLeader())) return;
    this.running = true;
    try {
      const delivery = await this.generateDelivery("demo");
      if (delivery && this.webSocketServer) {
        await this.webSocketServer.broadcast(delivery);
      }
    } catch (error) {
      console.error("Simulator delivery failed:", error.message);
    } finally {
      this.running = false;
    }
  }

  async generateDelivery(matchId) {
    if (this.leadership && !this.leadership.isLeader()) {
      const error = new Error("This server instance does not hold simulator leadership.");
      error.status = 409;
      error.code = "NOT_SIMULATOR_LEADER";
      throw error;
    }
    if (this.deliveryLock) {
      const error = new Error("A match delivery is already being processed.");
      error.status = 409;
      throw error;
    }
    this.deliveryLock = true;
    try {
      const leaderFence = this.leadership?.isLeader()
        ? { owner: this.leadership.instanceId, fence: this.leadership.fence }
        : null;
      const delivery = await matchService.generateDelivery(matchId, Math.random, (event) => {
        if (this.webSocketServer) {
          this.webSocketServer.broadcast(event).catch((error) => {
            console.error("Simulator event delivery failed:", error.code || error.name || "ERROR");
          });
        }
      }, leaderFence);
      commentaryService.enqueueCommentary(delivery, this.webSocketServer);
      inningsSummaryService.enqueueInningsSummary({ ...delivery, webSocketServer: this.webSocketServer });
      return delivery;
    } finally {
      this.deliveryLock = false;
    }
  }
}

module.exports = { MatchSimulator };
