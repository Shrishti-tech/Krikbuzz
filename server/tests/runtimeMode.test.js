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

  test("REDIS_URL needs TLS except on Railway's private network", () => {
    const accepts = (url) => { process.env.REDIS_URL = url; try { getEnv(); return true; } catch { return false; } };
    expect(accepts("rediss://default:secret@example.upstash.io:6379")).toBe(true);
    expect(accepts("redis://default:secret@redis.railway.internal:6379")).toBe(true);
    // Plain redis:// to any other host, including look-alike names, is refused.
    expect(accepts("redis://default:secret@example.upstash.io:6379")).toBe(false);
    expect(accepts("redis://default:secret@redis.railway.internal.example.com:6379")).toBe(false);
    expect(accepts("redis://default:secret@railway.internal:6379")).toBe(false);
    expect(accepts("redis://default:secret@127.0.0.1:6379")).toBe(false);
    expect(accepts("redis-cli --tls -u rediss://x")).toBe(false);
  });

  test("replicas sharing INSTANCE_ID still get unique instance identities", () => {
    const { resolveInstanceId } = require("../src/utils/instanceId");
    expect(resolveInstanceId("railway-ams", { RAILWAY_REPLICA_ID: "3f2a9c1e-77aa-4b1e-9f00-1234" })).toBe("railway-ams-3f2a9c1e-77a");
    expect(resolveInstanceId("railway-ams", { RAILWAY_REPLICA_ID: "8b1d0e44-0000-4000-8000-5678" })).toBe("railway-ams-8b1d0e44-000");
    expect(resolveInstanceId("local-1", {})).toBe("local-1");
    expect(resolveInstanceId("", { RAILWAY_REPLICA_ID: "abc" })).toBe("abc");
    expect(resolveInstanceId("", {}, () => "generated")).toBe("generated");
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
