const { getEnv } = require("../config/env");

const PRIORITY = { moderation: 0, ask: 1, summary: 2, commentary: 3 };
// Commentary and summaries are optional enrichment with deterministic fallbacks; moderation
// and fan questions are user-facing. Background work is skipped rather than queued whenever it
// would compete with user-facing requests for the provider's request budget.
const BACKGROUND_TASKS = new Set(["commentary", "summary"]);
const MINUTE_MS = 60_000;

function budgetError(code, message, retryAfterSeconds) {
  const error = new Error(message);
  error.code = code;
  if (retryAfterSeconds) error.retryAfter = retryAfterSeconds;
  return error;
}

function parseRetryAfter(response) {
  const value = Number(response.headers?.get?.("retry-after"));
  return Number.isFinite(value) && value > 0 ? value : null;
}

class AiService {
  constructor(options = {}) {
    this.env = options.env || getEnv();
    this.fetch = options.fetch || globalThis.fetch;
    this.now = options.now || Date.now;
    this.coordinator = options.coordinator || null;
    this.active = 0;
    this.queue = [];
    this.sequence = 0;
    this.startedAt = [];
    this.cooldownUntil = 0;
    this.dailyRemaining = null;
    this.drainTimer = null;
    this.metrics = {
      requests: 0,
      failures: 0,
      rejected: 0,
      skipped: 0,
      rateLimited: 0,
      inFlight: 0,
      queued: 0,
      latencyMs: { commentary: 0, ask: 0, moderation: 0, summary: 0 }
    };
  }

  isConfigured() {
    return this.env.AI_ENABLED && Boolean(this.env.GROQ_API_KEY);
  }

  setCoordinator(coordinator) {
    this.coordinator = coordinator;
  }

  commentaryActive() {
    return this.isConfigured() && this.env.AI_COMMENTARY_ENABLED !== false;
  }

  requestsPerMinute() {
    return Number(this.env.AI_REQUESTS_PER_MINUTE) || 0;
  }

  recentRequestCount() {
    const cutoff = this.now() - MINUTE_MS;
    while (this.startedAt.length && this.startedAt[0] <= cutoff) this.startedAt.shift();
    return this.startedAt.length;
  }

  cooldownSeconds() {
    const remaining = this.cooldownUntil - this.now();
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  }

  // Returns an error when the request must not be sent now, or null when it may start.
  admission(task, { queued }) {
    const cooldown = this.cooldownSeconds();
    if (cooldown) return budgetError("AI_RATE_LIMITED", "AI provider rate limit is cooling down.", cooldown);
    const rpm = this.requestsPerMinute();
    if (!BACKGROUND_TASKS.has(task)) {
      if (!rpm || this.recentRequestCount() + this.active < rpm) return null;
      // A fan is waiting on this request: queue it only if a slot frees up soon.
      const waitMs = (this.startedAt[0] ?? this.now()) + MINUTE_MS - this.now();
      const maxWaitMs = this.env.AI_REQUEST_TIMEOUT_MS || 8000;
      return waitMs > maxWaitMs
        ? budgetError("AI_RATE_LIMITED", "AI per-minute request budget is exhausted.", Math.ceil(waitMs / 1000))
        : null;
    }
    const reserve = Number(this.env.AI_DAILY_RESERVE) || 0;
    if (this.dailyRemaining !== null && this.dailyRemaining <= reserve) {
      return budgetError("AI_BUDGET", "AI daily request budget is reserved for moderation and questions.");
    }
    // Leave a third of each minute's budget for moderation and questions.
    const backgroundLimit = rpm ? Math.max(1, Math.floor((rpm * 2) / 3)) : Infinity;
    const used = this.recentRequestCount() + this.active + (queued ? this.queue.length : 0);
    if (used >= backgroundLimit) return budgetError("AI_BUDGET", "AI per-minute budget is reserved for moderation and questions.");
    return null;
  }

  status() {
    return {
      enabled: this.env.AI_ENABLED,
      configured: this.isConfigured(),
      model: this.env.GROQ_MODEL,
      moderationEnabled: this.env.AI_CHAT_MODERATION_ENABLED,
      commentaryEnabled: this.env.AI_COMMENTARY_ENABLED !== false,
      requestsPerMinuteLimit: this.requestsPerMinute() || null,
      requestsLastMinute: this.recentRequestCount(),
      providerDailyRequestsRemaining: this.dailyRemaining,
      cooldownSeconds: this.cooldownSeconds(),
      sharedCoordinator: Boolean(this.coordinator),
      inFlight: this.metrics.inFlight,
      queued: this.metrics.queued,
      requests: this.metrics.requests,
      failures: this.metrics.failures,
      rejected: this.metrics.rejected,
      skipped: this.metrics.skipped,
      rateLimited: this.metrics.rateLimited,
      averageLatencyMs: Object.fromEntries(
        Object.entries(this.metrics.latencyMs).map(([task, total]) => [
          task,
          this.metrics.requestsByTask?.[task] ? Math.round(total / this.metrics.requestsByTask[task]) : 0
        ])
      )
    };
  }

  async completeJson(task, { system, user, maxTokens = 240 }) {
    if (!this.isConfigured()) throw new Error("AI provider is not configured.");
    if (typeof this.fetch !== "function") throw new Error("This Node.js runtime does not provide fetch.");
    const denied = this.admission(task, { queued: true });
    if (denied) {
      this.metrics.skipped += 1;
      throw denied;
    }
    if (this.queue.length >= this.env.AI_MAX_QUEUE) {
      this.metrics.rejected += 1;
      throw budgetError("AI_QUEUE_FULL", "AI request queue is full.");
    }

    return new Promise((resolve, reject) => {
      this.queue.push({
        task,
        priority: PRIORITY[task] ?? 2,
        sequence: this.sequence++,
        enqueuedAt: this.now(),
        system,
        user,
        maxTokens,
        resolve,
        reject
      });
      this.queue.sort((a, b) => a.priority - b.priority || a.sequence - b.sequence);
      this.metrics.queued = this.queue.length;
      this.drain();
    });
  }

  scheduleDrain(delayMs) {
    if (this.drainTimer) return;
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      this.drain();
    }, Math.max(delayMs, 10));
    this.drainTimer.unref?.();
  }

  drain() {
    while (this.active < this.env.AI_MAX_CONCURRENCY && this.queue.length) {
      const request = this.queue[0];
      const denied = this.admission(request.task, { queued: false });
      const timeoutMs = this.env.AI_REQUEST_TIMEOUT_MS || 8000;
      if (denied || this.now() - request.enqueuedAt > timeoutMs * 2) {
        this.queue.shift();
        this.metrics.queued = this.queue.length;
        this.metrics.skipped += 1;
        request.reject(denied || budgetError("AI_QUEUE_TIMEOUT", "AI request waited too long for provider capacity."));
        continue;
      }
      const rpm = this.requestsPerMinute();
      if (rpm && this.recentRequestCount() + this.active >= rpm) {
        // Wait for the oldest request in the window to age out.
        this.scheduleDrain((this.startedAt[0] ?? this.now()) + MINUTE_MS - this.now());
        return;
      }
      this.queue.shift();
      this.metrics.queued = this.queue.length;
      this.active += 1;
      this.metrics.inFlight = this.active;
      this.run(request).then(request.resolve, request.reject).finally(() => {
        this.active -= 1;
        this.metrics.inFlight = this.active;
        this.drain();
      });
    }
  }

  async run(request) {
    const started = this.now();
    let permit;
    if (this.coordinator) permit = await this.coordinator.acquire(request.task, this.env.GROQ_MODEL);
    this.startedAt.push(started);
    this.metrics.requests += 1;
    this.metrics.requestsByTask = this.metrics.requestsByTask || {};
    this.metrics.requestsByTask[request.task] = (this.metrics.requestsByTask[request.task] || 0) + 1;
    try {
      return await this.callGroq(request);
    } catch (error) {
      this.metrics.failures += 1;
      throw error;
    } finally {
      this.metrics.latencyMs[request.task] = (this.metrics.latencyMs[request.task] || 0) + this.now() - started;
      if (permit) {
        await this.coordinator.release(permit).catch((error) => {
          console.error("Shared AI permit release failed:", error.code || "REDIS_UNAVAILABLE");
        });
      }
    }
  }

  buildBody(request) {
    const reasoning = /^openai\/gpt-oss/.test(this.env.GROQ_MODEL);
    return {
      model: this.env.GROQ_MODEL,
      temperature: 0.2,
      // Reasoning models spend completion tokens on hidden reasoning; keep it short and
      // add headroom so the JSON answer is not truncated.
      max_tokens: reasoning ? request.maxTokens + 256 : request.maxTokens,
      ...(reasoning ? { reasoning_effort: "low", include_reasoning: false } : {}),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user }
      ]
    };
  }

  async recordProviderHeaders(response) {
    const remaining = Number(response.headers?.get?.("x-ratelimit-remaining-requests"));
    if (response.headers?.get?.("x-ratelimit-remaining-requests") != null && Number.isFinite(remaining)) {
      this.dailyRemaining = remaining;
      if (this.coordinator) {
        await this.coordinator.updateDailyRemaining(this.env.GROQ_MODEL, remaining);
      }
    }
  }

  async callGroq(request) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.env.AI_REQUEST_TIMEOUT_MS);
      try {
        const baseUrl = (this.env.GROQ_API_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
        const response = await this.fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.env.GROQ_API_KEY}`,
            "content-type": "application/json"
          },
          body: JSON.stringify(this.buildBody(request)),
          signal: controller.signal
        });
        await this.recordProviderHeaders(response);
        if (!response.ok) {
          const error = new Error(`Groq returned HTTP ${response.status}.`);
          error.status = response.status;
          if (response.status === 429) {
            // Retrying inside the limit window only burns more of the quota: back off instead.
            const retryAfter = parseRetryAfter(response) || 60;
            this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + retryAfter * 1000);
            this.metrics.rateLimited += 1;
            error.code = "AI_RATE_LIMITED";
            error.retryAfter = Math.ceil(retryAfter);
            throw error;
          }
          if (attempt === 0 && response.status >= 500) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            lastError = error;
            continue;
          }
          throw error;
        }
        const payload = await response.json();
        const choice = payload.choices?.[0];
        if (choice?.finish_reason === "length") throw new Error("Groq response was truncated by the token limit.");
        const content = choice?.message?.content;
        if (typeof content !== "string") throw new Error("Groq returned an empty response.");
        return JSON.parse(content);
      } catch (error) {
        lastError = error;
        if (attempt === 0 && (error.name === "AbortError" || error.code === "ECONNRESET" || error.code === "ETIMEDOUT")) continue;
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }
    throw lastError;
  }
}

const aiService = new AiService();
module.exports = { AiService, aiService };
