const { randomUUID } = require("crypto");
const { getEnv } = require("../src/config/env");
const { RedisService } = require("../src/services/redisService");
const { RedisLeaseManager, RedisRateLimiter, RedisAiCoordinator } = require("../src/services/redisCoordinationService");

const runIntegration = process.env.REDIS_INTEGRATION_TESTS === "1" ? describe : describe.skip;

runIntegration("Redis Cloud integration", () => {
  jest.setTimeout(30000);

  test("verifies commands, separate connections, shared limits, leases and Pub/Sub", async () => {
    const url = getEnv().REDIS_URL;
    if (!url) throw new Error("REDIS_URL is required for Redis integration tests.");
    const first = new RedisService({ url });
    const second = new RedisService({ url });
    const channel = `krikbuzz:test:${randomUUID()}`;
    let subscribed = false;

    try {
      await Promise.all([first.connect(), second.connect()]);
      const verified = await first.verifyCommands();
      expect(verified).toEqual({
        ping: "PONG",
        subscriberPing: "PONG",
        setGetDelete: true,
        separateConnections: true
      });

      const leaseManager = new RedisLeaseManager(first.publisher, { maxWaitMs: 200 });
      const lease = await leaseManager.acquire(`integration:${randomUUID()}`, { ttlMs: 3000 });
      expect(await leaseManager.renew(lease)).toBe(true);
      expect(await leaseManager.release(lease)).toBe(true);

      const limiterA = new RedisRateLimiter(first.publisher);
      const limiterB = new RedisRateLimiter(second.publisher);
      const identity = randomUUID();
      expect((await limiterA.check("integration", identity, { limit: 1, windowMs: 10000 })).allowed).toBe(true);
      expect((await limiterB.check("integration", identity, { limit: 1, windowMs: 10000 })).allowed).toBe(false);

      const coordinatorA = new RedisAiCoordinator(first.publisher, {
        rpm: 20,
        dailyReserve: 0,
        maxConcurrency: 1
      });
      const coordinatorB = new RedisAiCoordinator(second.publisher, {
        rpm: 20,
        dailyReserve: 0,
        maxConcurrency: 1
      });
      const permit = await coordinatorA.acquire("ask", "integration-model");
      await expect(coordinatorB.acquire("ask", "integration-model")).rejects.toMatchObject({
        code: "AI_RATE_LIMITED"
      });
      await coordinatorA.release(permit);

      const eventReceived = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Redis Pub/Sub delivery timed out.")), 5000);
        second.subscribe(channel, (message) => {
          clearTimeout(timer);
          resolve(message);
        }).then(() => { subscribed = true; }, reject);
      });
      while (!subscribed) await new Promise((resolve) => setTimeout(resolve, 10));
      await first.publish(channel, "event");
      await expect(eventReceived).resolves.toBe("event");
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  });
});
