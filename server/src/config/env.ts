import net from "node:net";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().url().default("http://localhost:3000"),
  MONGODB_URI: z.string().trim().optional(),
  JWT_SECRET: z.string().trim().optional(),
  JWT_EXPIRES_IN: z.string().trim().default("7d"),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_EMBEDDING_MODEL: z.string().trim().default("gemini-embedding-001"),
  GEMINI_CHAT_MODEL: z.string().trim().default("gemini-3.5-flash-lite"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(768),
  VECTOR_INDEX_NAME: z
    .string()
    .trim()
    .default("document_chunks_vector_index"),
  VECTOR_INDEX_CACHE_TTL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3600000)
    .default(300000),
  RAG_SIMILARITY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.55),
  RAG_TOP_K: z.coerce.number().int().min(1).max(20).default(6),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  MAX_FILE_SIZE_MB: z.coerce.number().positive().default(10),
  MAX_PDF_PAGES: z.coerce.number().int().positive().default(100),
  MAX_EXTRACTED_TEXT_MB: z.coerce.number().positive().default(5),
  MAX_PDF_PARSE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  MAX_CONCURRENT_PDF_PARSES: z.coerce.number().int().min(1).max(16).default(3),
  TRUST_PROXY: z.string().trim().default("false"),
  RATE_LIMIT_STORE: z.enum(["mongodb", "memory"]).default("mongodb"),
  STORAGE_DIR: z.string().trim().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    "Invalid environment configuration:",
    parsed.error.flatten().fieldErrors
  );
  process.exit(1);
}

const isPlaceholder = (value: string | undefined): boolean => {
  if (!value) return true;
  return (
    value.includes("<username>") ||
    value.includes("replace-with-") ||
    value.trim().length === 0
  );
};

/**
 * Converts a duration string such as "7d", "24h", "30m", or "3600s" into milliseconds.
 */
export function parseDurationToMs(duration: string, fallbackMs: number): number {
  const trimmed = duration.trim();
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(trimmed);
  if (!match) {
    return fallbackMs;
  }

  const value = Number(match[1]);
  const unit = (match[2] || "s").toLowerCase();

  switch (unit) {
    case "ms":
      return value;
    case "s":
      return value * 1000;
    case "m":
      return value * 60 * 1000;
    case "h":
      return value * 60 * 60 * 1000;
    case "d":
      return value * 24 * 60 * 60 * 1000;
    default:
      return fallbackMs;
  }
}

const TRUSTED_PROXY_KEYWORDS = new Set([
  "loopback",
  "linklocal",
  "uniquelocal",
]);

function isValidProxyToken(token: string): boolean {
  if (TRUSTED_PROXY_KEYWORDS.has(token.toLowerCase())) {
    return true;
  }

  const slashIdx = token.indexOf("/");
  if (slashIdx === -1) {
    return net.isIP(token) !== 0;
  }

  const ipPart = token.slice(0, slashIdx);
  const prefixRaw = token.slice(slashIdx + 1);
  if (!/^\d+$/.test(prefixRaw)) {
    return false;
  }

  const prefix = Number(prefixRaw);
  const ipVersion = net.isIP(ipPart);
  if (ipVersion === 4) {
    return prefix >= 0 && prefix <= 32;
  }
  if (ipVersion === 6) {
    return prefix >= 0 && prefix <= 128;
  }
  return false;
}

/**
 * Parses TRUST_PROXY safely without ever allowing blanket proxy trust (`true`).
 */
export function parseTrustProxySetting(
  rawValue: string
): boolean | number | string | string[] {
  const trimmed = rawValue.trim();
  const lower = trimmed.toLowerCase();

  if (lower === "" || lower === "false" || lower === "0") {
    return false;
  }

  if (lower === "true") {
    throw new Error(
      "TRUST_PROXY='true' is disallowed because it trusts arbitrary forwarding headers. Use 'false', a hop count (1-5), 'loopback', or explicit proxy IPs/CIDRs."
    );
  }

  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops < 0 || hops > 5) {
      throw new Error(
        "TRUST_PROXY hop count must be between 0 and 5."
      );
    }
    return hops === 0 ? false : hops;
  }

  const tokens = trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  if (tokens.length === 0 || !tokens.every(isValidProxyToken)) {
    throw new Error(
      "TRUST_PROXY must be 'false', a hop count (1-5), 'loopback'/'linklocal'/'uniquelocal', or comma-separated proxy IPs/CIDRs."
    );
  }

  if (tokens.length === 1) {
    return TRUSTED_PROXY_KEYWORDS.has(tokens[0].toLowerCase())
      ? tokens[0].toLowerCase()
      : tokens[0];
  }

  return tokens.map((token) =>
    TRUSTED_PROXY_KEYWORDS.has(token.toLowerCase()) ? token.toLowerCase() : token
  );
}

let trustProxyConfig: boolean | number | string | string[];
try {
  trustProxyConfig = parseTrustProxySetting(parsed.data.TRUST_PROXY);
} catch (error) {
  console.error(
    "Invalid TRUST_PROXY configuration:",
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
}

let storageRootDir: string;
if (parsed.data.STORAGE_DIR && parsed.data.STORAGE_DIR.length > 0) {
  storageRootDir = path.resolve(parsed.data.STORAGE_DIR);
} else {
  storageRootDir = path.resolve(process.cwd(), "storage");
}

export const env = {
  nodeEnv: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  clientUrl: parsed.data.CLIENT_URL.replace(/\/$/, ""),
  mongodbUri: isPlaceholder(parsed.data.MONGODB_URI)
    ? undefined
    : parsed.data.MONGODB_URI,
  jwtSecret: isPlaceholder(parsed.data.JWT_SECRET)
    ? undefined
    : parsed.data.JWT_SECRET,
  jwtExpiresIn: parsed.data.JWT_EXPIRES_IN,
  jwtCookieMaxAgeMs: parseDurationToMs(
    parsed.data.JWT_EXPIRES_IN,
    7 * 24 * 60 * 60 * 1000
  ),
  geminiApiKey: isPlaceholder(parsed.data.GEMINI_API_KEY)
    ? undefined
    : parsed.data.GEMINI_API_KEY,
  geminiEmbeddingModel: parsed.data.GEMINI_EMBEDDING_MODEL,
  geminiChatModel: parsed.data.GEMINI_CHAT_MODEL,
  embeddingDimensions: parsed.data.EMBEDDING_DIMENSIONS,
  vectorIndexName: parsed.data.VECTOR_INDEX_NAME,
  vectorIndexCacheTtlMs: parsed.data.VECTOR_INDEX_CACHE_TTL_MS,
  ragSimilarityThreshold: parsed.data.RAG_SIMILARITY_THRESHOLD,
  ragTopK: parsed.data.RAG_TOP_K,
  geminiTimeoutMs: parsed.data.GEMINI_TIMEOUT_MS,
  maxFileSizeMb: parsed.data.MAX_FILE_SIZE_MB,
  maxFileSizeBytes: Math.floor(parsed.data.MAX_FILE_SIZE_MB * 1024 * 1024),
  maxPdfPages: parsed.data.MAX_PDF_PAGES,
  maxExtractedTextBytes: Math.floor(
    parsed.data.MAX_EXTRACTED_TEXT_MB * 1024 * 1024
  ),
  maxPdfParseTimeoutMs: parsed.data.MAX_PDF_PARSE_TIMEOUT_MS,
  maxConcurrentPdfParses: parsed.data.MAX_CONCURRENT_PDF_PARSES,
  trustProxy: trustProxyConfig,
  rateLimitStore: parsed.data.RATE_LIMIT_STORE,
  storageRootDir,
  uploadsDir: path.join(storageRootDir, "uploads"),
  tempUploadsDir: path.join(storageRootDir, "tmp"),
};

/**
 * Ensures required database and JWT secrets are configured before server startup.
 */
export function assertCoreRuntimeSecrets(): void {
  if (!env.mongodbUri) {
    throw new Error(
      "MONGODB_URI is missing or still a placeholder in server/.env."
    );
  }
  if (!env.jwtSecret || env.jwtSecret.length < 32) {
    throw new Error(
      "JWT_SECRET must be configured in server/.env with at least 32 characters."
    );
  }
}
