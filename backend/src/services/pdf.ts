/**
 * PDF text extraction via pdf2json (pure Node — no browser DOMMatrix).
 *
 * Interview talking point: keep file parsing on the server so the browser
 * never needs a heavy PDF library, and so you can later add size limits /
 * scanning in one place.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// pdf2json is CommonJS; createRequire keeps this reliable under NodeNext ESM.
const PDFParser = require("pdf2json") as new () => {
  on(event: string, cb: (data: unknown) => void): void;
  parseBuffer(buffer: Buffer): void;
};

type Pdf2JsonPage = {
  Texts?: Array<{ R?: Array<{ T?: string }> }>;
};

type Pdf2JsonData = {
  Pages?: Pdf2JsonPage[];
};

function decodePdfText(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Extract plain text from a PDF buffer (e.g. from multer memoryStorage).
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<{
  text: string;
  numpages: number;
}> {
  const parser = new PDFParser();

  const data = await new Promise<Pdf2JsonData>((resolve, reject) => {
    parser.on("pdfParser_dataError", (err) => {
      const message =
        err && typeof err === "object" && "parserError" in err
          ? String((err as { parserError: unknown }).parserError)
          : String(err);
      reject(new Error(message || "PDF parse failed"));
    });
    parser.on("pdfParser_dataReady", (pdfData) => {
      resolve(pdfData as Pdf2JsonData);
    });
    parser.parseBuffer(buffer);
  });

  const pages = data.Pages ?? [];
  const text = pages
    .map((page) =>
      (page.Texts ?? [])
        .map((item) =>
          (item.R ?? []).map((run) => decodePdfText(run.T ?? "")).join(""),
        )
        .join(" "),
    )
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();

  return {
    text,
    numpages: pages.length,
  };
}
