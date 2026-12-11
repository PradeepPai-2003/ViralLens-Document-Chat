import mongoose from "mongoose";
import { assertResourceOwnership } from "../middleware/auth.middleware";
import { AppError } from "../middleware/errorHandler";
import {
  ChatMessage,
  type SafeChatMessage,
  toSafeChatMessage,
} from "../models/ChatMessage";
import {
  Conversation,
  type ConversationRecord,
  type ConversationScopeType,
  type SafeConversation,
  toSafeConversation,
} from "../models/Conversation";
import { DocumentModel } from "../models/Document";
import type { ChatRequestInput } from "../validators/chat.validator";
import { answerQuestionWithRag } from "./rag.service";

export interface ChatTurnResult {
  conversation: SafeConversation;
  userMessage: SafeChatMessage;
  assistantMessage: SafeChatMessage;
  createdNewConversation: boolean;
}

export interface ConversationDetailsResult {
  conversation: SafeConversation;
  messages: SafeChatMessage[];
}

export interface DeleteConversationResult {
  id: string;
  message: string;
}

export interface ConversationFilterOptions {
  scope?: ConversationScopeType;
  documentId?: string;
}

function assertValidConversationId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(
      "Invalid conversation identifier",
      400,
      "INVALID_CONVERSATION_ID"
    );
  }
}

function assertValidDocumentId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(
      "Invalid document identifier",
      400,
      "INVALID_DOCUMENT_ID"
    );
  }
}

function deriveConversationTitle(question: string): string {
  const normalized = question.replace(/\s+/g, " ").trim();
  if (normalized.length <= 60) {
    return normalized;
  }
  return `${normalized.slice(0, 57).trimEnd()}...`;
}

export async function processUserChatMessage(
  ownerId: string,
  input: ChatRequestInput
): Promise<ChatTurnResult> {
  const scopeType: ConversationScopeType =
    input.scope ?? (input.documentId ? "document" : "all");

  let selectedDocumentId: mongoose.Types.ObjectId | null = null;
  let selectedDocumentName: string | null = null;

  if (scopeType === "document") {
    if (!input.documentId) {
      throw new AppError(
        "A document ID is required for single-document chat",
        400,
        "DOCUMENT_ID_REQUIRED"
      );
    }

    assertValidDocumentId(input.documentId);
    const doc = await DocumentModel.findById(input.documentId).select(
      "_id ownerId originalFilename status"
    );
    if (!doc) {
      throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
    }

    assertResourceOwnership(doc.ownerId.toString(), ownerId);

    if (doc.status !== "ready") {
      throw new AppError(
        "Selected document is not ready for querying",
        400,
        "DOCUMENT_NOT_READY"
      );
    }

    selectedDocumentId = doc._id;
    selectedDocumentName = doc.originalFilename;
  }

  let conversation: ConversationRecord | null = null;
  let createdNewConversation = false;

  if (input.conversationId) {
    assertValidConversationId(input.conversationId);
    const existing = await Conversation.findById(input.conversationId);
    if (!existing) {
      throw new AppError(
        "Conversation not found",
        404,
        "CONVERSATION_NOT_FOUND"
      );
    }
    assertResourceOwnership(existing.ownerId.toString(), ownerId);

    const existingScope: ConversationScopeType = existing.scopeType ?? "all";
    const existingDocId = existing.documentId
      ? existing.documentId.toString()
      : null;
    const requestedDocId = selectedDocumentId
      ? selectedDocumentId.toString()
      : null;

    if (existingScope !== scopeType || existingDocId !== requestedDocId) {
      throw new AppError(
        "Conversation belongs to a different document selection. Please start or select a conversation for the active document.",
        400,
        "CONVERSATION_SCOPE_MISMATCH"
      );
    }

    conversation = existing;
  }

  const ragResult = await answerQuestionWithRag(ownerId, input.question, {
    documentId: selectedDocumentId ? selectedDocumentId.toString() : undefined,
  });

  if (!conversation) {
    conversation = await Conversation.create({
      ownerId,
      scopeType,
      documentId: selectedDocumentId,
      documentName: selectedDocumentName,
      title: deriveConversationTitle(input.question),
      messageCount: 0,
      lastMessageAt: new Date(),
    });
    createdNewConversation = true;
  }

  const userMessage = await ChatMessage.create({
    conversationId: conversation._id,
    ownerId,
    role: "user",
    content: input.question,
    citations: [],
  });

  const assistantMessage = await ChatMessage.create({
    conversationId: conversation._id,
    ownerId,
    role: "assistant",
    content: ragResult.answer,
    citations: ragResult.citations.map((c) => ({
      documentId: new mongoose.Types.ObjectId(c.documentId),
      documentName: c.documentName,
      pageNumber: c.pageNumber,
      chunkIndex: c.chunkIndex,
      excerpt: c.excerpt,
      score: c.score,
    })),
  });

  conversation.messageCount += 2;
  conversation.lastMessageAt = new Date();
  await conversation.save();

  return {
    conversation: toSafeConversation(conversation),
    userMessage: toSafeChatMessage(userMessage),
    assistantMessage: toSafeChatMessage(assistantMessage),
    createdNewConversation,
  };
}

export async function listUserConversations(
  ownerId: string,
  filter: ConversationFilterOptions = {}
): Promise<SafeConversation[]> {
  const query: Record<string, unknown> = { ownerId };

  if (filter.scope === "all") {
    query.scopeType = "all";
  } else if (filter.scope === "document") {
    query.scopeType = "document";
    if (filter.documentId) {
      assertValidDocumentId(filter.documentId);
      query.documentId = filter.documentId;
    }
  } else if (filter.documentId) {
    assertValidDocumentId(filter.documentId);
    query.scopeType = "document";
    query.documentId = filter.documentId;
  }

  const conversations = await Conversation.find(query).sort({
    lastMessageAt: -1,
  });
  return conversations.map(toSafeConversation);
}

export async function getUserConversationById(
  conversationId: string,
  ownerId: string
): Promise<ConversationDetailsResult> {
  assertValidConversationId(conversationId);

  const conversation = await Conversation.findById(conversationId);
  if (!conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  assertResourceOwnership(conversation.ownerId.toString(), ownerId);

  const messages = await ChatMessage.find({
    conversationId: conversation._id,
    ownerId,
  }).sort({ createdAt: 1 });

  return {
    conversation: toSafeConversation(conversation),
    messages: messages.map(toSafeChatMessage),
  };
}

export async function deleteUserConversation(
  conversationId: string,
  ownerId: string
): Promise<DeleteConversationResult> {
  assertValidConversationId(conversationId);

  const conversation = await Conversation.findById(conversationId);
  if (!conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  assertResourceOwnership(conversation.ownerId.toString(), ownerId);

  await ChatMessage.deleteMany({ conversationId: conversation._id, ownerId });
  await Conversation.deleteOne({ _id: conversation._id, ownerId });

  return {
    id: conversationId,
    message: "Conversation deleted successfully",
  };
}
