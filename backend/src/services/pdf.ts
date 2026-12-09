/**
 * PDF text extraction.
 *
 * Interview talking point: keep file parsing on the server so the browser
 * never needs to load a heavy PDF library, and so you can later add virus
 * scanning / size limits in one place.
 *
 * We use pdf-parse v1 (pdf.js-based, Node-friendly) rather than the v2 API,
 * which pulls in browser DOM globals that break on older Node runtimes.
 */
import pdf from "pdf-parse";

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
