/**
 * Soft CSRF-ish guard for cookie-less APIs.
 *
 * Frontend (grok.bot) and API (Railway) are different sites, so browsers send
 * Sec-Fetch-Site: cross-site on real demo writes. Allow those when Origin is on
 * the CORS allowlist; still refuse cross-site writes from unknown origins.
 */
import type { RequestHandler } from "express";

export function createRejectCrossSiteWrites(
  allowedOrigins: string[],
): RequestHandler {
  const allowAll = allowedOrigins.includes("*");
  const allowed = new Set(allowedOrigins);

  return (req, res, next) => {
    const method = req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      next();
      return;
    }

    const site = req.header("sec-fetch-site");
    if (!site || site === "same-origin" || site === "none") {
      next();
      return;
    }

    const origin = req.header("origin");
    if (origin && (allowAll || allowed.has(origin))) {
      next();
      return;
    }

    res.status(403).json({ error: "Cross-site write blocked." });
  };
}
