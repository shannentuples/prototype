/**
 * Pagewell API client.
 * Auth: server-minted Bearer session (not a client-picked X-User-Id).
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

const ACCESS_KEY = "pagewell_access_code";
const SESSION_KEY = "pagewell_session_token";

const API_BASE = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  (import.meta.env.PROD ? RAILWAY_API_BASE : "")
).replace(/\/$/, "");

export function getApiBaseLabel(): string {
  return API_BASE || "(same origin / Vite proxy)";
}

export function getAccessCode(): string {
  try {
    return (sessionStorage.getItem(ACCESS_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setAccessCode(code: string): void {
  try {
    sessionStorage.setItem(ACCESS_KEY, code.trim());
  } catch {
    // ignore
  }
}

export function clearAccessCode(): void {
  try {
    sessionStorage.removeItem(ACCESS_KEY);
  } catch {
    // ignore
  }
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
  needsAccessCode: boolean;

  constructor(message: string, status: number, needsAccessCode = false) {
    super(message);
    this.status = status;
    this.needsAccessCode = needsAccessCode;
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & {
    error?: string;
    needsAccessCode?: boolean;
  };
  if (!response.ok) {
    throw new ApiError(
      data.error || `Request failed (${response.status})`,
      response.status,
      Boolean(data.needsAccessCode) || response.status === 401,
    );
  }
  return data;
}

export async function fetchAccessStatus(): Promise<{ accessRequired: boolean }> {
  const response = await fetch(apiUrl("/api/access"));
  return readJson(response);
}

export type SessionBootstrap = {
  token: string;
  expiresAt: string;
  user: User;
  workspace: Workspace;
  users: User[];
  pages: PageSummary[];
};

/** Unlock + choose initial persona — server mints the session. */
export async function createSession(
  accessCode: string,
  userId: string,
): Promise<SessionBootstrap> {
  const response = await fetch(apiUrl("/api/session"), {
    method: "POST",
    headers: headers(true, false),
    body: JSON.stringify({ accessCode, userId }),
  });
  const data = await readJson<SessionBootstrap>(response);
  setAccessCode(accessCode);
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

export async function generateDigest(pageId: string): Promise<DigestResponse> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/digest`), {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({}),
  });
  return readJson(response);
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
