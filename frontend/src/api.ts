/**
 * Tiny API helper.
 *
 * Locally: leave the API base empty so requests stay same-origin and Vite's
 * proxy forwards /api to Express.
 *
 * Published builds: the visitor (you) enters API base + access token in the UI.
 * Those values stay in sessionStorage — they are never baked into the bundle,
 * so the shipped app does not hardcode an open paid backend.
 */

const API_BASE_KEY = "interview_api_base";
const API_TOKEN_KEY = "interview_api_token";

function normalizeBase(value: string): string {
  return value.trim().replace(/\/$/, "");
}

/** Env override for local/prod builds that inject VITE_API_BASE_URL. */
function envApiBase(): string {
  return normalizeBase(
    (import.meta.env.VITE_API_BASE_URL as string | undefined) || "",
  );
}

export function getStoredApiBase(): string {
  try {
    return normalizeBase(sessionStorage.getItem(API_BASE_KEY) || "");
  } catch {
    return "";
  }
}

export function getStoredApiToken(): string {
  try {
    return (sessionStorage.getItem(API_TOKEN_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveApiSettings(base: string, token: string): void {
  try {
    sessionStorage.setItem(API_BASE_KEY, normalizeBase(base));
    sessionStorage.setItem(API_TOKEN_KEY, token.trim());
  } catch {
    // Private mode / blocked storage — requests still use in-memory values via callers.
  }
}

/** Effective API host: saved settings, then env, then same-origin (local proxy). */
export function getApiBase(): string {
  return getStoredApiBase() || envApiBase();
}

export function getApiBaseLabel(): string {
  const base = getApiBase();
  return base || "(same origin / Vite proxy)";
}

function apiUrl(path: string): string {
  return `${getApiBase()}${path}`;
}

function authHeaders(json = false): HeadersInit {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  const token = getStoredApiToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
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
    headers: authHeaders(true),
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
    headers: authHeaders(false),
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
