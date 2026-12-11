import mongoose from "mongoose";
import { env } from "./env";
import { logger, sanitizeLogText } from "../utils/logger";

export type DatabaseStatus = "connected" | "disconnected";

export interface DatabaseHealth {
  status: DatabaseStatus;
  ping: boolean;
}

let listenersRegistered = false;

function registerConnectionListeners(): void {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  mongoose.connection.on("error", (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`MongoDB connection error: ${sanitizeLogText(message)}`);
  });

  mongoose.connection.on("disconnected", () => {
    logger.warn("MongoDB connection lost.");
  });
}

/**
 * Establishes the MongoDB Atlas connection prior to accepting HTTP traffic.
 */
export async function connectDatabase(): Promise<void> {
  if (!env.mongodbUri) {
    throw new Error(
      "MONGODB_URI is not configured. Please set it in server/.env."
    );
  }

  registerConnectionListeners();

  try {
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 8000,
    });
    logger.info("Connected to MongoDB Atlas.");
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const sanitizedMessage = sanitizeLogText(rawMessage);
    logger.error(`Failed to connect to MongoDB Atlas: ${sanitizedMessage}`);
    if (error instanceof Error) {
      error.message = `MongoDB connection failed: ${sanitizedMessage}`;
      if (error.stack) {
        error.stack = sanitizeLogText(error.stack);
      }
      throw error;
    }
    throw new Error(`MongoDB connection failed: ${sanitizedMessage}`, {
      cause: error,
    });
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info("Disconnected from MongoDB Atlas.");
  }
}

export function getDatabaseStatus(): DatabaseStatus {
  return mongoose.connection.readyState === 1 ? "connected" : "disconnected";
}

/**
 * Performs an active MongoDB admin ping to verify live database connectivity.
 */
export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return { status: "disconnected", ping: false };
  }

  try {
    const result = await mongoose.connection.db.admin().ping();
    const ok = result?.ok === 1;
    return {
      status: ok ? "connected" : "disconnected",
      ping: ok,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      `MongoDB health ping failed: ${sanitizeLogText(message)}`
    );
    return { status: "disconnected", ping: false };
  }
}
