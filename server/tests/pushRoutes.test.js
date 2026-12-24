jest.mock("../src/middleware/auth", () => ({
  authenticate: (req, res, next) => {
    req.user = { _id: "user-1" };
    next();
  }
}));
jest.mock("../src/services/matchService", () => ({
  getMatch: jest.fn().mockResolvedValue({ matchId: "demo" })
}));

const express = require("express");
const request = require("supertest");
const pushRoutes = require("../src/routes/pushRoutes");

describe("push subscription API", () => {
  function makeApp() {
    const app = express();
    app.use(express.json());
    app.use("/push", pushRoutes);
    app.locals.pushService = {
      config: () => ({ enabled: true, publicKey: "public-only" }),
      subscribe: jest.fn().mockResolvedValue({ enabled: true }),
      unsubscribe: jest.fn().mockResolvedValue({ removed: true }),
      subscriptionStatus: jest.fn().mockResolvedValue({ enabled: false })
    };
    return app;
  }

  test("stores a valid supported provider subscription without returning its endpoint", async () => {
    const app = makeApp();
    const endpoint = "https://fcm.googleapis.com/fcm/send/opaque-endpoint";
    const response = await request(app).put("/push/matches/demo/subscription").send({
      subscription: { endpoint, keys: { p256dh: "p".repeat(65), auth: "a".repeat(24) } }
    }).expect(204);

    expect(response.text).toBe("");
    expect(app.locals.pushService.subscribe).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-1",
      matchId: "demo",
      subscription: expect.objectContaining({ endpoint })
    }));
  });

  test("accepts the exact PushSubscription.toJSON() shape browsers send, including Edge (WNS)", async () => {
    const app = makeApp();
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/opaque-endpoint",
      "https://wns2-pn1p.notify.windows.com/w/?token=opaque"
    ]) {
      await request(app).put("/push/matches/demo/subscription").send({
        subscription: { endpoint, expirationTime: null, keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) } }
      }).expect(204);
    }
    expect(app.locals.pushService.subscribe).toHaveBeenCalledTimes(2);
  });

  test("still rejects unknown subscription fields", async () => {
    const app = makeApp();
    await request(app).put("/push/matches/demo/subscription").send({
      subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) }, extra: "x" }
    }).expect(400);
    expect(app.locals.pushService.subscribe).not.toHaveBeenCalled();
  });

  test("rejects non-provider endpoints and never persists them", async () => {
    const app = makeApp();
    await request(app).put("/push/matches/demo/subscription").send({
      subscription: { endpoint: "https://127.0.0.1/secret", keys: { p256dh: "p".repeat(65), auth: "a".repeat(24) } }
    }).expect(400);
    expect(app.locals.pushService.subscribe).not.toHaveBeenCalled();
  });
});
