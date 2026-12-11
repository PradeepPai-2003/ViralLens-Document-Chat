import type { ExtractedPage } from "./pdfExtractor.service";

export interface TextChunk {
  text: string;
  pageNumber: number;
  chunkIndex: number;
}

export interface ChunkingOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 150;

function findNaturalSplitIndex(
  text: string,
  start: number,
  maxEnd: number
): number {
  if (maxEnd >= text.length) {
    return text.length;
  }

  const slice = text.slice(start, maxEnd);
  const minPreferred = Math.floor(slice.length * 0.5);

  const paragraphBreak = slice.lastIndexOf("\n\n");
  if (paragraphBreak >= minPreferred) {
    return start + paragraphBreak + 2;
  }

  const lineBreak = slice.lastIndexOf("\n");
  if (lineBreak >= minPreferred) {
    return start + lineBreak + 1;
  }

  const sentenceBreak = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf("! ")
  );
  if (sentenceBreak >= minPreferred) {
    return start + sentenceBreak + 2;
  }

  const wordBreak = slice.lastIndexOf(" ");
  if (wordBreak >= minPreferred) {
    return start + wordBreak + 1;
  }

  return maxEnd;
}

function splitSinglePageText(
  pageText: string,
  chunkSize: number,
  chunkOverlap: number
): string[] {
  const normalized = pageText.trim();
  if (!normalized) {
    return [];
  }

  if (normalized.length <= chunkSize) {
    return [normalized];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    const maxEnd = Math.min(start + chunkSize, normalized.length);
    const end = findNaturalSplitIndex(normalized, start, maxEnd);
    const chunk = normalized.slice(start, end).trim();

    if (chunk.length > 0) {
      chunks.push(chunk);
    }

    if (end >= normalized.length) {
      break;
    }

    const nextStart = Math.max(end - chunkOverlap, start + 1);
    start = nextStart;
  }

  return chunks;
}

/**
 * Splits extracted PDF pages into overlapping chunks while preserving exact page boundaries.
 * Text from different pages is never merged into the same chunk.
 */
export function chunkExtractedPages(
  pages: ExtractedPage[],
  options: ChunkingOptions = {}
): TextChunk[] {
  const chunkSize = Math.max(200, options.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const chunkOverlap = Math.min(
    Math.max(0, options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP),
    Math.floor(chunkSize / 2)
  );

  const result: TextChunk[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const pageChunks = splitSinglePageText(page.text, chunkSize, chunkOverlap);
    for (const text of pageChunks) {
      result.push({
        text,
        pageNumber: page.pageNumber,
        chunkIndex,
      });
      chunkIndex += 1;
    }
  }

  return result;
}
