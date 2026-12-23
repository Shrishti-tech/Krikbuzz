const net = require("net");
const { randomUUID } = require("crypto");
const { createClient } = require("redis");
const { getEnv } = require("../src/config/env");
const { RedisService } = require("../src/services/redisService");
const { RedisLeaseManager, RedisRateLimiter, RedisAiCoordinator } = require("../src/services/redisCoordinationService");
const { RealtimeEventBus, channelFor } = require("../src/services/realtimeEventBus");

// Runs against the real Redis in REDIS_URL (TLS) only when REDIS_INTEGRATION_TESTS=1.
// Every key uses a unique prefix and is deleted afterwards; FLUSHDB/FLUSHALL are never used.
const runIntegration = process.env.REDIS_INTEGRATION_TESTS === "1" ? describe : describe.skip;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await sleep(50);
  }
}

runIntegration("Live Redis integration", () => {
  jest.setTimeout(60000);
  const prefix = `krikbuzz-test-${randomUUID()}`;
  let url;

  beforeAll(() => {
    url = getEnv().REDIS_URL;
    if (!url) throw new Error("REDIS_URL is required for Redis integration tests.");
  });

  afterAll(async () => {
    const client = createClient({ url });
    await client.connect();
    for await (const keys of client.scanIterator({ MATCH: `${prefix}:*`, COUNT: 200 })) {
      const list = [].concat(keys);
      if (list.length) await client.del(list);
    }
    await client.quit();
  });

  test("verifies commands, separate connections, shared limits, leases and Pub/Sub", async () => {
    const first = new RedisService({ url, prefix });
    const second = new RedisService({ url, prefix });
    const channel = `${prefix}:channel`;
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

      const leaseManager = new RedisLeaseManager(first.publisher, { maxWaitMs: 200, prefix });
      const lease = await leaseManager.acquire(`integration:${randomUUID()}`, { ttlMs: 3000 });
      expect(await leaseManager.renew(lease)).toBe(true);
      expect(await leaseManager.release(lease)).toBe(true);

      const limiterA = new RedisRateLimiter(first.publisher, { prefix });
      const limiterB = new RedisRateLimiter(second.publisher, { prefix });
      const identity = randomUUID();
      expect((await limiterA.check("integration", identity, { limit: 1, windowMs: 10000 })).allowed).toBe(true);
      expect((await limiterB.check("integration", identity, { limit: 1, windowMs: 10000 })).allowed).toBe(false);

      const coordinatorA = new RedisAiCoordinator(first.publisher, { rpm: 20, dailyReserve: 0, maxConcurrency: 1, prefix });
      const coordinatorB = new RedisAiCoordinator(second.publisher, { rpm: 20, dailyReserve: 0, maxConcurrency: 1, prefix });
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
      while (!subscribed) await sleep(10);
      await first.publish(channel, "event");
      await expect(eventReceived).resolves.toBe("event");
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  });

  test("simulator lease is exclusive and a crashed holder is replaced only after expiry", async () => {
    const a = new RedisService({ url, prefix });
    const b = new RedisService({ url, prefix });
    try {
      await Promise.all([a.connect(), b.connect()]);
      const managerA = new RedisLeaseManager(a.publisher, { prefix });
      const managerB = new RedisLeaseManager(b.publisher, { prefix });
      const name = `simulator:${randomUUID()}`;
      const leaseA = await managerA.acquire(name, { ttlMs: 2000, waitMs: 0 });
      await expect(managerB.acquire(name, { ttlMs: 2000, waitMs: 0 })).rejects.toMatchObject({ code: "REDIS_LOCK_BUSY" });

      // A "crashes": it stops renewing. B can take over only once the lease expires.
      const crashedAt = Date.now();
      const leaseB = await managerB.acquire(name, { ttlMs: 2000, waitMs: 5000 });
      const takeoverMs = Date.now() - crashedAt;
      expect(takeoverMs).toBeGreaterThanOrEqual(1500);
      expect(takeoverMs).toBeLessThan(4000);

      // The stale holder can neither renew nor release the new holder's lease.
      expect(await managerA.renew(leaseA)).toBe(false);
      expect(leaseA.lost).toBe(true);
      expect(await managerA.release(leaseA)).toBe(false);
      expect(await managerB.renew(leaseB)).toBe(true);
      expect(await managerB.release(leaseB)).toBe(true);
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });

  test("survives a network outage: reconnects over TLS, resubscribes and triggers journal recovery", async () => {
    const target = new URL(url);
    const sockets = new Set();
    let refusing = false;
    const proxy = net.createServer((client) => {
      if (refusing) return client.destroy();
      const upstream = net.connect(Number(target.port || 6379), target.hostname);
      sockets.add(client); sockets.add(upstream);
      client.pipe(upstream).pipe(client);
      const drop = () => { client.destroy(); upstream.destroy(); sockets.delete(client); sockets.delete(upstream); };
      client.on("error", drop); upstream.on("error", drop); client.on("close", drop); upstream.on("close", drop);
    });
    await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const proxyPort = proxy.address().port;

    // Same credentials and TLS settings; only the TCP route goes through the local proxy.
    // servername keeps SNI and certificate verification bound to the real Redis host.
    const viaProxy = new RedisService({
      url,
      prefix,
      create: (options) => createClient({
        username: decodeURIComponent(target.username),
        password: decodeURIComponent(target.password),
        socket: { ...options.socket, host: "127.0.0.1", port: proxyPort, tls: true, servername: target.hostname, rejectUnauthorized: true }
      })
    });
    const direct = new RedisService({ url, prefix });
    const received = [];
    const webSocketServer = { clients: new Set(), broadcast: async (event) => { received.push(event.id); } };
    const bus = new RealtimeEventBus({ redisService: viaProxy, webSocketServer, prefix });
    const recovery = jest.spyOn(bus, "recoverConnectedClients");
    const send = (id) => direct.publish(channelFor(prefix), JSON.stringify({ origin: "other-instance", event: { id, type: "test" } }));

    try {
      await Promise.all([viaProxy.connect(), direct.connect()]);
      await bus.start();
      await send("before-outage");
      await waitFor(() => received.includes("before-outage"), 5000, "first event");

      refusing = true;
      for (const socket of sockets) socket.destroy();
      await waitFor(() => !viaProxy.status().ready, 5000, "disconnect detection");
      await send("during-outage");
      await sleep(1500);
      refusing = false;

      await waitFor(() => viaProxy.status().ready, 20000, "reconnection");
      await waitFor(() => recovery.mock.calls.length > 0, 5000, "journal recovery after resubscribe");
      await sleep(500);
      await send("after-outage");
      await waitFor(() => received.includes("after-outage"), 5000, "event after reconnection");

      // Pub/Sub is fire-and-forget: the event published during the outage is not redelivered,
      // which is why the bus replays the MongoDB event journal to clients after reconnecting.
      expect(received).not.toContain("during-outage");
      expect(viaProxy.status()).toMatchObject({ ready: true, publisherReady: true, subscriberReady: true });
      expect(await viaProxy.publisher.ping()).toBe("PONG");
    } finally {
      await Promise.all([viaProxy.close(), direct.close()]);
      for (const socket of sockets) socket.destroy();
      proxy.close();
    }
  });
});
