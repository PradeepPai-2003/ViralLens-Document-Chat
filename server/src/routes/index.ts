import { Router } from "express";
import { authRouter } from "./auth.routes";
import { chatRouter } from "./chat.routes";
import { conversationRouter } from "./conversation.routes";
import { documentRouter } from "./document.routes";
import { healthRouter } from "./health.routes";

const apiRouter = Router();

apiRouter.use("/health", healthRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/documents", documentRouter);
apiRouter.use("/chat", chatRouter);
apiRouter.use("/conversations", conversationRouter);

export { apiRouter };
