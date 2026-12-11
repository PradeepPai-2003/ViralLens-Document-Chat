import { env } from "../config/env";

type LogLevel = "INFO" | "WARN" | "ERROR";

const CREDENTIAL_URI_REGEX =
  /(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;
const API_KEY_REGEX = /\bAIza[0-9A-Za-z_-]{20,}\b/g;
const BEARER_TOKEN_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT_REGEX =
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const KEY_VALUE_SECRET_REGEX =
  /\b(password|passwd|pwd|secret|token|api[-_]?key|jwt[-_]?secret|authorization|cookie)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi;
const SENSITIVE_KEY_REGEX =
  /^(?:.*?(?:pass(?:word)?|pwd|secret|token|api[-_]?key|authorization|cookie|set-cookie|jwt|mongodb[-_]?uri|connection[-_]?string|credential).*)$/i;

const MAX_META_DEPTH = 6;

function getRuntimeSecretLiterals(): string[] {
  const literals = [env.jwtSecret, env.geminiApiKey, env.mongodbUri];
  if (env.mongodbUri) {
    try {
      const parsed = new URL(env.mongodbUri);
      if (parsed.password) {
        literals.push(decodeURIComponent(parsed.password));
        literals.push(parsed.password);
      }
    } catch {
      // Ignore malformed URI during sanitization helper initialization.
    }
  }
  return literals.filter(
    (value): value is string => Boolean(value && value.length >= 6)
  );
}

/**
 * Redacts embedded credentials, API keys, tokens, and runtime secrets before logging or error emission.
 */
export function sanitizeLogText(text: string): string {
  let sanitized = text
    .replace(CREDENTIAL_URI_REGEX, "$1***:***@")
    .replace(API_KEY_REGEX, "[REDACTED_API_KEY]")
    .replace(BEARER_TOKEN_REGEX, "Bearer [REDACTED_TOKEN]")
    .replace(JWT_REGEX, "[REDACTED_JWT]")
    .replace(KEY_VALUE_SECRET_REGEX, "$1=[REDACTED]");

  for (const secret of getRuntimeSecretLiterals()) {
    if (sanitized.includes(secret)) {
      sanitized = sanitized.split(secret).join("[REDACTED_SECRET]");
    }
  }

  return sanitized;
}

function sanitizeMeta(
  meta: unknown,
  seen = new WeakSet<object>(),
  depth = 0
): unknown {
  if (depth > MAX_META_DEPTH) {
    return "[Truncated]";
  }

  if (typeof meta === "string") {
    return sanitizeLogText(meta);
  }
  if (
    meta === null ||
    meta === undefined ||
    typeof meta === "number" ||
    typeof meta === "boolean"
  ) {
    return meta;
  }
  if (typeof meta === "bigint" || typeof meta === "symbol") {
    return String(meta);
  }
  if (meta instanceof Date) {
    return meta.toISOString();
  }

  if (typeof meta === "object") {
    if (seen.has(meta)) {
      return "[Circular]";
    }
    seen.add(meta);

    if (meta instanceof Error) {
      const safeError: Record<string, unknown> = {
        name: meta.name,
        message: sanitizeLogText(meta.message),
      };
      if (env.nodeEnv !== "production" && meta.stack) {
        safeError.stack = sanitizeLogText(meta.stack);
      }
      for (const [key, value] of Object.entries(meta)) {
        safeError[key] = SENSITIVE_KEY_REGEX.test(key)
          ? "[REDACTED]"
          : sanitizeMeta(value, seen, depth + 1);
      }
      return safeError;
    }

    if (Array.isArray(meta)) {
      return meta.map((item) => sanitizeMeta(item, seen, depth + 1));
    }

    const safeObject: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(meta)) {
      if (SENSITIVE_KEY_REGEX.test(key) && value !== undefined && value !== null) {
        safeObject[key] = "[REDACTED]";
      } else {
        safeObject[key] = sanitizeMeta(value, seen, depth + 1);
      }
    }
    return safeObject;
  }

  return String(meta);
}

function formatMessage(level: LogLevel, message: string): string {
  const timestamp = new Date().toISOString();
  return `[${timestamp}] [${level}] ${sanitizeLogText(message)}`;
}

export const logger = {
  info(message: string, meta?: unknown): void {
    if (meta !== undefined) {
      console.log(formatMessage("INFO", message), sanitizeMeta(meta));
      return;
    }
    console.log(formatMessage("INFO", message));
  },

  warn(message: string, meta?: unknown): void {
    if (meta !== undefined) {
      console.warn(formatMessage("WARN", message), sanitizeMeta(meta));
      return;
    }
    console.warn(formatMessage("WARN", message));
  },

  error(message: string, error?: unknown): void {
    if (error !== undefined) {
      console.error(formatMessage("ERROR", message), sanitizeMeta(error));
      return;
    }
    console.error(formatMessage("ERROR", message));
  },
};
