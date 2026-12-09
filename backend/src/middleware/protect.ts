/**
 * Shared guards for paid / upload routes:
 * - Bearer token when INTERVIEW_API_TOKEN is set (required on Railway)
 * - Per-IP rate limits so a public UI cannot freely burn Claude spend
 */
import type { RequestHandler } from "express";
import rateLimit from "express-rate-limit";

function expectedToken(): string {
  return process.env.INTERVIEW_API_TOKEN?.trim() || "";
}

function isHostedDeploy(): boolean {
  return Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_PROJECT_ID ||
      process.env.REQUIRE_API_TOKEN === "1",
  );
}

/**
 * When INTERVIEW_API_TOKEN is set, require Authorization: Bearer <token>.
 * On Railway (or REQUIRE_API_TOKEN=1), refuse to run open if the token is missing.
 */
export const requireApiToken: RequestHandler = (req, res, next) => {
  const expected = expectedToken();

  if (!expected) {
    if (isHostedDeploy()) {
      res.status(503).json({
        error:
          "Server misconfigured: set INTERVIEW_API_TOKEN on Railway so Ask/Extract are not open to the internet.",
      });
      return;
    }
    // Local interview loop: allow without a token when unset.
    next();
    return;
  }

  const header = req.headers.authorization ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";

  if (!provided || provided !== expected) {
    res.status(401).json({
      error: "Unauthorized. Set the same access token in the UI that INTERVIEW_API_TOKEN uses on the server.",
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

/** Slightly higher limit for PDF extract (cheaper than Claude, still abuseable). */
export const extractRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many PDF uploads. Try again in a few minutes." },
});
