const http = require("http");
const request = require("supertest");
const WebSocket = require("ws");

const BASE_ENV = {
  MONGODB_URI: "mongodb://127.0.0.1:27017/krikbuzz-test-unused",
  JWT_SECRET: "production-config-test-secret-that-is-long-enough",
  CLIENT_ORIGIN: "http://localhost:5173",
  RUNTIME_MODE: "single-instance"
};
const saved = { ...process.env };

function setEnv(overrides = {}) {
  for (const key of ["NODE_ENV", "TRUST_PROXY", "CLIENT_ORIGIN", "JWT_SECRET", "REDIS_URL", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]) delete process.env[key];
  Object.assign(process.env, BASE_ENV, { NODE_ENV: "test" }, overrides);
}

afterAll(() => {
  process.env = saved;
});

describe("production environment validation", () => {
  const { getEnv } = require("../src/config/env");

  test("accepts explicit https origins and defaults TRUST_PROXY to 1 in production", () => {
    setEnv({ NODE_ENV: "production", CLIENT_ORIGIN: "https://krikbuzz.example.app, https://preview.example.app" });
    const env = getEnv();
    expect(env.allowedOrigins).toEqual(["https://krikbuzz.example.app", "https://preview.example.app"]);
    expect(env.TRUST_PROXY).toBe(1);
  });

  test("keeps TRUST_PROXY at 0 outside production unless set", () => {
    setEnv();
    expect(getEnv().TRUST_PROXY).toBe(0);
    setEnv({ TRUST_PROXY: "2" });
    expect(getEnv().TRUST_PROXY).toBe(2);
  });

  test.each([
    ["*", /not allowed in production/],
    ["http://krikbuzz.example.app", /must use https/],
    ["https://krikbuzz.example.app/", /no path or trailing slash/],
    ["https://krikbuzz.example.app/app", /no path or trailing slash/],
    ["not a url", /not a valid origin/]
  ])("rejects production CLIENT_ORIGIN %p", (origin, message) => {
    setEnv({ NODE_ENV: "production", CLIENT_ORIGIN: origin });
    expect(() => getEnv()).toThrow(message);
  });

  test("allows localhost http origins in production for a local smoke test", () => {
    setEnv({ NODE_ENV: "production", CLIENT_ORIGIN: "http://localhost:4173" });
    expect(getEnv().allowedOrigins).toEqual(["http://localhost:4173"]);
  });

  test("rejects the example JWT secret in production and never echoes secrets", () => {
    setEnv({ NODE_ENV: "production", CLIENT_ORIGIN: "https://krikbuzz.example.app", JWT_SECRET: "replace-with-a-long-random-secret-at-least-32-characters" });
    expect(() => getEnv()).toThrow(/JWT_SECRET: replace the example value/);
    setEnv({ NODE_ENV: "production", CLIENT_ORIGIN: "https://krikbuzz.example.app", JWT_SECRET: "short-secret-value" });
    let message = "";
    try { getEnv(); } catch (error) { message = error.message; }
    expect(message).toMatch(/JWT_SECRET must be at least 32 characters/);
    expect(message).not.toContain("short-secret-value");
  });

  test("names a missing MongoDB URI clearly", () => {
    setEnv();
    delete process.env.MONGODB_URI;
    expect(() => getEnv()).toThrow(/MONGODB_URI/);
  });
});

describe("production HTTP behaviour", () => {
  let app;

  beforeAll(() => {
    setEnv({ NODE_ENV: "production", CLIENT_ORIGIN: "https://krikbuzz.example.app" });
    jest.isolateModules(() => {
      app = require("../src/app").createApp();
    });
  });

  test("health endpoint is unchanged", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  test("allows the configured frontend origin with the Authorization header", async () => {
    const response = await request(app)
      .options("/api/auth/me")
      .set("Origin", "https://krikbuzz.example.app")
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "authorization,content-type");
    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("https://krikbuzz.example.app");
    expect(response.headers["access-control-allow-headers"]).toMatch(/authorization/i);
  });

  test("rejects other origins with 403 and no stack trace", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const response = await request(app).get("/api/health").set("Origin", "https://evil.example");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ message: "Origin is not allowed" });
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toMatch(/at .*\.js/);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test("trusts one proxy hop so per-client rate limits see the real client IP", () => {
    expect(app.get("trust proxy")).toBe(1);
  });
});

describe("error responses", () => {
  const { errorHandler } = require("../src/middleware/errorHandler");

  function run(error) {
    const res = { headersSent: false, statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    errorHandler(error, {}, res, () => {});
    return res;
  }

  test("hides raw MongoDB duplicate-key details", () => {
    const raw = Object.assign(new Error("E11000 duplicate key error collection: krikbuzz.users index: email_1 dup key: { email: \"a@b.c\" }"), { code: 11000 });
    const res = run(raw);
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ message: "This record already exists." });
  });

  test("keeps intentional duplicate messages", () => {
    const res = run(Object.assign(new Error("An account with this email already exists."), { code: 11000, status: 409 }));
    expect(res.body.message).toBe("An account with this email already exists.");
  });

  test("hides internal error messages", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = run(new Error("connect ECONNREFUSED mongodb://user:secret@db"));
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ message: "Something went wrong. Please try again." });
    spy.mockRestore();
  });
});

describe("WebSocket origin validation", () => {
  const { MatchWebSocketServer } = require("../src/services/webSocketService");
  let server;
  let port;

  beforeAll(async () => {
    server = http.createServer();
    const wsServer = new MatchWebSocketServer(server, { allowedOrigins: ["https://krikbuzz.example.app"] });
    // Origin checks run before match lookup; accept without touching MongoDB.
    wsServer.attachClient = (ws) => ws.close(1000, "accepted");
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  function connect(origin) {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`, origin ? { origin } : {});
      ws.on("open", () => resolve("open"));
      ws.on("unexpected-response", (req, res) => resolve(res.statusCode));
      ws.on("error", () => resolve("error"));
    });
  }

  test("accepts the configured frontend origin", async () => {
    expect(await connect("https://krikbuzz.example.app")).toBe("open");
  });

  test("rejects a foreign browser origin with 403", async () => {
    expect(await connect("https://evil.example")).toBe(403);
  });

  test("accepts non-browser clients that send no Origin, matching the CORS policy", async () => {
    expect(await connect(null)).toBe("open");
  });
});
