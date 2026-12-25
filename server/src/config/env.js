const dotenv = require("dotenv");
const { z } = require("zod");

dotenv.config({ path: process.env.ENV_FILE || undefined });

const JWT_SECRET_PLACEHOLDER = "replace-with-a-long-random-secret-at-least-32-characters";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseOrigins(value) {
  return String(value || "").split(",").map((origin) => origin.trim()).filter(Boolean);
}

// An allowed origin is scheme + host (+ port) exactly as a browser sends it, with no path.
function originProblem(origin, production) {
  if (origin === "*") return production ? "'*' is not allowed in production" : null;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return `'${origin}' is not a valid origin`;
  }
  if (parsed.origin !== origin) return `'${origin}' must be only scheme://host[:port] with no path or trailing slash`;
  if (production && parsed.protocol !== "https:" && !LOCAL_HOSTS.has(parsed.hostname)) {
    return `'${origin}' must use https:// in production`;
  }
  return null;
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Number of reverse-proxy hops in front of the API (hosting platforms add one).
  // Unset: 1 in production, 0 otherwise. Required for correct per-client IP rate limits.
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).optional(),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  REDIS_URL: z.string().trim().default("").refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      if (!parsed.hostname) return false;
      if (parsed.protocol === "rediss:") return true;
      // Plain redis:// only inside Railway's private network, whose service-to-service traffic is
      // carried over encrypted WireGuard tunnels and never leaves the project. Every other host,
      // including any public endpoint, must use TLS.
      return parsed.protocol === "redis:" && parsed.hostname.endsWith(".railway.internal");
    } catch {
      return false;
    }
  }, "REDIS_URL must be a TLS rediss:// URL (plain redis:// is accepted only for *.railway.internal private-network hosts), not a CLI command"),
  AI_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  AI_CHAT_MODERATION_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  AI_COMMENTARY_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  AI_PRIMARY_PROVIDER: z.enum(["groq", "gemini", "openrouter", "openai-compatible"]).default("groq"),
  AI_SECONDARY_PROVIDER: z.enum(["none", "groq", "gemini", "openrouter", "openai-compatible"]).default("none"),
  GROQ_API_KEY: z.string().trim().default(""),
  GROQ_MODEL: z.string().trim().min(1).default("openai/gpt-oss-120b"),
  GEMINI_API_KEY: z.string().trim().default(""),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-2.5-flash"),
  GEMINI_API_BASE_URL: z.string().trim().default("https://generativelanguage.googleapis.com/v1beta/openai").refine((value) => {
    try { const parsed = new URL(value); return parsed.protocol === "https:" || (parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname)); }
    catch { return false; }
  }, "GEMINI_API_BASE_URL must be an https:// URL"),
  OPENROUTER_API_KEY: z.string().trim().default(""),
  OPENROUTER_MODEL: z.string().trim().min(1).default("meta-llama/llama-3.3-70b-instruct"),
  OPENROUTER_API_BASE_URL: z.string().trim().default("https://openrouter.ai/api/v1").refine((value) => {
    try { const parsed = new URL(value); return parsed.protocol === "https:" || (parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname)); }
    catch { return false; }
  }, "OPENROUTER_API_BASE_URL must be an https:// URL"),
  OPENAI_COMPATIBLE_API_KEY: z.string().trim().default(""),
  OPENAI_COMPATIBLE_MODEL: z.string().trim().min(1).default(""),
  OPENAI_COMPATIBLE_API_BASE_URL: z.string().trim().default(""),
  AI_COMMENTARY_MODEL: z.string().trim().default(""),
  AI_MODERATION_MODEL: z.string().trim().default(""),
  AI_ASK_MODEL: z.string().trim().default(""),
  AI_SUMMARY_MODEL: z.string().trim().default(""),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(6),
  AI_MAX_QUEUE: z.coerce.number().int().min(1).max(1000).default(100),
  AI_REQUESTS_PER_MINUTE: z.coerce.number().int().min(0).max(10000).default(10),
  AI_DAILY_RESERVE: z.coerce.number().int().min(0).max(100000).default(30),
  GROQ_API_BASE_URL: z.string().trim().default("https://api.groq.com/openai/v1").refine((value) => {
    try {
      const parsed = new URL(value);
      // Plain HTTP is accepted only for a local mock provider used in tests.
      return parsed.protocol === "https:" ||
        (parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname));
    } catch {
      return false;
    }
  }, "GROQ_API_BASE_URL must be an https:// URL (http:// is allowed only for localhost mocks)"),
  VAPID_PUBLIC_KEY: z.string().trim().default(""),
  VAPID_PRIVATE_KEY: z.string().trim().default(""),
  VAPID_SUBJECT: z.string().trim().default(""),
  RUNTIME_MODE: z.enum(["distributed", "single-instance"]).default("distributed"),
  REDIS_KEY_PREFIX: z.string().trim().regex(/^[A-Za-z0-9_-][A-Za-z0-9:_-]{0,63}$/, "REDIS_KEY_PREFIX may contain only letters, digits, ':', '_' and '-'").default("krikbuzz"),
  INSTANCE_ID: z.string().trim().regex(/^[A-Za-z0-9_.-]{0,64}$/, "INSTANCE_ID may contain only letters, digits, '.', '_' and '-'").default(""),
  SIMULATOR_LEASE_MS: z.coerce.number().int().min(3000).max(120000).default(10000),
  SIMULATOR_LEADER_POLL_MS: z.coerce.number().int().min(250).max(60000).default(3000)
}).superRefine((env, context) => {
  const production = env.NODE_ENV === "production";
  const origins = parseOrigins(env.CLIENT_ORIGIN);
  if (!origins.length) context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: "at least one origin is required" });
  for (const origin of origins) {
    const problem = originProblem(origin, production);
    if (problem) context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: problem });
  }
  if (production && env.JWT_SECRET === JWT_SECRET_PLACEHOLDER) {
    context.addIssue({ code: "custom", path: ["JWT_SECRET"], message: "replace the example value with a long random secret" });
  }
}).refine((env) => env.SIMULATOR_LEADER_POLL_MS * 2 < env.SIMULATOR_LEASE_MS, {
  message: "SIMULATOR_LEADER_POLL_MS must be less than half of SIMULATOR_LEASE_MS so the lease is renewed before it expires",
  path: ["SIMULATOR_LEADER_POLL_MS"]
}).refine((env) => Boolean(env.VAPID_PUBLIC_KEY) === Boolean(env.VAPID_PRIVATE_KEY), {
  message: "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured together",
  path: ["VAPID_PUBLIC_KEY"]
}).refine((env) => !env.VAPID_PUBLIC_KEY || /^(https:\/\/|mailto:)/.test(env.VAPID_SUBJECT), {
  message: "VAPID_SUBJECT must be an https:// URL or mailto: address when push is enabled",
  path: ["VAPID_SUBJECT"]
});

function getEnv() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const env = parsed.data;
  env.TRUST_PROXY = env.TRUST_PROXY ?? (env.NODE_ENV === "production" ? 1 : 0);
  env.allowedOrigins = parseOrigins(env.CLIENT_ORIGIN);
  return env;
}

module.exports = { getEnv, parseOrigins };
