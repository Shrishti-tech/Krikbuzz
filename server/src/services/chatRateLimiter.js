class ChatRateLimiter {
  constructor({ limit = 5, windowMs = 10_000, maxKeys = 10_000 } = {}) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.windows = new Map();
  }

  check(userId) {
    const now = Date.now();
    const key = String(userId);
    let timestamps = this.windows.get(key) || [];
    timestamps = timestamps.filter((timestamp) => now - timestamp < this.windowMs);

    if (timestamps.length >= this.limit) {
      this.windows.set(key, timestamps);
      const retryAfterMs = Math.max(0, this.windowMs - (now - timestamps[0]));
      return { allowed: false, retryAfterMs, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
    }

    timestamps.push(now);
    if (this.windows.size >= this.maxKeys && !this.windows.has(key)) {
      const oldestKey = this.windows.keys().next().value;
      this.windows.delete(oldestKey);
    }
    this.windows.set(key, timestamps);
    return { allowed: true, retryAfterMs: 0, retryAfterSeconds: 0 };
  }

  cleanup(now = Date.now()) {
    for (const [key, timestamps] of this.windows.entries()) {
      if (!timestamps.some((timestamp) => now - timestamp < this.windowMs)) this.windows.delete(key);
    }
  }
}

module.exports = { ChatRateLimiter };
