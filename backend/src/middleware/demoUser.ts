/**
 * Demo auth: the UI sends X-User-Id for the user switcher.
 * Not real authentication — interview talking point for a later hard gate.
 */
import type { RequestHandler } from "express";

import { requireUser } from "../store.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export const attachDemoUser: RequestHandler = (req, res, next) => {
  const userId = String(req.header("x-user-id") || "").trim();
  if (!userId) {
    res.status(401).json({
      error: "Missing X-User-Id header (use the Pagewell user switcher).",
    });
    return;
  }
  try {
    requireUser(userId);
    req.userId = userId;
    next();
  } catch {
    res.status(401).json({ error: `Unknown user id: ${userId}` });
  }
};

/**
 * Soft CSRF-ish guard for cookie-less APIs still helps published apps:
 * refuse cross-site state-changing fetches when the browser sends Sec-Fetch-Site.
 */
export const rejectCrossSiteWrites: RequestHandler = (req, res, next) => {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }
  const site = req.header("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    res.status(403).json({ error: "Cross-site write blocked." });
    return;
  }
  next();
};
