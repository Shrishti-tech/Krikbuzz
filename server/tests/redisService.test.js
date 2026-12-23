const { EventEmitter } = require("events");
const { RedisService } = require("../src/services/redisService");

function fakeRedisFactory() {
  const storage = new Map();
  const clients = [];

  function createClient() {
    const events = new EventEmitter();
    const client = {
      isOpen: false,
      isReady: false,
      on: events.on.bind(events),
      duplicate: () => createClient(),
      async connect() {
        this.isOpen = true;
        this.isReady = true;
        events.emit("ready");
      },
      async ping() {
        return "PONG";
      },
      async set(key, value) {
        storage.set(key, value);
        return "OK";
      },
      async get(key) {
        return storage.get(key) || null;
      },
      async del(key) {
        return storage.delete(key) ? 1 : 0;
      },
      async quit() {
        this.isOpen = false;
        this.isReady = false;
      },
      disconnect() {
        this.isOpen = false;
        this.isReady = false;
      }
    };
    clients.push(client);
    return client;
  }

  return { createClient, clients };
}

describe("RedisService", () => {
  test("opens separate connections, verifies commands and closes both clients", async () => {
    const fake = fakeRedisFactory();
    const service = new RedisService({
      url: "rediss://redis.example.test:6380",
      create: fake.createClient
    });

    await expect(service.connect()).resolves.toBe(true);
    await expect(service.verifyCommands()).resolves.toEqual({
      ping: "PONG",
      subscriberPing: "PONG",
      setGetDelete: true,
      separateConnections: true
    });
    expect(service.status()).toMatchObject({
      configured: true,
      ready: true,
      publisherReady: true,
      subscriberReady: true,
      separateConnections: true
    });
    await service.close();
    expect(fake.clients.every((client) => !client.isOpen)).toBe(true);
  });
});

describe("RedisService initial connection", () => {
  test("gives up after bounded retries instead of hanging when Redis is unreachable", async () => {
    const net = require("net");
    const closed = net.createServer();
    await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));

    const service = new RedisService({ url: `redis://127.0.0.1:${port}` });
    const started = Date.now();
    await expect(service.connect()).rejects.toThrow(/Redis connection failed: ECONNREFUSED/);
    expect(Date.now() - started).toBeLessThan(10000);
    expect(service.status()).toMatchObject({ ready: false });
  }, 20000);
});
