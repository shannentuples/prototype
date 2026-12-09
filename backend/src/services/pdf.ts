/**
 * PDF text extraction.
 *
 * Interview talking point: keep file parsing on the server so the browser
 * never needs to load a heavy PDF library, and so you can later add virus
 * scanning / size limits in one place.
 */
import { PDFParse } from "pdf-parse";

/**
 * Extract plain text from a PDF buffer (e.g. from multer memoryStorage).
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<{
  text: string;
  numpages: number;
}> {
  // pdf-parse v2: construct a parser with the raw bytes, then getText().
  const parser = new PDFParse({ data: buffer });

  try {
    const result = await parser.getText();
    const text = (result.text ?? "").trim();
    const numpages =
      typeof result.total === "number"
        ? result.total
        : Array.isArray(result.pages)
          ? result.pages.length
          : 0;

    return { text, numpages };
  } finally {
    // Free worker / parser resources when the library exposes destroy().
    await parser.destroy?.();
  }
}
