/**
 * Signed demo sessions.
 *
 * Interview talking point: the browser never "is" a user by picking an id.
 * It asks the server to mint a short-lived signed token for a known seed user
 * after presenting the shared demo access code. Spoofing X-User-Id does nothing.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

import {
  expectedAccessCode,
  isHostedDeploy,
} from "./access.js";
import { requireUser } from "../store.js";

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

type SessionPayload = {
  userId: string;
  exp: number;
};

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

function sessionSecret(): string {
  const explicit = process.env.PAGEWELL_SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const access = expectedAccessCode();
  if (access) return `pagewell-session:${access}`;
  // Local-only fallback so `npm run dev` works without env.
  return "pagewell-local-dev-session-secret";
}

function b64url(input: Buffer | string): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromB64url(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return Buffer.from(padded + pad, "base64");
}

function sign(payloadPart: string): string {
  return b64url(
    createHmac("sha256", sessionSecret()).update(payloadPart).digest(),
  );
}

export function mintSessionToken(userId: string): {
  token: string;
  expiresAt: string;
} {
  requireUser(userId);
  const exp = Date.now() + SESSION_TTL_MS;
  const payload: SessionPayload = { userId, exp };
  const payloadPart = b64url(JSON.stringify(payload));
  const token = `${payloadPart}.${sign(payloadPart)}`;
  return { token, expiresAt: new Date(exp).toISOString() };
}

export function verifySessionToken(token: string): SessionPayload {
  const [payloadPart, sig] = token.split(".");
  if (!payloadPart || !sig) {
    throw Object.assign(new Error("Invalid session token"), { status: 401 });
  }
  const expected = sign(payloadPart);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw Object.assign(new Error("Invalid session signature"), { status: 401 });
  }
  const payload = JSON.parse(fromB64url(payloadPart).toString("utf8")) as SessionPayload;
  if (!payload?.userId || typeof payload.exp !== "number") {
    throw Object.assign(new Error("Invalid session payload"), { status: 401 });
  }
  if (Date.now() > payload.exp) {
    throw Object.assign(new Error("Session expired — unlock again."), {
      status: 401,
    });
  }
  requireUser(payload.userId);
  return payload;
}

export function assertAccessCode(provided: unknown): void {
  const expected = expectedAccessCode();
  if (!expected) {
    if (isHostedDeploy()) {
      throw Object.assign(
        new Error(
          "Server misconfigured: set PAGEWELL_ACCESS_CODE on Railway.",
        ),
        { status: 503, needsAccessCode: true },
      );
    }
    return;
  }
  const code = typeof provided === "string" ? provided.trim() : "";
  if (!code || code !== expected) {
    throw Object.assign(new Error("Demo access code required."), {
      status: 401,
      needsAccessCode: true,
    });
  }
}

/** Require a Bearer session minted by this server. Ignores X-User-Id. */
export const attachSessionUser: RequestHandler = (req, res, next) => {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    res.status(401).json({
      error: "Missing demo session. Unlock with the access code first.",
      needsAccessCode: true,
    });
    return;
  }
  try {
    const payload = verifySessionToken(token);
    req.userId = payload.userId;
    next();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid demo session";
    const status =
      error && typeof error === "object" && "status" in error
        ? Number((error as { status: number }).status) || 401
        : 401;
    res.status(status).json({
      error: message,
      needsAccessCode: true,
    });
  }
};
