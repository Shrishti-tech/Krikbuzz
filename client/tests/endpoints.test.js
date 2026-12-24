import test from "node:test";
import assert from "node:assert/strict";
import { normalizeApiUrl, toWebSocketUrl } from "../src/services/endpoints.js";

test("hosted https API maps to a wss WebSocket on the same host", () => {
  const api = normalizeApiUrl("https://krikbuzz-api.example.com/api/");
  assert.equal(api, "https://krikbuzz-api.example.com/api");
  const ws = toWebSocketUrl(api, "demo");
  assert.equal(ws.href, "wss://krikbuzz-api.example.com/ws?matchId=demo");
});

test("local development keeps http and ws", () => {
  const api = normalizeApiUrl("http://localhost:5000/api");
  assert.throws(() => normalizeApiUrl(undefined), /VITE_API_URL is not configured/);
  assert.equal(toWebSocketUrl(api, "demo").href, "ws://localhost:5000/ws?matchId=demo");
});

test("match ids are encoded and ports are preserved", () => {
  const ws = toWebSocketUrl("https://api.example.com:8443/api", "match 1&x");
  assert.equal(ws.protocol, "wss:");
  assert.equal(ws.host, "api.example.com:8443");
  assert.equal(ws.searchParams.get("matchId"), "match 1&x");
});
