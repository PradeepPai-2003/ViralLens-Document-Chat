import { Router } from "express";
import {
  deleteConversation,
  getConversationById,
  getConversations,
} from "../controllers/chat.controller";
import { requireAuth } from "../middleware/auth.middleware";

const conversationRouter = Router();

conversationRouter.use(requireAuth);

conversationRouter.get("/", getConversations);
conversationRouter.get("/:id", getConversationById);
conversationRouter.delete("/:id", deleteConversation);

export { conversationRouter };
