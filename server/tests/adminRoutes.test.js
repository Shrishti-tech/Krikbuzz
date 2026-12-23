jest.mock("../src/middleware/auth", () => ({
  authenticate: (req, res, next) => {
    req.user = { role: "admin" };
    next();
  },
  authorize: () => (req, res, next) => next()
}));

const express = require("express");
const request = require("supertest");
const adminRoutes = require("../src/routes/adminRoutes");

describe("admin operations monitoring", () => {
  function appWith(redisService) {
    const app = express();
    app.use("/admin", adminRoutes);
    app.locals.redisService = redisService;
    app.locals.runtimeInfo = { instanceId: "instance-test" };
    app.locals.webSocketServer = { clients: new Set([{}, {}]) };
    app.locals.simulatorLeadership = { status: () => ({ leader: true, fence: 4 }) };
    return app;
  }

  test("serves cached Redis verification without issuing commands on dashboard polls", async () => {
    const verifyCommands = jest.fn();
    const app = appWith({
      status: () => ({
        configured: true,
        ready: true,
        lastVerification: { ping: "PONG", subscriberPing: "PONG", verifiedAt: "2026-01-01T00:00:00.000Z" }
      }),
      verifyCommands
    });

    const response = await request(app).get("/admin/redis/status").expect(200);
    expect(response.body).toMatchObject({ ping: "PONG", subscriberPing: "PONG" });
    expect(verifyCommands).not.toHaveBeenCalled();
  });

  test("returns real process-local metrics and requires an explicit command check", async () => {
    const verifyCommands = jest.fn().mockResolvedValue({
      ping: "PONG", subscriberPing: "PONG", setGetDelete: true, separateConnections: true
    });
    const app = appWith({
      status: () => ({ configured: true, ready: true, commandsSent: { "publisher.ping": 1 } }),
      verifyCommands
    });

    const operations = await request(app).get("/admin/operations").expect(200);
    expect(operations.body).toMatchObject({
      instance: { instanceId: "instance-test" },
      websocket: { connectedClients: 2 },
      simulator: { leader: true, fence: 4 }
    });
    expect(operations.body.memory.heapUsedBytes).toEqual(expect.any(Number));
    expect(verifyCommands).not.toHaveBeenCalled();

    await request(app).post("/admin/redis/verify").expect(200);
    expect(verifyCommands).toHaveBeenCalledTimes(1);
  });
});
