/**
 * Tiny API helper.
 *
 * Locally: leave VITE_API_BASE_URL empty so requests stay same-origin
 * and Vite's proxy forwards /api to Express.
 *
 * On Vercel: set VITE_API_BASE_URL to your Railway URL
 * (e.g. https://your-service.up.railway.app) — no trailing slash.
 */
/**
 * Production default is the public Railway API host (not a secret).
 * Cursor publish strips `.env.production`, so keep the live URL in code.
 * Local `vite` still prefers VITE_API_BASE_URL / the proxy when unset.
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

export async function askClaude(
  prompt: string,
  options: AskOptions = {},
): Promise<AskResponse> {
  const response = await fetch(apiUrl("/api/ask"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      context: options.context || undefined,
      filename: options.filename || undefined,
    }),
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
