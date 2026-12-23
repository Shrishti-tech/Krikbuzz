const { createClient } = require("redis");
const { randomUUID } = require("crypto");

class RedisService {
  constructor({ url = "", create = createClient } = {}) {
    this.url = url;
    this.create = create;
    this.publisher = null;
    this.subscriber = null;
    this.ready = false;
    this.lastError = null;
    this.statusSince = null;
  }

  async connect() {
    if (!this.url) return false;
    if (this.ready) return true;

    const options = {
      url: this.url,
      socket: {
        connectTimeout: 10000,
        reconnectStrategy: (retries) => Math.min(250 * (2 ** Math.min(retries, 5)), 5000)
      }
    };
    const publisher = this.create(options);
    const subscriber = publisher.duplicate();
    for (const client of [publisher, subscriber]) {
      client.on("error", (error) => {
        this.lastError = error?.name || "Redis connection error";
      });
      client.on("ready", () => {
        this.lastError = null;
        this.ready = Boolean(this.publisher?.isReady && this.subscriber?.isReady);
        if (this.ready && !this.statusSince) this.statusSince = new Date();
      });
      client.on("reconnecting", () => {
        this.ready = false;
      });
      client.on("end", () => {
        this.ready = false;
      });
    }
    this.publisher = publisher;
    this.subscriber = subscriber;
    try {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      await this.verifyCommands();
    } catch (error) {
      this.ready = false;
      this.lastError = error?.name || "Redis connection error";
      for (const client of [publisher, subscriber]) {
        if (client.isOpen) client.disconnect();
      }
      this.publisher = null;
      this.subscriber = null;
      throw error;
    }
    this.ready = true;
    this.statusSince = new Date();
    return true;
  }

  async verifyCommands() {
    if (!this.publisher?.isReady) {
      const error = new Error("Redis publisher connection is not ready.");
      error.code = "REDIS_UNAVAILABLE";
      throw error;
    }
    const ping = await this.publisher.ping();
    if (ping !== "PONG") throw new Error("Redis PING verification failed.");
    const subscriberPing = await this.subscriber.ping();
    if (subscriberPing !== "PONG") throw new Error("Redis subscriber PING verification failed.");
    const key = `krikbuzz:verify:${randomUUID()}`;
    const value = randomUUID();
    const written = await this.publisher.set(key, value, { NX: true, PX: 5000 });
    if (written !== "OK") throw new Error("Redis SET verification failed.");
    const read = await this.publisher.get(key);
    await this.publisher.del(key);
    if (read !== value) throw new Error("Redis GET verification failed.");
    return {
      ping,
      subscriberPing,
      setGetDelete: true,
      separateConnections: this.publisher !== this.subscriber
    };
  }

  async publish(channel, value) {
    if (!this.publisher?.isReady) {
      const error = new Error("Redis publisher connection is not ready.");
      error.code = "REDIS_UNAVAILABLE";
      throw error;
    }
    return this.publisher.publish(channel, value);
  }

  async subscribe(channel, handler) {
    if (!this.subscriber?.isReady) {
      const error = new Error("Redis subscriber connection is not ready.");
      error.code = "REDIS_UNAVAILABLE";
      throw error;
    }
    return this.subscriber.subscribe(channel, handler);
  }

  status() {
    return {
      configured: Boolean(this.url),
      ready: this.ready && Boolean(this.publisher?.isReady && this.subscriber?.isReady),
      publisherReady: Boolean(this.publisher?.isReady),
      subscriberReady: Boolean(this.subscriber?.isReady),
      separateConnections: Boolean(this.publisher && this.subscriber && this.publisher !== this.subscriber),
      connectedSince: this.statusSince,
      lastError: this.lastError
    };
  }

  async close() {
    this.ready = false;
    await Promise.all([this.publisher, this.subscriber]
      .filter((client) => client?.isOpen)
      .map((client) => client.quit().catch(() => client.disconnect())));
  }
}

module.exports = { RedisService };
