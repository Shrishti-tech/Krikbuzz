const { randomUUID } = require("crypto");

// Identity of this API process for simulator leadership, fencing and logs. It must be unique
// per running process: replicas of one Railway service share every variable, including
// INSTANCE_ID, so the per-replica RAILWAY_REPLICA_ID is appended when Railway provides it.
function resolveInstanceId(configured = "", processEnv = process.env, uuid = randomUUID) {
  const replica = String(processEnv.RAILWAY_REPLICA_ID || "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 12);
  const parts = [configured, replica].filter(Boolean);
  return parts.length ? parts.join("-") : uuid();
}

module.exports = { resolveInstanceId };
