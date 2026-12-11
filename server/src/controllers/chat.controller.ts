import type { Request, Response } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { AppError } from "../middleware/errorHandler";
import type { ConversationScopeType, SafeConversation } from "../models/Conversation";
import {
  type ChatTurnResult,
  type ConversationDetailsResult,
  type DeleteConversationResult,
  deleteUserConversation,
  getUserConversationById,
  listUserConversations,
  processUserChatMessage,
} from "../services/chat.service";
import type { ApiSuccessResponse } from "../types/api.types";
import type { ChatRequestInput } from "../validators/chat.validator";

export const sendChatMessage = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<ChatTurnResult>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const input = req.body as ChatRequestInput;
    const result = await processUserChatMessage(req.user.id, input);

    res.status(result.createdNewConversation ? 201 : 200).json({
      success: true,
      data: result,
    });
  }
);

export const getConversations = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<{ conversations: SafeConversation[] }>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const rawScope = req.query.scope;
    const rawDocId = req.query.documentId;

    let scope: ConversationScopeType | undefined;
    if (rawScope === "all" || rawScope === "document") {
      scope = rawScope;
    } else if (rawScope !== undefined) {
      throw new AppError(
        "Invalid scope query parameter",
        400,
        "INVALID_SCOPE"
      );
    }

    const documentId =
      typeof rawDocId === "string" && rawDocId.trim().length > 0
        ? rawDocId.trim()
        : undefined;

    const conversations = await listUserConversations(req.user.id, {
      scope,
      documentId,
    });
    res.status(200).json({
      success: true,
      data: { conversations },
    });
  }
);

export const getConversationById = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<ConversationDetailsResult>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const conversationId = String(req.params.id || "");
    const result = await getUserConversationById(conversationId, req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const deleteConversation = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<DeleteConversationResult>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const conversationId = String(req.params.id || "");
    const result = await deleteUserConversation(conversationId, req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);
