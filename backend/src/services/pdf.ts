/**
 * PDF text extraction.
 *
 * Interview talking point: keep file parsing on the server so the browser
 * never needs to load a heavy PDF library, and so you can later add virus
 * scanning / size limits in one place.
 *
 * pdf-parse v1's package entrypoint runs a debug script on import (looks for
 * a test PDF). Import the library file directly to avoid that side effect.
 */
// @ts-expect-error pdf-parse has no types for the deep lib path
import pdf from "pdf-parse/lib/pdf-parse.js";

/**
 * Extract plain text from a PDF buffer (e.g. from multer memoryStorage).
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<{
  text: string;
  numpages: number;
}> {
  const result = await pdf(buffer);
  return {
    text: (result.text ?? "").trim(),
    numpages: result.numpages ?? 0,
  };
}
