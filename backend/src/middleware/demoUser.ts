/**
 * Soft CSRF-ish guard for cookie-less APIs:
 * refuse cross-site state-changing fetches when the browser sends Sec-Fetch-Site.
 * Demo identity now comes from signed sessions (see session.ts), not X-User-Id.
 */
import type { RequestHandler } from "express";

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
