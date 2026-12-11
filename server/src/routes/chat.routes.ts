import { Router } from "express";
import { sendChatMessage } from "../controllers/chat.controller";
import { requireAuth } from "../middleware/auth.middleware";
import { createRateLimiter } from "../middleware/rateLimiter";
import { validateBody } from "../middleware/validate";
import { chatRequestSchema } from "../validators/chat.validator";

const chatRouter = Router();

const chatRateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 40,
  keyByUser: true,
  keyPrefix: "chat:message",
  message: "Too many chat requests. Please wait a moment and try again.",
});

chatRouter.use(requireAuth);
chatRouter.post(
  "/",
  chatRateLimiter,
  validateBody(chatRequestSchema),
  sendChatMessage
);

export { chatRouter };
