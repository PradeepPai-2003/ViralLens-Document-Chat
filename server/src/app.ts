import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
import { csrfProtection } from "./middleware/csrf.middleware";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { apiRouter } from "./routes";
import { logger } from "./utils/logger";

export function createApp(): express.Express {
  const app = express();

  app.set("trust proxy", env.trustProxy);
  if (env.rateLimitStore === "memory") {
    logger.warn(
      "RATE_LIMIT_STORE is set to 'memory'. Rate limits apply per server instance only and are not shared across multiple instances."
    );
  }
  app.use(helmet());
  app.use(
    cors({
      origin: env.clientUrl,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
    })
  );
  app.use(morgan(env.nodeEnv === "production" ? "combined" : "dev"));
  app.use(express.json({ limit: "1mb" }));
  app.use(csrfProtection);

  app.use("/api", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
