/**
 * PDF text extraction.
 *
 * Interview talking point: keep file parsing on the server so the browser
 * never needs to load a heavy PDF library, and so you can later add virus
 * scanning / size limits in one place.
 *
 * pdf-parse v2 needs Node 20+ (DOMMatrix). Railway is pinned to Node 22 via
 * nixpacks.toml / .nvmrc. Import is done inside this function so /health can
 * boot even if PDF deps misbehave.
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<{
  text: string;
  numpages: number;
}> {
  const { PDFParse } = await import("pdf-parse");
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
    await parser.destroy?.();
  }
}
