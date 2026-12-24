const { randomUUID, createHash } = require("crypto");
const { backgroundBudget } = require("./aiBudget");

const RENEW_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;
const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;
const RATE_LIMIT_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call("ZREMRANGEBYSCORE", key, "-inf", now - window)
local count = redis.call("ZCARD", key)
if count >= limit then
  local first = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  local retry = math.max(1, math.ceil((tonumber(first[2]) + window - now) / 1000))
  return {0, retry}
end
redis.call("ZADD", key, now, member)
redis.call("PEXPIRE", key, window)
return {1, 0}
`;
const AI_ADMISSION_SCRIPT = `
local requests = KEYS[1]
local inflight = KEYS[2]
local daily = KEYS[3]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local rpm = tonumber(ARGV[3])
local background_limit = tonumber(ARGV[4])
local reserve = tonumber(ARGV[5])
local task = ARGV[6]
local token = ARGV[7]
local max_inflight = tonumber(ARGV[8])
local permit_ttl = tonumber(ARGV[9])
redis.call("ZREMRANGEBYSCORE", requests, "-inf", now - window)
redis.call("ZREMRANGEBYSCORE", inflight, "-inf", now)
local used = redis.call("ZCARD", requests)
local daily_remaining = tonumber(redis.call("GET", daily) or "-1")
if (task == "commentary" or task == "summary") and daily_remaining >= 0 and daily_remaining <= reserve then
  return {0, 0, "daily"}
end
local count = redis.call("ZCARD", inflight)
if max_inflight > 0 and count >= max_inflight then
  return {0, 1, "busy"}
end
if rpm > 0 and used >= rpm then
  local first = redis.call("ZRANGE", requests, 0, 0, "WITHSCORES")
  local retry = math.max(1, math.ceil((tonumber(first[2]) + window - now) / 1000))
  return {0, retry, "rpm"}
end
if (task == "commentary" or task == "summary") and background_limit >= 0 and used >= background_limit then
  return {0, 0, "background"}
end
redis.call("ZADD", requests, now, token)
redis.call("PEXPIRE", requests, window)
redis.call("ZADD", inflight, now + permit_ttl, token)
redis.call("PEXPIRE", inflight, permit_ttl * 2)
return {1, 0, "ok"}
`;
const AI_RELEASE_SCRIPT = `return redis.call("ZREM", KEYS[1], ARGV[1])`;
const AI_DAILY_SCRIPT = `
local current = tonumber(redis.call("GET", KEYS[1]) or "-1")
local reported = tonumber(ARGV[1])
if reported >= 0 and (current < 0 or reported < current) then
  redis.call("SET", KEYS[1], reported, "EX", ARGV[2])
  return reported
end
return current
`;

class RedisLeaseManager {
  constructor(client, { retryMs = 100, maxWaitMs = 5000, prefix = "krikbuzz" } = {}) {
    this.client = client;
    this.prefix = prefix;
    this.retryMs = retryMs;
    this.maxWaitMs = maxWaitMs;
  }

  async acquire(name, { ttlMs = 10000, waitMs = this.maxWaitMs } = {}) {
    const key = `${this.prefix}:lock:${name}`;
    const token = randomUUID();
    const expiresAt = Date.now() + waitMs;
    do {
      let result;
      try {
        result = await this.client.set(key, token, { NX: true, PX: ttlMs });
      } catch {
        const error = new Error("Distributed lock service is unavailable.");
        error.status = 503;
        error.code = "REDIS_LOCK_UNAVAILABLE";
        throw error;
      }
      if (result === "OK") return { key, token, ttlMs, lost: false };
      if (Date.now() >= expiresAt) break;
      await new Promise((resolve) => setTimeout(resolve, this.retryMs));
    } while (true);
    const error = new Error("Distributed lock is currently held.");
    error.status = 503;
    error.code = "REDIS_LOCK_BUSY";
    throw error;
  }

  async renew(lease) {
    let renewed;
    try {
      renewed = await this.client.eval(RENEW_SCRIPT, {
        keys: [lease.key],
        arguments: [lease.token, String(lease.ttlMs)]
      });
    } catch {
      const error = new Error("Distributed lock renewal failed.");
      error.status = 503;
      error.code = "REDIS_LOCK_UNAVAILABLE";
      throw error;
    }
    if (renewed !== 1) lease.lost = true;
    return renewed === 1;
  }

  async release(lease) {
    let released;
    try {
      released = await this.client.eval(RELEASE_SCRIPT, {
        keys: [lease.key],
        arguments: [lease.token]
      });
    } catch {
      const error = new Error("Distributed lock release failed.");
      error.status = 503;
      error.code = "REDIS_LOCK_UNAVAILABLE";
      throw error;
    }
    return released === 1;
  }

  async runExclusive(name, operation, { ttlMs = 15000, waitMs = this.maxWaitMs } = {}) {
    const lease = await this.acquire(name, { ttlMs, waitMs });
    let renewing = false;
    const timer = setInterval(async () => {
      if (renewing || lease.lost) return;
      renewing = true;
      try {
        await this.renew(lease);
      } catch {
        lease.lost = true;
      } finally {
        renewing = false;
      }
    }, Math.floor(ttlMs / 3));
    timer.unref?.();
    try {
      const result = await operation(lease);
      if (lease.lost) {
        const error = new Error("Distributed lock expired while the operation was running.");
        error.status = 503;
        error.code = "REDIS_LOCK_LOST";
        throw error;
      }
      return result;
    } finally {
      clearInterval(timer);
      await this.release(lease).catch((error) => {
        console.error("Distributed lock release failed:", error.code || "REDIS_LOCK_UNAVAILABLE");
      });
    }
  }
}

class RedisRateLimiter {
  constructor(client, { now = Date.now, prefix = "krikbuzz" } = {}) {
    this.client = client;
    this.prefix = prefix;
    this.now = now;
  }

  async check(scope, identity, { limit, windowMs }) {
    const digest = createHash("sha256").update(String(identity)).digest("hex");
    const key = `${this.prefix}:rate:${scope}:${digest}`;
    const member = `${this.now()}:${randomUUID()}`;
    let result;
    try {
      result = await this.client.eval(RATE_LIMIT_SCRIPT, {
        keys: [key],
        arguments: [String(this.now()), String(windowMs), String(limit), member]
      });
    } catch {
      const error = new Error("Distributed rate limiting is unavailable.");
      error.status = 503;
      error.code = "REDIS_RATE_LIMIT_UNAVAILABLE";
      throw error;
    }
    const [allowed, retryAfterSeconds] = result;
    return { allowed: Number(allowed) === 1, retryAfterSeconds: Number(retryAfterSeconds) || 0 };
  }
}

class RedisAiCoordinator {
  constructor(client, {
    rpm,
    dailyReserve,
    maxConcurrency,
    now = Date.now,
    prefix = "krikbuzz"
  }) {
    this.client = client;
    this.keyPrefix = prefix;
    this.rpm = Number(rpm) || 0;
    this.dailyReserve = Number(dailyReserve) || 0;
    this.maxConcurrency = Number(maxConcurrency) || 0;
    this.now = now;
  }

  getKeys(model) {
    const modelId = createHash("sha256").update(String(model)).digest("hex");
    const prefix = `${this.keyPrefix}:ai:${modelId}`;
    const utcDay = new Date(this.now()).toISOString().slice(0, 10);
    return {
      requests: `${prefix}:requests`,
      inflight: `${prefix}:inflight`,
      daily: `${prefix}:daily:${utcDay}`
    };
  }

  async acquire(task, model) {
    const token = randomUUID();
    const keys = this.getKeys(model);
    // Same per-task background budget as the single-process admission check.
    const budget = (task === "commentary" || task === "summary")
      ? backgroundBudget(task, this.rpm, this.dailyReserve)
      : { perMinute: Infinity, dailyFloor: this.dailyReserve };
    const backgroundLimit = Number.isFinite(budget.perMinute) ? budget.perMinute : -1;
    let result;
    try {
      result = await this.client.eval(AI_ADMISSION_SCRIPT, {
        keys: [keys.requests, keys.inflight, keys.daily],
        arguments: [
          String(this.now()),
          "60000",
          String(this.rpm),
          String(backgroundLimit),
          String(budget.dailyFloor),
          task,
          token,
          String(this.maxConcurrency),
          "30000"
        ]
      });
    } catch {
      const error = new Error("Shared AI request coordination is unavailable.");
      error.status = 503;
      error.code = "AI_COORDINATION_UNAVAILABLE";
      throw error;
    }
    const [allowed, retryAfter, reason] = result;
    if (Number(allowed) !== 1) {
      const error = new Error(reason === "daily" || reason === "background"
        ? "Shared AI budget is reserved for fan-facing requests."
        : "Shared AI provider capacity is exhausted.");
      error.status = 503;
      error.code = reason === "daily" || reason === "background" ? "AI_BUDGET" : "AI_RATE_LIMITED";
      if (Number(retryAfter) > 0) error.retryAfter = Number(retryAfter);
      throw error;
    }
    return { token, inflightKey: keys.inflight };
  }

  async release(permit) {
    try {
      await this.client.eval(AI_RELEASE_SCRIPT, {
        keys: [permit.inflightKey],
        arguments: [permit.token]
      });
    } catch {
      const error = new Error("Shared AI request permit release failed.");
      error.code = "AI_COORDINATION_UNAVAILABLE";
      throw error;
    }
  }

  async updateDailyRemaining(model, remaining) {
    const value = Number(remaining);
    if (!Number.isFinite(value) || value < 0) return;
    const { daily } = this.getKeys(model);
    try {
      await this.client.eval(AI_DAILY_SCRIPT, {
        keys: [daily],
        arguments: [String(value), "86400"]
      });
    } catch {
      const error = new Error("Shared AI daily budget update failed.");
      error.code = "AI_COORDINATION_UNAVAILABLE";
      throw error;
    }
  }
}

module.exports = { RedisLeaseManager, RedisRateLimiter, RedisAiCoordinator };
