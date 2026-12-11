import type {
  ApiResponse,
  AuthSessionData,
  ChatTurnResponse,
  ConversationDetailsResponse,
  ConversationItem,
  DocumentDetailsResponse,
  DocumentItem,
  HealthStatus,
  LoginPayload,
  RegisterPayload,
  UploadDocumentResponse,
  User,
} from "@/types";

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim().replace(
  /\/$/,
  ""
);
const API_BASE_URL =
  configuredApiUrl ||
  (process.env.NODE_ENV === "production" ? "/api" : "http://localhost:5000/api");

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let cachedCsrfToken: string | null = null;

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;
  public readonly fieldErrors?: Record<string, string[] | undefined>;

  constructor(
    message: string,
    statusCode: number,
    code?: string,
    fieldErrors?: Record<string, string[] | undefined>
  ) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    if (!response.ok) {
      throw new ApiClientError(
        `Request failed with status ${response.status}`,
        response.status
      );
    }
    throw new ApiClientError("Invalid JSON response from server", 502);
  }

  if (!response.ok || !payload.success || payload.data === undefined) {
    throw new ApiClientError(
      payload?.error?.message || `Request failed with status ${response.status}`,
      response.status,
      payload?.error?.code,
      payload?.error?.details?.fields
    );
  }

  return payload.data;
}

async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) {
    return cachedCsrfToken;
  }

  const response = await fetch(`${API_BASE_URL}/auth/csrf`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });

  const data = await parseJsonResponse<{ csrfToken: string }>(response);
  cachedCsrfToken = data.csrfToken;
  return data.csrfToken;
}

/**
 * Executes a typed JSON request against the Express REST API with credentials and CSRF headers.
 */
export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {},
  retryOnCsrf = true
): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const url = `${API_BASE_URL}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;

  const headers = new Headers(options.headers);
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (STATE_CHANGING_METHODS.has(method)) {
    const csrfToken = await ensureCsrfToken();
    headers.set("X-CSRF-Token", csrfToken);
  }

  const response = await fetch(url, {
    ...options,
    method,
    headers,
    credentials: "include",
  });

  try {
    return await parseJsonResponse<T>(response);
  } catch (err) {
    if (
      retryOnCsrf &&
      STATE_CHANGING_METHODS.has(method) &&
      err instanceof ApiClientError &&
      err.statusCode === 403 &&
      err.code === "CSRF_TOKEN_INVALID"
    ) {
      cachedCsrfToken = null;
      return apiFetch<T>(endpoint, options, false);
    }
    throw err;
  }
}

/**
 * Fetches live backend health and database readiness from `/api/health`.
 */
export async function fetchBackendHealth(): Promise<HealthStatus> {
  return apiFetch<HealthStatus>("/health", { cache: "no-store" });
}

export async function registerAccount(payload: RegisterPayload): Promise<User> {
  const data = await apiFetch<AuthSessionData>("/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  cachedCsrfToken = data.csrfToken;
  return data.user;
}

export async function loginAccount(payload: LoginPayload): Promise<User> {
  const data = await apiFetch<AuthSessionData>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  cachedCsrfToken = data.csrfToken;
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  try {
    await apiFetch<{ message: string }>("/auth/logout", {
      method: "POST",
    });
  } finally {
    cachedCsrfToken = null;
  }
}

export async function fetchCurrentUser(): Promise<User | null> {
  try {
    const data = await apiFetch<AuthSessionData>("/auth/me", {
      method: "GET",
      cache: "no-store",
    });
    cachedCsrfToken = data.csrfToken;
    return data.user;
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 401) {
      cachedCsrfToken = null;
      return null;
    }
    throw err;
  }
}

export async function fetchDocuments(): Promise<DocumentItem[]> {
  const data = await apiFetch<{ documents: DocumentItem[] }>("/documents", {
    method: "GET",
    cache: "no-store",
  });
  return data.documents;
}

export async function uploadDocument(
  file: File,
  replaceDocumentId?: string
): Promise<UploadDocumentResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (replaceDocumentId) {
    formData.append("replaceDocumentId", replaceDocumentId);
  }

  return apiFetch<UploadDocumentResponse>("/documents", {
    method: "POST",
    body: formData,
  });
}

export async function fetchDocumentDetails(
  id: string
): Promise<DocumentDetailsResponse> {
  return apiFetch<DocumentDetailsResponse>(`/documents/${id}`, {
    method: "GET",
    cache: "no-store",
  });
}

export async function deleteDocument(
  id: string
): Promise<{ id: string; message: string }> {
  return apiFetch<{ id: string; message: string }>(`/documents/${id}`, {
    method: "DELETE",
  });
}

export async function syncDocumentEmbeddings(
  id: string
): Promise<{ document: DocumentItem; chunksEmbedded: number }> {
  return apiFetch<{ document: DocumentItem; chunksEmbedded: number }>(
    `/documents/${id}/embeddings`,
    { method: "POST" }
  );
}

export function getDocumentFileUrl(
  documentId: string,
  pageNumber?: number
): string {
  const base = `${API_BASE_URL}/documents/${documentId}/file`;
  return pageNumber ? `${base}#page=${pageNumber}` : base;
}

export async function sendChatMessage(payload: {
  question: string;
  conversationId?: string;
  scope?: "all" | "document";
  documentId?: string;
}): Promise<ChatTurnResponse> {
  return apiFetch<ChatTurnResponse>("/chat", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchConversations(): Promise<ConversationItem[]> {
  const data = await apiFetch<{ conversations: ConversationItem[] }>(
    "/conversations",
    { method: "GET", cache: "no-store" }
  );
  return data.conversations;
}

export async function fetchConversationDetails(
  id: string
): Promise<ConversationDetailsResponse> {
  return apiFetch<ConversationDetailsResponse>(`/conversations/${id}`, {
    method: "GET",
    cache: "no-store",
  });
}

export async function deleteConversation(
  id: string
): Promise<{ id: string; message: string }> {
  return apiFetch<{ id: string; message: string }>(`/conversations/${id}`, {
    method: "DELETE",
  });
}
