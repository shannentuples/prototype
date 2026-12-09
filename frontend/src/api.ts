/**
 * Tiny API helper.
 *
 * Locally: leave VITE_API_BASE_URL empty so requests stay same-origin
 * and Vite's proxy forwards /api to Express.
 *
 * Production (published app): default to the Railway API host.
 * That host is a public URL, not a secret — Cursor publish strips .env files.
 */

const RAILWAY_API_BASE =
  "https://prototype-production-205b8128.up.railway.app";

const API_BASE = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  (import.meta.env.PROD ? RAILWAY_API_BASE : "")
).replace(/\/$/, "");

/** Shown in the UI so demos make the backend target obvious. */
export function getApiBaseLabel(): string {
  return API_BASE || "(same origin / Vite proxy)";
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export type AskResponse = {
  answer: string;
  model: string;
};

export type ExtractResponse = {
  filename: string;
  numpages: number;
  text: string;
};

export type AskOptions = {
  /** Extracted PDF / document text Claude should use as context. */
  context?: string;
  filename?: string;
};

/**
 * Fold document text into the prompt string.
 * Railway may still be on an older /api/ask that only reads `prompt`
 * (and ignores a separate `context` field) — embedding keeps demos working.
 */
function buildAskPrompt(
  prompt: string,
  context?: string,
  filename?: string,
): string {
  const doc = context?.trim() || "";
  if (!doc) return prompt;

  // Soft ceiling so we stay under the backend's prompt length guard.
  const maxContext = 18_000;
  const truncated = doc.length > maxContext;
  const body = truncated ? doc.slice(0, maxContext) : doc;

  return [
    "Use the following document as primary context when answering.",
    `Document name: ${filename || "document"}`,
    truncated
      ? `(Document text was truncated to ${maxContext.toLocaleString()} characters.)`
      : "",
    "",
    "--- BEGIN DOCUMENT ---",
    body,
    "--- END DOCUMENT ---",
    "",
    "Question:",
    prompt,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export async function askClaude(
  prompt: string,
  options: AskOptions = {},
): Promise<AskResponse> {
  const fullPrompt = buildAskPrompt(
    prompt,
    options.context,
    options.filename,
  );

  const response = await fetch(apiUrl("/api/ask"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Send one combined prompt so older Railway deploys (prompt-only) still
    // see the PDF text. Avoid a separate `context` field here — a newer
    // backend would otherwise wrap the document twice.
    body: JSON.stringify({ prompt: fullPrompt }),
  });

  const data = (await response.json()) as AskResponse & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Ask failed (${response.status})`);
  }
  return data;
}

export async function extractPdf(file: File): Promise<ExtractResponse> {
  const form = new FormData();
  // Field name must match multer's upload.single("file") on the backend.
  form.append("file", file);

  const response = await fetch(apiUrl("/api/extract-pdf"), {
    method: "POST",
    body: form,
  });

  const data = (await response.json()) as ExtractResponse & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Extract failed (${response.status})`);
  }
  return data;
}

export async function checkHealth(): Promise<{ ok: boolean; hasAnthropicKey?: boolean }> {
  const response = await fetch(apiUrl("/api/health"));
  if (!response.ok) {
    throw new Error(`Health check failed (${response.status})`);
  }
  return (await response.json()) as { ok: boolean; hasAnthropicKey?: boolean };
}
