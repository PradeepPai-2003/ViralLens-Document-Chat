import type { Request, Response } from "express";
import { checkDatabaseHealth, type DatabaseHealth } from "../config/db";
import { env } from "../config/env";
import { asyncHandler } from "../middleware/asyncHandler";
import type { ApiSuccessResponse } from "../types/api.types";

interface HealthPayload {
  status: "ok" | "degraded";
  service: string;
  environment: string;
  timestamp: string;
  uptimeSeconds: number;
  database: DatabaseHealth;
  ai: {
    configured: boolean;
  };
}

export const getHealth = asyncHandler(
  async (
    _req: Request,
    res: Response<ApiSuccessResponse<HealthPayload>>
  ): Promise<void> => {
    const database = await checkDatabaseHealth();
    const isHealthy = database.status === "connected" && database.ping;

    res.status(isHealthy ? 200 : 503).json({
      success: true,
      data: {
        status: isHealthy ? "ok" : "degraded",
        service: "virallens-doc-chat-api",
        environment: env.nodeEnv,
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        database,
        ai: {
          configured: Boolean(env.geminiApiKey),
        },
      },
    });
  }
);
