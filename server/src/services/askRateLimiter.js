class AskRateLimiter {
  constructor({ limit = 10, windowMs = 60_000, now = Date.now } = {}) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.requests = new Map();
  }

  check(key) {
    const now = this.now();
    if (!this.requests.has(key) && this.requests.size >= 10000) this.cleanup();
    if (!this.requests.has(key) && this.requests.size >= 10000) {
      return { allowed: false, retryAfterSeconds: Math.ceil(this.windowMs / 1000) };
    }
    const recent = (this.requests.get(key) || []).filter((timestamp) => now - timestamp < this.windowMs);
    if (recent.length >= this.limit) {
      this.requests.set(key, recent);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000)) };
    }
    recent.push(now);
    this.requests.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  cleanup() {
    const cutoff = this.now() - this.windowMs;
    for (const [key, timestamps] of this.requests) {
      const current = timestamps.filter((timestamp) => timestamp >= cutoff);
      if (current.length) this.requests.set(key, current);
      else this.requests.delete(key);
    }
  }
}

module.exports = { AskRateLimiter };
