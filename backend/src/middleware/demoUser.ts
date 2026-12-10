/**
 * Soft CSRF-ish guard for cookie-less APIs.
 *
 * Frontend (Vercel/Grok) and API (Railway) are different sites, so browsers send
 * Sec-Fetch-Site: cross-site on real writes. Allow those when Origin is allowed;
 * still refuse cross-site writes from unknown origins.
 */
import type { RequestHandler } from "express";

import { isAllowedBrowserOrigin } from "./origins.js";

export function createRejectCrossSiteWrites(
  allowedOrigins: string[],
): RequestHandler {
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
    if (isAllowedBrowserOrigin(origin, allowedOrigins)) {
      next();
      return;
    }

    res.status(403).json({ error: "Cross-site write blocked." });
  };
}
