const dotenv = require("dotenv");
const { z } = require("zod");

dotenv.config({ path: process.env.ENV_FILE || undefined });

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  REDIS_URL: z.string().trim().default("").refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "rediss:" && Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }, "REDIS_URL must be a TLS rediss:// URL, not a CLI command"),
  AI_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  AI_CHAT_MODERATION_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  AI_COMMENTARY_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  GROQ_API_KEY: z.string().trim().default(""),
  GROQ_MODEL: z.string().trim().min(1).default("openai/gpt-oss-120b"),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(6),
  AI_MAX_QUEUE: z.coerce.number().int().min(1).max(1000).default(100),
  AI_REQUESTS_PER_MINUTE: z.coerce.number().int().min(0).max(10000).default(10),
  AI_DAILY_RESERVE: z.coerce.number().int().min(0).max(100000).default(30)
});

function getEnv() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

module.exports = { getEnv };
