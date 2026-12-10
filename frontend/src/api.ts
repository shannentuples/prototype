/**
 * Pagewell API client.
 * Production builds talk to Railway; local Vite proxies /api → Express.
 * Hosted APIs expect X-Pagewell-Access (demo code in sessionStorage).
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

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

function headers(userId?: string, json = false): HeadersInit {
  const h: Record<string, string> = {};
  if (json) h["Content-Type"] = "application/json";
  if (userId) h["X-User-Id"] = userId;
  const access = getAccessCode();
  if (access) h["X-Pagewell-Access"] = access;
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

export async function fetchWorkspace(): Promise<{
  workspace: Workspace;
  users: User[];
  pages: PageSummary[];
}> {
  const response = await fetch(apiUrl("/api/workspace"), {
    headers: headers(),
  });
  return readJson(response);
}

export async function fetchPageDetail(
  userId: string,
  pageId: string,
): Promise<PageDetail> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}`), {
    headers: headers(userId),
  });
  return readJson(response);
}

export async function requestReview(
  userId: string,
  pageId: string,
  body: {
    reviewerIds: string[];
    dueDate: string;
    rule: { type: "all" } | { type: "n_of_m"; n: number };
  },
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/request-review`), {
    method: "POST",
    headers: headers(userId, true),
    body: JSON.stringify(body),
  });
  return readJson(response);
}

export async function decideReview(
  userId: string,
  pageId: string,
  decision: "approved" | "changes_requested",
  note?: string,
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/decide`), {
    method: "POST",
    headers: headers(userId, true),
    body: JSON.stringify({ decision, note }),
  });
  return readJson(response);
}

export async function editPage(
  userId: string,
  pageId: string,
  content: string,
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/edit`), {
    method: "POST",
    headers: headers(userId, true),
    body: JSON.stringify({ content }),
  });
  return readJson(response);
}

export async function fetchPageAudit(
  userId: string,
  pageId: string,
): Promise<{ events: AuditEvent[] }> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/audit`), {
    headers: headers(userId),
  });
  return readJson(response);
}

export async function fetchAdminAudit(
  userId: string,
): Promise<{ events: AuditEvent[] }> {
  const response = await fetch(apiUrl("/api/admin/audit"), {
    headers: headers(userId),
  });
  return readJson(response);
}

export async function generateDigest(
  userId: string,
  pageId: string,
): Promise<DigestResponse> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/digest`), {
    method: "POST",
    headers: headers(userId, true),
    body: JSON.stringify({}),
  });
  return readJson(response);
}

export async function rateDigest(
  userId: string,
  pageId: string,
  rating: "up" | "down",
): Promise<unknown> {
  const response = await fetch(apiUrl(`/api/pages/${pageId}/digest/feedback`), {
    method: "POST",
    headers: headers(userId, true),
    body: JSON.stringify({ rating }),
  });
  return readJson(response);
}

export async function resetDemo(userId: string): Promise<unknown> {
  const response = await fetch(apiUrl("/api/demo/reset"), {
    method: "POST",
    headers: headers(userId, true),
    body: "{}",
  });
  return readJson(response);
}
