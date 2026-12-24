const { createHash } = require("crypto");
const { RedisLeaseManager, RedisRateLimiter, RedisAiCoordinator } = require("../src/services/redisCoordinationService");

describe("Redis coordination primitives", () => {
  test("lease renewal and release use the same ownership token", async () => {
    const client = {
      set: jest.fn().mockResolvedValue("OK"),
      eval: jest.fn().mockResolvedValue(1)
    };
    const manager = new RedisLeaseManager(client);

    const lease = await manager.acquire("match:demo", { ttlMs: 2000, waitMs: 0 });
    expect(client.set).toHaveBeenCalledWith(
      "krikbuzz:lock:match:demo",
      lease.token,
      { NX: true, PX: 2000 }
    );
    expect(await manager.renew(lease)).toBe(true);
    expect(await manager.release(lease)).toBe(true);
    expect(client.eval.mock.calls[0][1].arguments[0]).toBe(lease.token);
    expect(client.eval.mock.calls[1][1].arguments[0]).toBe(lease.token);
  });

  test("distributed rate-limit keys do not expose the identity", async () => {
    const client = { eval: jest.fn().mockResolvedValue([0, 4]) };
    const limiter = new RedisRateLimiter(client, { now: () => 1234 });

    await expect(limiter.check("chat", "fan@example.test", { limit: 5, windowMs: 10000 }))
      .resolves.toEqual({ allowed: false, retryAfterSeconds: 4 });
    const key = client.eval.mock.calls[0][1].keys[0];
    expect(key).toBe(`krikbuzz:rate:chat:${createHash("sha256").update("fan@example.test").digest("hex")}`);
    expect(key).not.toContain("fan@example.test");
  });

  test("AI provider daily counters are scoped to UTC day and shared admission fails closed", async () => {
    const client = { eval: jest.fn().mockResolvedValue([0, 0, "daily"]) };
    const coordinator = new RedisAiCoordinator(client, {
      rpm: 10,
      dailyReserve: 30,
      maxConcurrency: 6,
      now: () => Date.UTC(2026, 0, 2, 1)
    });

    expect(coordinator.getKeys("model").daily).toMatch(/:daily:2026-01-02$/);
    await expect(coordinator.acquire("commentary", "model")).rejects.toMatchObject({
      code: "AI_BUDGET",
      status: 503
    });
  });

  test("shared admission passes the same per-task background budget as one process", async () => {
    const client = { eval: jest.fn().mockResolvedValue([1, 0, "ok"]) };
    const coordinator = new RedisAiCoordinator(client, { rpm: 10, dailyReserve: 60, maxConcurrency: 6 });
    const argsFor = async (task) => {
      await coordinator.acquire(task, "model");
      const [, , , backgroundLimit, floor] = client.eval.mock.calls.at(-1)[1].arguments;
      return [backgroundLimit, floor];
    };
    expect(await argsFor("commentary")).toEqual(["5", "60"]);
    expect(await argsFor("summary")).toEqual(["6", "30"]);
    expect(await argsFor("moderation")).toEqual(["-1", "60"]);
  });
});
