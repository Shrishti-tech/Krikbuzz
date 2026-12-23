const { createClient } = require("redis");
const { randomUUID } = require("crypto");

const INITIAL_CONNECT_RETRIES = 3;

class RedisService {
  constructor({ url = "", create = createClient, prefix = "krikbuzz" } = {}) {
    this.url = url;
    this.prefix = prefix;
    this.create = create;
    this.publisher = null;
    this.subscriber = null;
    this.ready = false;
    this.lastError = null;
    this.statusSince = null;
    this.commandCounts = {};
    this.lastVerification = null;
  }

  // Counts commands sent by this process, by command and by caller tag, so the Redis
  // command budget (for example a provider's monthly quota) can be monitored.
  instrument(client, role) {
    for (const name of ["set", "get", "del", "eval", "evalSha", "publish", "pTTL", "exists", "ping"]) {
      const original = client[name];
      if (typeof original !== "function") continue;
      client[name] = (...args) => {
        const key = `${role}.${name}`;
        this.commandCounts[key] = (this.commandCounts[key] || 0) + 1;
        return original.apply(client, args);
      };
    }
    return client;
  }

  async connect() {
    if (!this.url) return false;
    if (this.ready) return true;

    // Before the first successful connection, give up after a few attempts so a wrong URL,
    // a TLS mismatch or bad credentials fail startup with a reason instead of retrying forever.
    // Once connected, keep reconnecting indefinitely.
    let connectedOnce = false;
    const options = {
      url: this.url,
      socket: {
        connectTimeout: 10000,
        reconnectStrategy: (retries, cause) => {
          if (!connectedOnce && retries >= INITIAL_CONNECT_RETRIES) {
            const error = new Error(`Redis connection failed: ${cause?.code || cause?.message || "unknown error"}`);
            error.code = cause?.code || "REDIS_CONNECT_FAILED";
            return error;
          }
          return Math.min(250 * (2 ** Math.min(retries, 5)), 5000);
        }
      }
    };
    const publisher = this.create(options);
    const subscriber = publisher.duplicate();
    for (const client of [publisher, subscriber]) {
      client.on("error", (error) => {
        this.lastError = error?.name || "Redis connection error";
      });
      client.on("ready", () => {
        connectedOnce = true;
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
    this.publisher = this.instrument(publisher, "publisher");
    this.subscriber = this.instrument(subscriber, "subscriber");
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
    const key = `${this.prefix}:verify:${randomUUID()}`;
    const value = randomUUID();
    const written = await this.publisher.set(key, value, { NX: true, PX: 5000 });
    if (written !== "OK") throw new Error("Redis SET verification failed.");
    const read = await this.publisher.get(key);
    await this.publisher.del(key);
    if (read !== value) throw new Error("Redis GET verification failed.");
    const verification = {
      ping,
      subscriberPing,
      setGetDelete: true,
      separateConnections: this.publisher !== this.subscriber
    };
    this.lastVerification = { ...verification, verifiedAt: new Date().toISOString() };
    return verification;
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
      lastError: this.lastError,
      lastVerification: this.lastVerification,
      commandsSent: { ...this.commandCounts }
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
