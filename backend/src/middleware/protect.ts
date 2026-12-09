/**
 * Guards for paid / upload routes.
 * Rate limits always apply. An access token is optional: if
 * INTERVIEW_API_TOKEN is set, require Authorization: Bearer <token>.
 * (Not required in the UI — only if you choose to set the env var.)
 */
import type { RequestHandler } from "express";
import rateLimit from "express-rate-limit";

function expectedToken(): string {
  return process.env.INTERVIEW_API_TOKEN?.trim() || "";
}

/** If INTERVIEW_API_TOKEN is set, require a matching Bearer token. */
export const requireApiToken: RequestHandler = (req, res, next) => {
  const expected = expectedToken();
  if (!expected) {
    next();
    return;
  }

  const header = req.headers.authorization ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";

  if (!provided || provided !== expected) {
    res.status(401).json({
      error: "Unauthorized. This server requires INTERVIEW_API_TOKEN.",
    });
    return;
  }

  next();
};

/** Tight limit on Claude calls — paid path. */
export const askRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many Ask requests. Try again in a few minutes." },
});

/** Slightly higher limit for PDF extract. */
export const extractRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many PDF uploads. Try again in a few minutes." },
});
