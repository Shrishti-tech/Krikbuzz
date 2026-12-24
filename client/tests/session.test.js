import test from "node:test";
import assert from "node:assert/strict";
import { shouldEndSession } from "../src/services/session.js";

test("an explicitly rejected token ends the session", () => {
  assert.equal(shouldEndSession({ response: { status: 401 } }), true);
  assert.equal(shouldEndSession({ response: { status: 403 } }), true);
});

test("offline, timeouts and server errors keep the cached session", () => {
  assert.equal(shouldEndSession({ code: "ERR_NETWORK", message: "Network Error" }), false);
  assert.equal(shouldEndSession({ code: "ECONNABORTED" }), false);
  assert.equal(shouldEndSession({ response: { status: 502 } }), false);
  assert.equal(shouldEndSession({ response: { status: 503 } }), false);
  assert.equal(shouldEndSession(undefined), false);
});
