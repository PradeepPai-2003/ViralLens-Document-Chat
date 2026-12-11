import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env";

const PDF_MAGIC_PREFIX = Buffer.from("%PDF-", "ascii");

export async function ensurePrivateStorageDirectories(): Promise<void> {
  await fs.mkdir(env.uploadsDir, { recursive: true });
  await fs.mkdir(env.tempUploadsDir, { recursive: true });
}

/**
 * Strips path segments and unsafe characters from user-supplied filenames.
 */
export function sanitizeOriginalFilename(rawName: string): string {
  const baseName = path.basename(rawName || "document.pdf");
  const cleaned = baseName
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return "document.pdf";
  }

  return cleaned.slice(0, 200);
}

export function generateSafeStoredFilename(): string {
  return `${crypto.randomUUID()}.pdf`;
}

/**
 * Verifies the PDF magic signature (%PDF-) at the beginning of the file.
 */
export async function hasValidPdfSignature(filePath: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, "r");
    const stats = await handle.stat();
    if (stats.size < PDF_MAGIC_PREFIX.length) {
      return false;
    }
    const buffer = Buffer.alloc(PDF_MAGIC_PREFIX.length);
    const { bytesRead } = await handle.read(
      buffer,
      0,
      PDF_MAGIC_PREFIX.length,
      0
    );
    return (
      bytesRead === PDF_MAGIC_PREFIX.length && buffer.equals(PDF_MAGIC_PREFIX)
    );
  } finally {
    if (handle) {
      await handle.close();
    }
  }
}

/**
 * Moves a validated PDF from staging into the user's private storage directory.
 */
export async function moveFileToPrivateStorage(
  tempFilePath: string,
  ownerId: string,
  storedFilename: string
): Promise<string> {
  const userDir = path.join(env.uploadsDir, ownerId);
  await fs.mkdir(userDir, { recursive: true });

  const targetPath = path.join(userDir, storedFilename);
  try {
    await fs.rename(tempFilePath, targetPath);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: string }).code
        : undefined;
    if (code !== "EXDEV") {
      throw error;
    }
    await fs.copyFile(tempFilePath, targetPath);
    await safeUnlink(tempFilePath);
  }
  return targetPath;
}

/**
 * Verifies a stored file path resides strictly inside the owner's private upload directory.
 */
export function resolvePrivateStoragePath(
  storagePath: string,
  ownerId: string
): string | null {
  if (!storagePath || !ownerId) {
    return null;
  }
  const ownerRoot = path.resolve(env.uploadsDir, ownerId);
  const resolvedPath = path.resolve(storagePath);
  const prefix = ownerRoot.endsWith(path.sep)
    ? ownerRoot
    : `${ownerRoot}${path.sep}`;

  if (!resolvedPath.startsWith(prefix)) {
    return null;
  }
  return resolvedPath;
}

export async function safeUnlink(filePath: string | undefined): Promise<void> {
  if (!filePath) {
    return;
  }
  try {
    await fs.unlink(filePath);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: string }).code
        : undefined;
    if (code !== "ENOENT") {
      throw error;
    }
  }
}
