/**
 * Pagewell API client.
 * Auth: server-minted Bearer session (user switcher re-mints via /session/switch).
 * No shared access code — public demo relies on per-IP rate limits.
 */
import type {
  AuditEvent,
  DigestResponse,
  PageDetail,
  PageSummary,
  User,
  Workspace,
} from "./types";

const RAILWAY_API_BASE =
  "https://prototype-production-205b8128.up.railway.app";

const SESSION_KEY = "pagewell_session_token";

const API_BASE = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  (import.meta.env.PROD ? RAILWAY_API_BASE : "")
).replace(/\/$/, "");

export function getApiBaseLabel(): string {
  return API_BASE || "(same origin / Vite proxy)";
}

export function getSessionToken(): string {
  try {
    return (sessionStorage.getItem(SESSION_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setSessionToken(token: string): void {
  try {
    sessionStorage.setItem(SESSION_KEY, token);
  } catch {
    // ignore
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

function headers(json = false, withSession = true): HeadersInit {
  const h: Record<string, string> = {};
  if (json) h["Content-Type"] = "application/json";
  if (withSession) {
    const token = getSessionToken();
    if (token) h.Authorization = `Bearer ${token}`;
  }
  return h;
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let data: T & { error?: string };
  try {
    data = JSON.parse(raw) as T & { error?: string };
  } catch {
    throw new ApiError(
      response.status === 404
        ? "API route missing — redeploy the Railway backend (still on the old starter)."
        : `API returned non-JSON (${response.status}). Redeploy Railway if this persists.`,
      response.status,
    );
  }
  if (!response.ok) {
    throw new ApiError(
      data.error || `Request failed (${response.status})`,
      response.status,
    );
  }
  return data;
}

export type SessionBootstrap = {
  token: string;
  expiresAt: string;
  user: User;
  workspace: Workspace;
  users: User[];
  pages: PageSummary[];
};

/** Start a signed session for a seed persona. */
export async function createSession(userId: string): Promise<SessionBootstrap> {
  const response = await fetch(apiUrl("/api/session"), {
    method: "POST",
    headers: headers(true, false),
    body: JSON.stringify({ userId }),
  });
  const data = await readJson<SessionBootstrap>(response);
  setSessionToken(data.token);
  return data;
}

/** Switch persona with an existing valid session. */
export async function switchSession(userId: string): Promise<{
  token: string;
  expiresAt: string;
  user: User;
}> {
  const response = await fetch(apiUrl("/api/session/switch"), {
    method: "POST",
    headers: headers(true, true),
    body: JSON.stringify({ userId }),
  });
  const data = await readJson<{
    token: string;
    expiresAt: string;
    user: User;
  }>(response);
  setSessionToken(data.token);
  return data;
}

export async function fetchWorkspace(): Promise<{
  workspace: Workspace;
  users: User[];
  pages: PageSummary[];
  viewer: User;
}> {
  const response = await fetch(apiUrl("/api/workspace"), {
    headers: headers(),
  });
  return readJson(response);
}

export async function fetchPageDetail(pageId: string): Promise<PageDetail> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}`), {
    headers: headers(),
  });
  return readJson(response);
}

export async function requestReview(
  pageId: string,
  body: {
    reviewerIds: string[];
    dueDate: string;
    rule: { type: "all" } | { type: "n_of_m"; n: number };
  },
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/request-review`), {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify(body),
  });
  return readJson(response);
}

export async function decideReview(
  pageId: string,
  decision: "approved" | "changes_requested",
  note?: string,
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/decide`), {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({ decision, note }),
  });
  return readJson(response);
}

export async function editPage(
  pageId: string,
  content: string,
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/edit`), {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({ content }),
  });
  return readJson(response);
}

export async function fetchPageAudit(
  pageId: string,
): Promise<{ events: AuditEvent[] }> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/audit`), {
    headers: headers(),
  });
  return readJson(response);
}

export async function fetchAdminAudit(): Promise<{ events: AuditEvent[] }> {
  const response = await fetch(apiUrl("/api/admin/audit"), {
    headers: headers(),
  });
  return readJson(response);
}

const DIGEST_COOLDOWN_MS = 90_000;
const DIGEST_MAX_PER_HOUR = 4;
const DIGEST_LAST_KEY = "pagewell_digest_last_ms";
const DIGEST_LOG_KEY = "pagewell_digest_log";

function readDigestLog(): number[] {
  try {
    const raw = sessionStorage.getItem(DIGEST_LOG_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - 60 * 60 * 1000;
    return parsed.filter(
      (value): value is number =>
        typeof value === "number" && value >= cutoff,
    );
  } catch {
    return [];
  }
}

function writeDigestLog(times: number[]): void {
  try {
    sessionStorage.setItem(DIGEST_LOG_KEY, JSON.stringify(times));
  } catch {
    // ignore
  }
}

/** Client-side gate so public visitors cannot spam Claude digests. */
export function getDigestGateState(): {
  allowed: boolean;
  retryAfterMs: number;
  remainingThisHour: number;
} {
  const now = Date.now();
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(DIGEST_LAST_KEY) || "0") || 0;
  } catch {
    last = 0;
  }
  const log = readDigestLog();
  const sinceCooldown = now - last;
  const cooldownLeft = Math.max(0, DIGEST_COOLDOWN_MS - sinceCooldown);
  const remainingThisHour = Math.max(0, DIGEST_MAX_PER_HOUR - log.length);
  const retryAfterMs =
    remainingThisHour <= 0
      ? Math.max(cooldownLeft, (log[0] ?? now) + 60 * 60 * 1000 - now)
      : cooldownLeft;
  return {
    allowed: cooldownLeft === 0 && remainingThisHour > 0,
    retryAfterMs,
    remainingThisHour,
  };
}

export async function generateDigest(pageId: string): Promise<DigestResponse> {
  const gate = getDigestGateState();
  if (!gate.allowed) {
    const seconds = Math.ceil(gate.retryAfterMs / 1000);
    throw new ApiError(
      `Digest limit reached for this browser session. Try again in about ${seconds}s.`,
      429,
    );
  }

  const response = await fetch(apiUrl(`/api/pages/${pageId}/digest`), {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({}),
  });
  const data = await readJson<DigestResponse>(response);

  const now = Date.now();
  try {
    sessionStorage.setItem(DIGEST_LAST_KEY, String(now));
  } catch {
    // ignore
  }
  writeDigestLog([...readDigestLog(), now]);
  return data;
}

export async function rateDigest(
  pageId: string,
  rating: "up" | "down",
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/digest/feedback`), {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({ rating }),
  });
  return readJson(response);
}

export async function resetDemo(): Promise<unknown> {
  const response = await fetch(apiUrl("/api/demo/reset"), {
    method: "POST",
    headers: headers(true),
    body: "{}",
  });
  return readJson(response);
}
