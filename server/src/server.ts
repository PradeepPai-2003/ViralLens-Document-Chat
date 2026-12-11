import { createApp } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/db";
import { assertCoreRuntimeSecrets, env } from "./config/env";
import { logger } from "./utils/logger";

async function startServer(): Promise<void> {
  try {
    assertCoreRuntimeSecrets();
    await connectDatabase();

    const app = createApp();
    const server = app.listen(env.port, () => {
      logger.info(
        `Express API server listening on http://localhost:${env.port} (${env.nodeEnv})`
      );
    });

    const shutdown = async (signal: string) => {
      logger.info(`Received ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await disconnectDatabase();
        process.exit(0);
      });
    };

    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
  } catch (error) {
    logger.error("Server failed to start.", error);
    process.exit(1);
  }
}

void startServer();
