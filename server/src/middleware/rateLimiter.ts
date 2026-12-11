import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { env } from "../config/env";
import { RateLimitBucket } from "../models/RateLimitBucket";
import { logger } from "../utils/logger";
import { AppError } from "./errorHandler";

interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyPrefix?: string;
  keyByUser?: boolean;
  maxEntries?: number;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_STORE_ENTRIES = 10_000;
const FALLBACK_WARN_INTERVAL_MS = 60_000;

let lastFallbackWarnAt = 0;

function warnStoreFallback(reason: string, err?: unknown): void {
  const now = Date.now();
  if (now - lastFallbackWarnAt < FALLBACK_WARN_INTERVAL_MS) {
    return;
  }
  lastFallbackWarnAt = now;
  logger.warn(reason, err);
}

/**
 * Extracts client IP derived strictly from Express's configured `trust proxy`
 * validation (never by reading raw `X-Forwarded-For` headers directly).
 */
export function extractValidatedClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || "unknown";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

async function consumeMongoBucket(
  baseKey: string,
  windowMs: number,
  now: number
): Promise<RateLimitEntry> {
  const nowDate = new Date(now);
  const nextExpiresAt = new Date(now + windowMs);

  const pipeline = [
    {
      $set: {
        expired: {
          $lte: [{ $ifNull: ["$expiresAt", new Date(0)] }, nowDate],
        },
      },
    },
    {
      $set: {
        count: {
          $cond: ["$expired", 1, { $add: [{ $ifNull: ["$count", 0] }, 1] }],
        },
        expiresAt: {
          $cond: ["$expired", nextExpiresAt, "$expiresAt"],
        },
      },
    },
    {
      $unset: "expired",
    },
  ];

  const incrementQuery = () =>
    RateLimitBucket.findOneAndUpdate({ key: baseKey }, pipeline, {
      upsert: true,
      new: true,
    });

  let record: { count: number; expiresAt: Date } | null;
  try {
    record = await incrementQuery();
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      (err as { code?: number }).code === 11000
    ) {
      record = await incrementQuery();
    } else {
      throw err;
    }
  }

  if (!record) {
    throw new Error("RateLimitBucket upsert returned empty record");
  }

  return {
    count: record.count,
    resetAt: record.expiresAt.getTime(),
  };
}

/**
 * Creates a fixed-window rate limiter middleware backed by MongoDB when
 * `RATE_LIMIT_STORE=mongodb` (shared across server instances) with safe bounded
 * in-memory fallback if the shared store is disconnected or unavailable.
 */
export function createRateLimiter({
  windowMs,
  maxRequests,
  message = "Too many requests. Please try again later.",
  keyPrefix,
  keyByUser = false,
  maxEntries = DEFAULT_MAX_STORE_ENTRIES,
}: RateLimitOptions) {
  const memoryStore = new Map<string, RateLimitEntry>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of memoryStore.entries()) {
      if (entry.resetAt <= now) {
        memoryStore.delete(key);
      }
    }
  }, windowMs);
  cleanupTimer.unref();

  function consumeMemoryBucket(baseKey: string, now: number): RateLimitEntry {
    if (!memoryStore.has(baseKey) && memoryStore.size >= maxEntries) {
      for (const [storedKey, storedEntry] of memoryStore.entries()) {
        if (storedEntry.resetAt <= now) {
          memoryStore.delete(storedKey);
        }
      }
      if (memoryStore.size >= maxEntries) {
        const oldestKey = memoryStore.keys().next().value;
        if (oldestKey !== undefined) {
          memoryStore.delete(oldestKey);
        }
      }
    }

    const existing = memoryStore.get(baseKey);
    const entry: RateLimitEntry =
      !existing || existing.resetAt <= now
        ? { count: 1, resetAt: now + windowMs }
        : { count: existing.count + 1, resetAt: existing.resetAt };

    memoryStore.set(baseKey, entry);
    return entry;
  }

  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const now = Date.now();
    const clientIp = extractValidatedClientIp(req);
    const identity =
      keyByUser && req.user?.id ? `user:${req.user.id}` : `ip:${clientIp}`;
    const routeBucket = keyPrefix ?? `${req.baseUrl}${req.path}`;
    const baseKey = `${identity}:${routeBucket}`;

    let entry: RateLimitEntry | null = null;

    if (env.rateLimitStore === "mongodb") {
      if (mongoose.connection.readyState === 1) {
        try {
          entry = await consumeMongoBucket(baseKey, windowMs, now);
        } catch (storeErr) {
          warnStoreFallback(
            "Shared MongoDB rate-limit store error; falling back to single-instance in-memory store.",
            storeErr
          );
        }
      } else {
        warnStoreFallback(
          "Shared MongoDB rate-limit store is disconnected; falling back to single-instance in-memory store."
        );
      }
    }

    if (!entry) {
      entry = consumeMemoryBucket(baseKey, now);
    }

    const remaining = Math.max(0, maxRequests - entry.count);
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader("RateLimit-Limit", String(maxRequests));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(resetSeconds));

    if (entry.count > maxRequests) {
      res.setHeader("Retry-After", String(resetSeconds));
      next(new AppError(message, 429, "RATE_LIMIT_EXCEEDED"));
      return;
    }

    next();
  };
}
