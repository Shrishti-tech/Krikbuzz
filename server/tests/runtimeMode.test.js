const { getEnv } = require("../src/config/env");
const { RealtimeEventBus } = require("../src/services/realtimeEventBus");

describe("explicit runtime modes", () => {
  const keys = ["MONGODB_URI", "JWT_SECRET", "REDIS_URL", "RUNTIME_MODE"];
  let original;

  beforeEach(() => {
    original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/krikbuzz-test";
    process.env.JWT_SECRET = "test-secret-that-is-at-least-32-characters";
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  test("allows an explicit single-instance mode without configuring Redis", () => {
    process.env.RUNTIME_MODE = "single-instance";
    expect(getEnv()).toMatchObject({ RUNTIME_MODE: "single-instance", REDIS_URL: "" });
  });

  test("starts a local event bus without Redis", async () => {
    const bus = new RealtimeEventBus({
      redisService: null,
      webSocketServer: { broadcast: jest.fn(), clients: new Set() }
    });
    await expect(bus.start()).resolves.toBeUndefined();
    expect(bus.started).toBe(true);
  });
});
