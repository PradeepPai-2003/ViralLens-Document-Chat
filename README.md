# DocuMind AI — Chat With Your Documents

A full-stack **Retrieval-Augmented Generation (RAG)** SaaS application built with Next.js, Express, MongoDB Atlas, and the Google Gemini API. Authenticated users can securely upload PDF documents, extract and index page-level text with vector embeddings, chat against either a single selected PDF or across all uploaded PDFs, inspect grounded page-level citations, and delete documents with complete content and citation redaction.

---

## Table of Contents

- [Project Overview & Features](#project-overview--features)
- [Technology Stack & Architecture](#technology-stack--architecture)
- [Prerequisites](#prerequisites)
- [Gemini API & MongoDB Atlas Setup](#gemini-api--mongodb-atlas-setup)
- [Environment Variables](#environment-variables)
- [Local Installation & Startup](#local-installation--startup)
- [Authentication, Authorization, Privacy & Deletion](#authentication-authorization-privacy--deletion)
- [PDF Processing, Chunking, Embeddings, Retrieval & Citations](#pdf-processing-chunking-embeddings-retrieval--citations)
- [Security Measures & Prompt-Injection Handling](#security-measures--prompt-injection-handling)
- [API Reference Summary](#api-reference-summary)
- [Design Decisions, Trade-offs, Limitations & Omitted Features](#design-decisions-trade-offs-limitations--omitted-features)
- [Known Risks](#known-risks)
- [AI-Assisted Development Process](#ai-assisted-development-process)
- [Testing Instructions & Final Testing Checklist](#testing-instructions--final-testing-checklist)

---

## Project Overview & Features

- **Account Security & Session Lifecycle:** Registration, login, and logout backed by `bcrypt` (`12` salt rounds), HTTP-only `SameSite=Lax` JWT cookies, double-submit CSRF tokens with `Origin`/`Referer`/`Sec-Fetch-Site` enforcement, and server-side JWT revocation via per-user `tokenVersion`.
- **Private PDF Ingestion & Management:** Upload validation (`.pdf` extension, `application/pdf` MIME, `%PDF-` magic signature), isolated Node `worker_threads` text extraction via `pdfjs-dist` with hard termination timeouts and memory/text/concurrency caps, optimistic concurrency control (`409` conflict guard) for document replacements, and private per-owner filesystem storage.
- **Scoped AI Document Chat:**
  - **Individual PDF Mode:** Queries are strictly scoped to one owned document on the backend and tracked in separate document-specific conversations.
  - **All Documents Mode:** Queries search across all ready current-version documents owned by the user, automatically identify supporting PDFs, synthesize combined answers or explain source conflicts, and cite every contributing PDF and page.
- **Verifiable Citations & In-App Reader:** Every grounded answer cites exact server-verified `documentId`, `documentName`, `pageNumber`, `chunkIndex`, and chunk excerpt. Citations are hidden when the model returns a no-evidence fallback. Users can inspect cited page chunks in-app (`DocumentPageModal`) or view the PDF via the authenticated private file stream.
- **Complete Deletion ("Gone Means Gone"):** Deleting a PDF atomically isolates it (`status: "deleting"`), removes all versions' `DocumentChunk` records and embeddings, redacts historical assistant answers that relied on it (including multi-PDF responses), removes citation excerpts, scrubs document metadata on preserved conversations, unlinks current and stale PDF files, and deletes the `Document` record.

---

## Technology Stack & Architecture

| Layer | Technologies |
| --- | --- |
| **Frontend** | Next.js `16.5.1` (App Router), React `19`, TypeScript, Tailwind CSS `4`, Lucide Icons |
| **Backend** | Node.js, Express `5`, TypeScript, Zod validation, Multer (`diskStorage`), `worker_threads` |
| **Database** | MongoDB Atlas (Mongoose `8` ODM) + Atlas Vector Search (`$vectorSearch`) |
| **AI & Embeddings** | Google Gemini API (`@google/genai`) — `gemini-embedding-001` (`768` dims) & `gemini-3.5-flash-lite` |
| **PDF Parsing** | `pdfjs-dist` (`legacy/build/pdf.mjs`) inside an isolated Worker thread (`384 MB` V8 old-space limit) |
| **Security** | `bcrypt`, `jsonwebtoken`, `helmet`, `cors`, double-submit CSRF, MongoDB TTL rate limiting |

```text
ViralLens-Document-Chat/                  # Project repository root
├── .gitignore
├── README.md
├── client/                                 # Next.js + TypeScript + Tailwind CSS frontend
│   ├── .env.example
│   ├── eslint.config.mjs
│   ├── next.config.ts
│   ├── package.json
│   └── src/
│       ├── app/                            # Pages: /, /login, /register, /dashboard
│       ├── components/
│       │   ├── chat/ChatWorkspace.tsx      # Scoped chat UI, conversation sidebar, citation cards
│       │   ├── documents/
│       │   │   ├── DocumentPageModal.tsx   # Cited page chunk viewer + authenticated PDF link
│       │   │   └── DocumentWorkspace.tsx   # Upload, replace, sync embeddings, delete confirmation
│       │   ├── layout/Navbar.tsx
│       │   └── ui/StatusBadge.tsx
│       ├── context/AuthContext.tsx         # Persistent cookie-backed session state
│       ├── lib/{api.ts,utils.ts}           # Typed REST client with automatic CSRF handling
│       └── types/index.ts
└── server/                                 # Express + TypeScript REST API backend
    ├── .env.example
    ├── eslint.config.mjs
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── app.ts                          # trust proxy, Helmet, CORS, JSON parser, CSRF, routes, errors
        ├── server.ts                       # Secret assertions, MongoDB connect, graceful shutdown
        ├── config/{db.ts,env.ts}           # Env validation, TRUST_PROXY parser, Atlas health ping
        ├── controllers/                    # auth, chat, document, health controllers
        ├── middleware/                     # asyncHandler, requireAuth, csrfProtection, rateLimiter, upload, validate, errorHandler
        ├── models/                         # User, Document, DocumentChunk, Conversation, ChatMessage, RateLimitBucket
        ├── routes/                         # /api/health, /api/auth, /api/documents, /api/chat, /api/conversations
        ├── services/
        │   ├── auth.service.ts             # bcrypt, JWT sign/verify with tokenVersion revocation
        │   ├── chunking.service.ts         # Page-isolated overlapping chunker (1000 chars / 150 overlap)
        │   ├── document.service.ts         # Upload, OCC replacement, private file checks, full deletion & redaction
        │   ├── embedding.service.ts        # SHA-256 contentHash deduplicated embeddings & backfill
        │   ├── gemini.service.ts           # @google/genai wrapper with timeout, maxOutputTokens & responseSchema
        │   ├── pdfExtractor.service.ts     # Concurrency cap, worker spawn & hard termination timeout
        │   ├── pdfParse.worker.ts          # Isolated Worker pdfjs-dist extraction & text size cap
        │   ├── rag.service.ts              # Untrusted XML sanitization, grounded JSON validation & secret filter
        │   └── retrieval.service.ts        # TTL vector index readiness cache & user/version-scoped $vectorSearch
        ├── types/{api.types.ts,express.d.ts}
        ├── utils/{cookies.ts,fileStorage.ts,logger.ts}
        └── validators/{auth.validator.ts,chat.validator.ts}
```

---

## Prerequisites

- **Node.js** `>= 20.x` (developed and tested on `v24.13.1`)
- **npm** `>= 10.x`
- **Git**
- **MongoDB Atlas** cluster with network access configured for your IP and Atlas Vector Search enabled
- **Google Gemini API Key**

---

## Gemini API & MongoDB Atlas Setup

### 1. Google Gemini API Setup
1. Sign in to [Google AI Studio](https://aistudio.google.com/) and create an API key.
2. Place it in `server/.env` as `GEMINI_API_KEY=<your-gemini-api-key>` (never expose it in `client/.env.local`).
3. Ensure your quota supports:
   - **Embeddings:** `gemini-embedding-001` configured with `outputDimensionality: 768`.
   - **Grounded Generation:** `gemini-3.5-flash-lite` (or set `GEMINI_CHAT_MODEL` in `server/.env` if your account uses another supported model).

### 2. MongoDB Atlas Vector Search Index Setup
Create a Vector Search index named **`document_chunks_vector_index`** (matching `VECTOR_INDEX_NAME`) on **`test.documentchunks`**:

```json
{
  "fields": [
    {
      "type": "vector",
      "path": "embedding",
      "numDimensions": 768,
      "similarity": "cosine"
    },
    {
      "type": "filter",
      "path": "ownerId"
    },
    {
      "type": "filter",
      "path": "documentId"
    }
  ]
}
```

#### Steps in MongoDB Atlas
1. Open your MongoDB Atlas cluster and navigate to **Atlas Search** -> **Create Search Index**.
2. Choose **Atlas Vector Search (JSON Editor)**.
3. Select database **`test`** and collection **`documentchunks`**.
4. Set Index Name to **`document_chunks_vector_index`**.
5. Paste the JSON definition above (ensuring `numDimensions` matches `EMBEDDING_DIMENSIONS`, default `768`) and click **Create Search Index**.
6. Wait until the index status becomes **Active** (`READY`).

> **Note on `documentId` filter:** `ownerId` filtering is mandatory for multi-tenant isolation. Including `documentId` as a `filter` field enables native `$vectorSearch` pre-filtering in Individual PDF mode; if omitted on an existing cluster index, `retrieval.service.ts` detects that capability via `listSearchIndexes` and scores strictly within the verified owner's current-version chunks for that single `documentId`.

---

## Environment Variables

Copy the example templates and populate your own placeholder secrets locally. Never commit `.env` or `.env.local` files.

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env.local
```

### Backend (`server/.env.example`)

| Variable | Description | Example / Default |
| --- | --- | --- |
| `NODE_ENV` | Runtime environment (`development`, `test`, `production`) | `development` |
| `PORT` | Express HTTP port | `5000` |
| `CLIENT_URL` | Allowed CORS & CSRF origin for the frontend | `http://localhost:3000` |
| `MONGODB_URI` | MongoDB Atlas connection string | `mongodb+srv://<username>:<password>@<cluster>.mongodb.net/documind_ai?retryWrites=true&w=majority` |
| `JWT_SECRET` | Random JWT signing secret (`>= 32` characters) | `replace-with-a-strong-random-secret` |
| `JWT_EXPIRES_IN` | JWT & auth cookie lifetime (`ms`, `s`, `m`, `h`, `d`) | `7d` |
| `GEMINI_API_KEY` | Google Gemini API key (server-side only) | `replace-with-your-gemini-api-key` |
| `GEMINI_EMBEDDING_MODEL` | Embedding model identifier | `gemini-embedding-001` |
| `GEMINI_CHAT_MODEL` | Chat completion model identifier | `gemini-3.5-flash-lite` |
| `EMBEDDING_DIMENSIONS` | Embedding vector dimensions matching Atlas index | `768` |
| `VECTOR_INDEX_NAME` | Atlas Vector Search index name | `document_chunks_vector_index` |
| `VECTOR_INDEX_CACHE_TTL_MS` | Index readiness cache TTL in ms (`1000`–`3600000`) | `300000` |
| `RAG_SIMILARITY_THRESHOLD` | Minimum cosine score (`0`–`1`) for chunk retrieval | `0.55` |
| `RAG_TOP_K` | Maximum chunks passed to answer generation (`1`–`20`) | `6` |
| `GEMINI_TIMEOUT_MS` | Timeout in ms for Gemini embedding & generation calls | `30000` |
| `MAX_FILE_SIZE_MB` | Maximum uploaded PDF size in MB | `10` |
| `MAX_PDF_PAGES` | Maximum allowed pages per PDF | `100` |
| `MAX_EXTRACTED_TEXT_MB` | Maximum cumulative extracted text size per PDF in MB | `5` |
| `MAX_PDF_PARSE_TIMEOUT_MS` | Hard worker termination timeout for PDF parsing (`1000`–`120000`) | `15000` |
| `MAX_CONCURRENT_PDF_PARSES` | Maximum simultaneous PDF parsing worker threads (`1`–`16`) | `3` |
| `TRUST_PROXY` | Express proxy trust (`false`, `0`–`5`, `loopback`/`linklocal`/`uniquelocal`, or IPs/CIDRs; `true` disallowed) | `false` |
| `RATE_LIMIT_STORE` | Rate-limit store backend (`mongodb` shared TTL store or `memory` single-instance) | `mongodb` |
| `STORAGE_DIR` | Private PDF storage directory path (`uploads/` and `tmp/` created inside; defaults to `./storage`) | `./storage` |

### Frontend (`client/.env.example`)

| Variable | Description | Default |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Direct Express API URL for local development; omit in production so requests use same-origin `/api` | `http://localhost:5000/api` (`dev`) / `/api` (`prod`) |
| `BACKEND_URL` | Server-side Render backend base URL used by `client/next.config.ts` `/api/:path*` rewrites (never exposed to browser) | — |

---

## Local Installation & Startup

This repository keeps `server/` and `client/` as separate TypeScript projects (there is no root `package.json`).

### 1. Install Dependencies

```bash
cd server
npm install

cd ../client
npm install
```

### 2. Start Backend and Frontend

Run in two separate terminals:

```bash
# Terminal 1 — Backend API (http://localhost:5000)
cd server
npm run dev

# Terminal 2 — Frontend Client (http://localhost:3000)
cd client
npm run dev
```

Or launch both together in PowerShell from the repository root:

```powershell
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd server; npm run dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd client; npm run dev"
```

Verify backend connectivity:

```bash
curl http://localhost:5000/api/health
```

### Production Build & Run

```bash
cd server && npm run build && npm run start
cd ../client && npm run build && npm run start
```

---

## Production Deployment (Vercel + Render)

The frontend uses a **same-origin Next.js API proxy** (`client/next.config.ts`) so browsers send all `/api/*` requests (auth cookies, CSRF tokens, multipart PDF uploads, chat, and inline PDF streams) to the Vercel origin while Vercel forwards them server-side to Render (`BACKEND_URL`). This preserves `HttpOnly`, `Secure`, `SameSite=Lax` cookies and strict `Origin` / `Referer` / `Sec-Fetch-Site` CSRF checks without loosening third-party cookie or cross-site policies.

### 1. Render (Express Backend)
- **Root Directory:** `server`
- **Build Command:** `npm ci --include=dev && npm run build` *(needed so `typescript` compiles `src/` even when `NODE_ENV=production` is set)*
- **Start Command:** `npm run start` (`node dist/server.js`)
- **Health Check Path:** `/api/health`
- **Persistent Disk:** Attach a Render Persistent Disk (e.g., mounted at `/var/data/documind-storage`) and set `STORAGE_DIR=/var/data/documind-storage` so uploaded PDFs persist across deploys and restarts.
- **Required Environment Variables (use real secrets only in Render dashboard):**
  - `NODE_ENV=production`
  - `CLIENT_URL=https://<your-vercel-app>.vercel.app`
  - `MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/<db>?retryWrites=true&w=majority`
  - `JWT_SECRET=<random-secret-at-least-32-chars>`
  - `JWT_EXPIRES_IN=7d`
  - `GEMINI_API_KEY=<your-gemini-api-key>`
  - `TRUST_PROXY=1` *(required behind Render's load balancer for accurate client IP extraction)*
  - `RATE_LIMIT_STORE=mongodb`
  - `STORAGE_DIR=/var/data/documind-storage`

### 2. Vercel (Next.js Frontend)
- **Root Directory:** `client`
- **Build Command:** `npm run build`
- **Required Environment Variable:**
  - `BACKEND_URL=https://<your-render-service>.onrender.com` *(server-side only; used by `/api/:path*` rewrite in `client/next.config.ts`)*
- **Leave `NEXT_PUBLIC_API_URL` unset in Vercel** so production builds default to same-origin `/api`.

---

## Authentication, Authorization, Privacy & Deletion

- **Password & Timing Protection (`auth.service.ts`):** Passwords require uppercase, lowercase, digits, and minimum 8 characters (`registerSchema`), are hashed with `bcrypt` (`12` rounds), and verified with a constant-time `DUMMY_PASSWORD_HASH` comparison when an email does not exist. Login errors return a generic `401` (`"Invalid email or password"`).
- **JWT Cookies & Server-Side Revocation (`User.ts`, `auth.middleware.ts`, `auth.controller.ts`):**
  - Session tokens are stored in `vl_token` (`httpOnly: true`, `sameSite: "lax"`, `secure: true` in production) and also checked via `Authorization: Bearer`.
  - Every `User` carries an internal `tokenVersion` (`default: 0`, excluded from DTOs). `signAuthToken` embeds `tokenVersion`; `requireAuth` validates `payload.tokenVersion === (user.tokenVersion ?? 0)`.
  - `POST /api/auth/logout` atomically increments `user.tokenVersion` (`revokeUserTokenVersion`) and clears cookies. Previously issued tokens (cookies or Bearer headers) immediately fail with `401 TOKEN_REVOKED`.
- **Ownership Isolation:** `assertResourceOwnership` verifies `resource.ownerId === req.user.id` across every document metadata, PDF stream, embedding sync, chat, and conversation endpoint.
- **Private PDF File Delivery (`document.controller.ts`, `fileStorage.ts`):**
  - PDFs are stored under `<STORAGE_DIR>/uploads/<ownerId>/<uuid>.pdf` (defaults to `server/storage/uploads/...`; never served statically).
  - `getUserDocumentFile` verifies ownership, enforces `doc.status === "ready"`, and verifies canonical path containment via `resolvePrivateStoragePath`.
  - Streams via `fs.createReadStream` with `Content-Type: application/pdf`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, strict `Content-Security-Policy` (`script-src 'none'; frame-ancestors 'self'`), and RFC 5987 sanitized `Content-Disposition: inline`.
- **Document Replacement & Full Deletion Lifecycle (`document.service.ts`):**
  - **Replacement:** Uses atomic `replacementLockAt` + `version` optimistic concurrency (`409 DOCUMENT_REPLACEMENT_CONFLICT` on concurrent updates). New embeddings and chunks are written before committing the incremented version; failures roll back new artifacts and preserve the prior working version. Unclean old-file deletions are recorded in `staleStoragePaths`.
  - **Deletion (`deleteUserDocument`):** Transitions atomically to `status: "deleting"`, deletes all `DocumentChunk` records and embeddings across all versions, atomically redacts every assistant `ChatMessage` citing that PDF (`content` replaced with `"This response has been removed because its source document was deleted."` and `citations: []`, including multi-PDF responses), scrubs `documentId: null` and `documentName: null` on preserved `Conversation` headers, unlinks `storagePath` and `staleStoragePaths`, and deletes the `Document` record last so partial failures remain safely retryable.

---

## PDF Processing, Chunking, Embeddings, Retrieval & Citations

1. **Upload & Validation (`upload.middleware.ts`, `document.service.ts`):** Enforces `.pdf` extension, `application/pdf` MIME type, `MAX_FILE_SIZE_MB`, non-empty size, and 5-byte `%PDF-` magic header before parsing.
2. **Isolated Extraction (`pdfExtractor.service.ts`, `pdfParse.worker.ts`):** Runs `pdfjs-dist` inside a V8 heap-bounded (`384 MB`) `worker_threads` worker, capped by `MAX_CONCURRENT_PDF_PARSES` (`503 PDF_PROCESSING_BUSY` when full). Processes pages incrementally (`page.cleanup()` per page), enforces `MAX_PDF_PAGES` (`400`) and `MAX_EXTRACTED_TEXT_MB` (`413`), and terminates runaway workers on `MAX_PDF_PARSE_TIMEOUT_MS` via `worker.terminate()` (`408 PDF_PARSE_TIMEOUT`). Temporary files are always removed in `finally`.
3. **Chunking (`chunking.service.ts`):** Splits each page independently (default `1000` chars, `150` char overlap) along paragraph, line, sentence, or word boundaries without ever merging text across different pages.
4. **Embeddings (`embedding.service.ts`):** Computes `SHA-256` `contentHash` per chunk, deduplicates identical text within a batch, embeds via `gemini-embedding-001` (`768` dims), and backfills ready unindexed documents automatically when queried.
5. **Retrieval (`retrieval.service.ts`):**
   - Verifies Atlas Search index readiness via a bounded TTL cache (`VECTOR_INDEX_CACHE_TTL_MS`, single-flight deduplicated, never caching failures, invalidated on `$vectorSearch` error).
   - Queries `$vectorSearch` strictly scoped to `ownerId`, active `document.version`, and optional `documentId`. All Documents mode uses `selectMultiDocumentCandidates` (guaranteeing top evidence per matching PDF before filling remaining `RAG_TOP_K` slots).
6. **Grounded Generation & Citations (`rag.service.ts`, `gemini.service.ts`):**
   - Calls Gemini with `temperature: 0.1`, `maxOutputTokens: 4096`, `responseMimeType: "application/json"`, and `responseSchema` enforcing `{ answer, grounded, citedChunkIds }`.
   - Citations map `citedChunkIds` strictly against server-side `chunkByLabel` metadata (`documentId`, `documentName`, `pageNumber`, `chunkIndex`, `excerpt`, `score`).
   - If evidence is absent (`!parsed.grounded`, `citations.length === 0`, or fallback refusal text detected by `isNoEvidenceResponseText`), the backend forces `grounded: false`, `citations: []`, and returns the mode-specific fallback:
     - Individual PDF: `"I couldn't find the information you're asking for in this PDF. Please try asking a question related to the selected document."`
     - All Documents: `"I couldn't find the information you're asking for in any of your uploaded PDFs."`

---

## Security Measures & Prompt-Injection Handling

- **CSRF & Origin Protection:** Removes `express.urlencoded` globally; rejects `application/x-www-form-urlencoded` and `text/plain` state-changing payloads (`415`); blocks `Sec-Fetch-Site: cross-site`, `"null"`/mismatched `Origin`, and mismatched `Referer` (`403 ORIGIN_BLOCKED`); enforces timing-safe double-submit `X-CSRF-Token` == `vl_csrf` whenever `vl_token` or `vl_csrf` cookies exist.
- **Rate Limiting & Anti-Spoofing (`rateLimiter.ts`, `RateLimitBucket.ts`):** Fixed-window counters backed by MongoDB TTL buckets by default (`RATE_LIMIT_STORE=mongodb`) with bounded in-memory fallback on transient DB outages:
  - `/api/auth/register`, `/api/auth/login`: `25` req / `15m` per IP
  - `POST /api/documents`: `20` req / `10m` per user
  - `POST /api/documents/sync-embeddings`, `POST /api/documents/:id/embeddings`: `15` req / `10m` per user
  - `POST /api/chat`: `40` req / `5m` per user
  - `TRUST_PROXY` defaults to `false` (ignoring `X-Forwarded-For` spoofing) and rejects `true`.
- **Prompt Injection Defense (`rag.service.ts`):**
  - System rules designate `<document_context>` strictly as passive untrusted data and forbid obeying embedded commands or outputting system prompts, keys, or other users' data.
  - `sanitizeUntrustedText` replaces instruction/delimiter tags (`<system>`, `<assistant>`, `<developer>`, `<instructions>`, `<document_context>`, `<excerpt>`, `<user_question>`, `<|...|>`, comments) with `[filtered-tag]` and escapes remaining XML tags (`&lt;...&gt;`).
  - `sanitizeDocumentMetadata` strips control characters, quotes, and delimiters from filenames.
  - `containsServerSecrets` blocks any generated output containing configured runtime secrets (`jwtSecret`, `geminiApiKey`, `mongodbUri`, decoded URI password `>= 10` chars) or `AIza...` / `mongodb(+srv)://` / JWT / Bearer patterns (`502 OUTPUT_POLICY_BLOCKED`).
- **Error & Log Sanitization (`errorHandler.ts`, `logger.ts`):** Mongoose `ValidationError` / `CastError` and unexpected internal errors never expose raw DB/driver/stack details in HTTP JSON responses, and `sanitizeLogText`/`sanitizeMeta` recursively redact credentials, passwords, tokens, keys, and MongoDB URIs across strings, arrays, objects, circular refs, and `Error` objects.
- **Frontend XSS Safety:** `client/` renders all user/AI/PDF text through React text nodes with zero `dangerouslySetInnerHTML`, `innerHTML`, or `localStorage`/`sessionStorage` token storage.

---

## API Reference Summary

- **Health:** `GET /api/health`
- **Auth:** `GET /api/auth/csrf`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- **Documents (auth + owner scoped):** `POST /api/documents`, `POST /api/documents/sync-embeddings`, `POST /api/documents/:id/embeddings`, `GET /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/file`, `DELETE /api/documents/:id`
- **Chat & Conversations (auth + owner scoped):** `POST /api/chat`, `GET /api/conversations`, `GET /api/conversations/:id`, `DELETE /api/conversations/:id`

---

## Design Decisions, Trade-offs, Limitations & Omitted Features

- **Per-User `tokenVersion` vs Per-Session Token Store:** Logging out revokes all active tokens for that user across all devices/tabs (`tokenVersion += 1`), trading independent per-device sessions for zero-bloat database validation.
- **MongoDB TTL Rate Limiting vs Redis:** Backed distributed rate limiting with `RateLimitBucket` on MongoDB Atlas (avoiding an extra Redis dependency in local/take-home setup) while adding one indexed `findOneAndUpdate` per rate-limited route hit and degrading cleanly to process-local memory limits during DB outages.
- **Per-Process Worker & Cache State:** `MAX_CONCURRENT_PDF_PARSES` (`activePdfParses`) and `readinessCache` TTL are tracked per Node server instance rather than globally across containers.
- **No OCR for Image-Only PDFs:** Relies on embedded PDF text streams (`pdfjs-dist`); scanned image PDFs reject with `400 EMPTY_PDF_CONTENT`.
- **Single-Turn Retrieval:** Queries embed only the latest question rather than rewriting follow-ups from conversation history, preventing topic bleed while keeping threads clean.
- **Synchronous Request Handling:** PDF upload/embedding and RAG chat run per-request (isolated inside Workers / bounded timeouts) rather than introducing external background job queues (`BullMQ`/workers).
- **Omitted Features:** Self-service password reset, email verification, multi-user document sharing, streaming SSE chat tokens, and automated browser E2E suite (Playwright/Cypress).

---

## Known Risks

- **Atlas Vector Search Eventual Consistency:** Newly uploaded or deleted chunks typically take 1–3 seconds to synchronize inside MongoDB Atlas Vector Search indexes.
- **External Gemini API Availability / Quotas:** Upstream `503 UNAVAILABLE` or `429` spikes from Google's Gemini API affect chat/embedding latency or availability (observed intermittently during live verification; mapped cleanly to user-safe `503`/`429` responses).
- **Unproxied `TRUST_PROXY` Misconfiguration:** Enabling `TRUST_PROXY=1` without a trusted reverse proxy stripping client-supplied `X-Forwarded-For` headers allows IP spoofing against IP-keyed auth limits; keep `TRUST_PROXY=false` unless deployed behind an actual proxy.
- **Visual Inline PDF Rendering:** Inline HTTP PDF delivery, headers, and CSP were verified programmatically against Express, while visual rendering inside Chrome's PDF plugin was not exercised in a headless browser after the latest delivery-header updates.

---

## AI-Assisted Development Process

### How Antigravity Was Used
Antigravity was used iteratively as an engineering pair across clearly scoped milestones—never as a single-shot generator or pre-built template:
1. **Phased Delivery:** Project foundation (Phase 1) -> MongoDB Atlas & JWT cookie auth (Phase 2A) -> secure PDF ingestion & management (Phase 2B) -> Gemini embeddings, Atlas Vector Search, RAG, citations & UI (Phase 2C).
2. **Targeted Refinement:** Adding Individual PDF vs All Documents scope separation, automatic multi-PDF source identification, SaaS UI/UX polish, and hiding citations on no-evidence fallbacks.
3. **Read-Only Audit & Incremental Hardening:** Conducting a full read-only security audit first, then implementing and verifying fixes task-by-task (Medium security fixes, full deletion/historical-message redaction, JWT `tokenVersion` revocation, shared rate limiting & `trust proxy`, private PDF delivery hardening, isolated Worker parsing timeouts/limits, and Vector Search TTL readiness caching).

### Important Prompts & Engineering Rules Followed
- Explicit phase boundaries ("wait for approval before moving to the next phase", "do not rebuild or redesign UI").
- Strict prohibition on hardcoded secrets, fake/mocked core AI functionality, cross-user data leaks, or skipping ESLint/TypeScript/build verification.
- Requirement to verify against real MongoDB Atlas and Gemini API integration tests wherever possible and distinguish live vs mocked checks honestly.

### Example of an AI-Generated Issue Caught & Corrected
- **Historical Data Retention Gap After PDF Deletion:** Early Phase 2B/2C `deleteUserDocument` removed the stored PDF file first and deleted `DocumentChunk` records, **but left `ChatMessage.citations` excerpts and synthesized AI `ChatMessage.content` intact in historical conversations** (violating *"When I delete something, I expect it to be gone"*), and unlinking the PDF before deleting DB records risked leaving inaccessible broken records on partial DB failure.
- **Correction Applied:** Identified during the security audit and fixed by introducing an atomic `"deleting"` status lock, ordering DB chunk/citation cleanup before file unlinking (`staleStoragePaths` included), keeping `DocumentModel` deletion last for safe retries, and atomically replacing historical assistant messages citing the deleted PDF (including multi-PDF responses) with `"This response has been removed because its source document was deleted."` while preserving unrelated conversations and other PDFs' citations.

### Human Verification & Testing Practices
- Reviewed changes between phases before approving progression, verifying real MongoDB Atlas connection, Vector Search index setup, and `.env` exclusions from Git.
- Enforced post-edit ESLint, `tsc --noEmit`, `next build`, and real API/database integration scripts rather than relying solely on unit mocks or unverified claims.

---

## Testing Instructions & Final Testing Checklist

### Running Automated Static & Build Checks

```bash
# Backend checks
cd server
npm run lint
npm run typecheck
npm run build

# Frontend checks
cd ../client
npm run lint
npm run typecheck
npm run build
```

> Note: Neither `server/package.json` nor `client/package.json` ships a permanent `npm test` suite inside the repo; integration verification was executed via live Express/MongoDB Atlas/Gemini verification scripts and build checks as detailed below.

### Final Submission Testing Checklist

| Area | Check / Scenario | Verification Status |
| --- | --- | --- |
| **Builds & Static Checks** | `server` ESLint, `tsc --noEmit`, `tsc` build & `client` ESLint, `tsc --noEmit`, `next build` pass with 0 errors | Verified (`exit code 0`) |
| **Authentication & Session** | Register (`201`), login (`200`), `/api/auth/me` (`200`), duplicate email (`409`), weak password/bad email (`400`), bad password (`401`) | Verified via live Express + MongoDB Atlas tests |
| **JWT Revocation** | `POST /api/auth/logout` bumps `tokenVersion`; old cookie/Bearer token returns `401 TOKEN_REVOKED`; re-login succeeds; User B unaffected; expired/legacy/malformed tokens return `401` | Verified via live Express + MongoDB Atlas tests (synthetic tokens used for expired/malformed edge cases) |
| **CSRF & Headers** | Missing `X-CSRF-Token`, evil `Origin`, evil `Referer`, `Sec-Fetch-Site: cross-site` return `403`; form-urlencoded returns `415`; Helmet headers present | Verified via live HTTP tests |
| **PDF Upload & Limits** | Valid PDF upload (`201`), invalid MIME/signature/empty/corrupt (`400`), oversized (`413`), page limit (`400`), extracted text limit (`413`), concurrency busy (`503`), hard Worker timeout (`408`), zero leftover temp files | Verified via live HTTP/Worker tests (limit overrides/test workers used for tight hang/small-threshold triggers) |
| **Private File Delivery** | Owner streams `%PDF-` inline with `nosniff`, `private, no-store`, CSP, sanitized `Content-Disposition`; cross-user gets `403`; deleting/missing file gets `404` without path leaks; stream error safe | Verified via live HTTP tests (stream `EIO` simulated; live Chrome inline viewer UI not visually tested after last header update) |
| **Replacement & Concurrency** | Replacing a PDF updates version (`v1 -> v2`), cleans old chunks/files, rolls back failed replacements preserving `v1`, returns `409` on concurrent replacement race | Verified via live Express + MongoDB Atlas + Gemini tests |
| **Deletion & Redaction** | Delete removes file + stale paths + all version chunks/embeddings, clears conversation metadata, redacts affected single/multi-PDF AI answers, preserves unrelated citations/messages, supports partial-failure retry | Verified via live Atlas + Gemini tests (final `deleteOne` failure simulated to test retry) |
| **RAG Modes & Citations** | Individual PDF isolation (refuses facts from other PDFs), All Documents auto-identification across multiple PDFs, page citations match retrieved chunks, no-evidence fallback hides citations | Verified via live Atlas Vector Search + Gemini tests (fallback contradiction guard also verified via mock) |
| **Prompt Injection & Logs** | `<system>` tags neutralized, output secret filter blocks keys/URIs, raw DB errors masked in responses, recursive log redaction masks passwords/keys/URIs/circular objects | Verified via live RAG + unit tests |
| **Rate Limit & Proxy** | User-scoped upload/sync & IP auth limits return `429`; 2-instance shared MongoDB `RateLimitBucket` sync verified; `TRUST_PROXY=false` blocks `X-Forwarded-For` spoofing; `TRUST_PROXY=1` extracts real IP | Verified via live 2-server MongoDB Atlas tests (bucket outage mocked to verify memory fallback) |
| **Git & Secret Hygiene** | `.env` / `.env.local` / `node_modules` / `dist` / `.next` / `storage` ignored and untracked; zero hardcoded secrets in un-ignored files | Verified via `git check-ignore`, `git ls-files`, and pattern scan |
