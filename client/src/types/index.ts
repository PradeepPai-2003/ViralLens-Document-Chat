export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    message: string;
    code?: string;
    details?: {
      fields?: Record<string, string[] | undefined>;
    };
  };
}

export interface HealthStatus {
  status: "ok" | "degraded";
  service: string;
  environment: string;
  timestamp: string;
  uptimeSeconds: number;
  database: {
    status: "connected" | "disconnected" | "not_configured";
    ping?: boolean;
  };
  ai: {
    configured: boolean;
  };
}

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSessionData {
  user: User;
  csrfToken: string;
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export type DocumentStatus = "processing" | "ready" | "failed" | "deleting";
export type EmbeddingStatus = "pending" | "ready" | "failed";

export interface DocumentItem {
  id: string;
  originalFilename: string;
  fileSize: number;
  pageCount: number;
  chunkCount: number;
  embeddedChunkCount: number;
  embeddingStatus: EmbeddingStatus;
  version: number;
  status: DocumentStatus;
  processingError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentChunkItem {
  id: string;
  documentId: string;
  text: string;
  pageNumber: number;
  chunkIndex: number;
}

export interface UploadDocumentResponse {
  document: DocumentItem;
  replaced: boolean;
}

export interface DocumentDetailsResponse {
  document: DocumentItem;
  chunks: DocumentChunkItem[];
}

export interface MessageCitation {
  documentId: string;
  documentName: string;
  pageNumber: number;
  chunkIndex: number;
  excerpt: string;
  score: number;
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  citations: MessageCitation[];
  createdAt: string;
}

export type ConversationScopeType = "all" | "document";

export interface ConversationItem {
  id: string;
  scopeType: ConversationScopeType;
  documentId: string | null;
  documentName: string | null;
  title: string;
  messageCount: number;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatTurnResponse {
  conversation: ConversationItem;
  userMessage: ChatMessageItem;
  assistantMessage: ChatMessageItem;
  createdNewConversation: boolean;
}

export interface ConversationDetailsResponse {
  conversation: ConversationItem;
  messages: ChatMessageItem[];
}
