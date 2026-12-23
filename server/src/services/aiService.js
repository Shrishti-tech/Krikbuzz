const { getEnv } = require("../config/env");

const PRIORITY = { moderation: 0, ask: 1, summary: 2, commentary: 3 };

class AiService {
  constructor(options = {}) {
    this.env = options.env || getEnv();
    this.fetch = options.fetch || globalThis.fetch;
    this.active = 0;
    this.queue = [];
    this.sequence = 0;
    this.metrics = {
      requests: 0,
      failures: 0,
      rejected: 0,
      inFlight: 0,
      queued: 0,
      latencyMs: { commentary: 0, ask: 0, moderation: 0, summary: 0 }
    };
  }

  isConfigured() {
    return this.env.AI_ENABLED && Boolean(this.env.GROQ_API_KEY);
  }

  status() {
    return {
      enabled: this.env.AI_ENABLED,
      configured: this.isConfigured(),
      model: this.env.GROQ_MODEL,
      moderationEnabled: this.env.AI_CHAT_MODERATION_ENABLED,
      inFlight: this.metrics.inFlight,
      queued: this.metrics.queued,
      requests: this.metrics.requests,
      failures: this.metrics.failures,
      rejected: this.metrics.rejected,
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
    if (this.queue.length >= this.env.AI_MAX_QUEUE) {
      this.metrics.rejected += 1;
      const error = new Error("AI request queue is full.");
      error.code = "AI_QUEUE_FULL";
      throw error;
    }

    return new Promise((resolve, reject) => {
      this.queue.push({
        task,
        priority: PRIORITY[task] ?? 2,
        sequence: this.sequence++,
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

  drain() {
    while (this.active < this.env.AI_MAX_CONCURRENCY && this.queue.length) {
      const request = this.queue.shift();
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
    const started = Date.now();
    this.metrics.requests += 1;
    this.metrics.requestsByTask = this.metrics.requestsByTask || {};
    this.metrics.requestsByTask[request.task] = (this.metrics.requestsByTask[request.task] || 0) + 1;
    try {
      return await this.callGroq(request);
    } catch (error) {
      this.metrics.failures += 1;
      throw error;
    } finally {
      this.metrics.latencyMs[request.task] = (this.metrics.latencyMs[request.task] || 0) + Date.now() - started;
    }
  }

  async callGroq(request) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.env.AI_REQUEST_TIMEOUT_MS);
      try {
        const response = await this.fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.env.GROQ_API_KEY}`,
            "content-type": "application/json"
          },
          body: JSON.stringify({
            model: this.env.GROQ_MODEL,
            temperature: 0.2,
            max_tokens: request.maxTokens,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: request.system },
              { role: "user", content: request.user }
            ]
          }),
          signal: controller.signal
        });
        if (!response.ok) {
          const error = new Error(`Groq returned HTTP ${response.status}.`);
          error.status = response.status;
          if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
            const retryAfter = Number(response.headers.get("retry-after"));
            await new Promise((resolve) => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 1000) : 150));
            lastError = error;
            continue;
          }
          throw error;
        }
        const payload = await response.json();
        const content = payload.choices?.[0]?.message?.content;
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
