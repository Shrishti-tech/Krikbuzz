const { randomUUID } = require("crypto");
const Match = require("../models/Match");

class SimulatorLeadership {
  constructor(leaseManager, {
    matchId = "demo",
    instanceId = randomUUID(),
    leaseMs = 9000,
    pollMs = 1000,
    onChange = () => {}
  } = {}) {
    this.leaseManager = leaseManager;
    this.matchId = matchId;
    this.instanceId = instanceId;
    this.leaseMs = leaseMs;
    this.pollMs = pollMs;
    this.onChange = onChange;
    this.lease = null;
    this.fence = null;
    this.timer = null;
    this.busy = false;
    this.running = false;
    this.lastError = null;
  }

  isLeader() {
    return Boolean(this.lease && !this.lease.lost && Number.isSafeInteger(this.fence));
  }

  async start() {
    if (this.running) return;
    this.running = true;
    await this.tick();
    this.timer = setInterval(() => {
      this.tick().catch((error) => {
        this.lastError = error.code || "LEADERSHIP_ERROR";
      });
    }, this.pollMs);
    this.timer.unref?.();
  }

  async tick() {
    if (!this.running || this.busy) return;
    this.busy = true;
    try {
      if (this.lease) {
        const renewed = await this.leaseManager.renew(this.lease);
        if (!renewed) await this.loseLeadership();
        return;
      }
      const lease = await this.leaseManager.acquire(`simulator:${this.matchId}`, {
        ttlMs: this.leaseMs,
        waitMs: 0
      });
      const match = await Match.findOneAndUpdate(
        { matchId: this.matchId },
        { $inc: { simulatorFence: 1 }, $set: { simulatorOwner: this.instanceId } },
        { returnDocument: "after" }
      );
      if (!match) {
        await this.leaseManager.release(lease);
        return;
      }
      this.lease = lease;
      this.fence = match.simulatorFence;
      this.lastError = null;
      this.onChange(true, this.fence);
    } catch (error) {
      if (this.lease) await this.loseLeadership();
      this.lastError = error.code || "LEADERSHIP_UNAVAILABLE";
    } finally {
      this.busy = false;
    }
  }

  async loseLeadership() {
    const lease = this.lease;
    const fence = this.fence;
    if (!lease && fence === null) return;
    this.lease = null;
    this.fence = null;
    if (fence !== null) {
      await Match.updateOne(
        { matchId: this.matchId, simulatorFence: fence, simulatorOwner: this.instanceId },
        { $set: { simulatorOwner: null } }
      ).catch((error) => {
        console.error("Simulator owner cleanup failed:", error.code || error.name || "ERROR");
      });
    }
    if (lease) {
      await this.leaseManager.release(lease).catch((error) => {
        console.error("Simulator lease release failed:", error.code || error.name || "ERROR");
      });
    }
    this.onChange(false, null);
  }

  async stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.loseLeadership();
  }

  status() {
    return {
      instanceId: this.instanceId,
      leader: this.isLeader(),
      fence: this.fence,
      lastError: this.lastError,
      leaseMs: this.leaseMs
    };
  }
}

module.exports = { SimulatorLeadership };
