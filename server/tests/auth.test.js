process.env.PORT = "5000";
process.env.CLIENT_ORIGIN = "http://localhost:5173";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/krikbuzz-test";
process.env.JWT_SECRET = "test-only-secret-that-is-long-enough-for-jwt";
process.env.JWT_EXPIRES_IN = "1h";

jest.mock("../src/models/User", () => ({
  findOne: jest.fn(),
  findById: jest.fn(),
  create: jest.fn()
}));

const express = require("express");
const bcrypt = require("bcryptjs");
const request = require("supertest");
const User = require("../src/models/User");
const { createApp } = require("../src/app");
const { authenticate, authorize } = require("../src/middleware/auth");

const app = createApp();
const accounts = new Map();

function makeUser(values) {
  const id = String(accounts.size + 1).padStart(24, "0");
  return {
    id,
    _id: { toString: () => id },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...values
  };
}

function query(result) {
  return {
    select: jest.fn().mockResolvedValue(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  };
}

beforeEach(() => {
  accounts.clear();
  User.findOne.mockImplementation(({ email }) => query(accounts.get(email) || null));
  User.findById.mockImplementation(async (id) => [...accounts.values()].find((user) => user.id === id) || null);
  User.create.mockImplementation(async (values) => {
    const user = makeUser(values);
    accounts.set(user.email, user);
    return user;
  });
});

async function addFan() {
  const passwordHash = await bcrypt.hash("Boundary6!Password", 4);
  const user = makeUser({ name: "Riya Sharma", email: "riya@example.com", passwordHash, role: "fan" });
  accounts.set(user.email, user);
  return user;
}

describe("Krikbuzz API foundation", () => {
  test("health endpoint returns the required response", async () => {
    await request(app).get("/api/health").expect(200, { status: "ok" });
  });

  test("signup creates a fan account and never returns its password hash", async () => {
    const response = await request(app)
      .post("/api/auth/signup")
      .send({ name: "Riya Sharma", email: "RIYA@example.com", password: "Boundary6!Password", role: "admin" })
      .expect(201);

    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user).toMatchObject({ name: "Riya Sharma", email: "riya@example.com", role: "fan" });
    expect(response.body.user.passwordHash).toBeUndefined();
    expect(accounts.get("riya@example.com").passwordHash).not.toBe("Boundary6!Password");
  });

  test("duplicate email registration is rejected", async () => {
    await addFan();
    await request(app)
      .post("/api/auth/signup")
      .send({ name: "Riya Sharma", email: "RIYA@example.com", password: "Boundary6!Password" })
      .expect(409);
  });

  test("login returns a bearer token and public user profile", async () => {
    await addFan();
    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: "RIYA@example.com", password: "Boundary6!Password" })
      .expect(200);
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user).toMatchObject({ email: "riya@example.com", role: "fan" });
    expect(response.body.user.passwordHash).toBeUndefined();
  });

  test("invalid credentials are rejected", async () => {
    await addFan();
    await request(app)
      .post("/api/auth/login")
      .send({ email: "riya@example.com", password: "wrong-password" })
      .expect(401);
  });

  test("invalid JWT is rejected on protected routes", async () => {
    await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer definitely.invalid.token")
      .expect(401);
  });

  test("profile endpoint requires a valid bearer token", async () => {
    const user = await addFan();
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "Boundary6!Password" })
      .expect(200);
    const response = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${login.body.token}`)
      .expect(200);
    expect(response.body.user).toMatchObject({ name: user.name, email: user.email, role: "fan" });
    expect(response.body.user.passwordHash).toBeUndefined();
  });

  test("non-admin users cannot pass admin authorization", async () => {
    const user = await addFan();
    const adminOnlyApp = express();
    adminOnlyApp.get("/admin", authenticate, authorize("admin"), (req, res) => res.json({ status: "admin" }));
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "Boundary6!Password" });

    await request(adminOnlyApp)
      .get("/admin")
      .set("Authorization", `Bearer ${login.body.token}`)
      .expect(403);
  });

  test("signup ignores attempts to escalate to admin", async () => {
    const response = await request(app)
      .post("/api/auth/signup")
      .send({ name: "New Fan", email: "fan@example.com", password: "Boundary6!Password", role: "admin" })
      .expect(201);
    expect(response.body.user.role).toBe("fan");
    expect(accounts.get("fan@example.com").role).toBe("fan");
  });
});
