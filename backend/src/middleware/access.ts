/**
 * Shared demo access gate for public deploys.
 * When PAGEWELL_ACCESS_CODE is set (required on Railway), every Pagewell
 * API call must send matching X-Pagewell-Access. This keeps the interview
 * user-switcher, but stops anonymous internet abuse of the shared API.
 */
import type { RequestHandler } from "express";
import rateLimit from "express-rate-limit";

export function expectedAccessCode(): string {
  return process.env.PAGEWELL_ACCESS_CODE?.trim() || "";
}

export function isHostedDeploy(): boolean {
  return Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_PROJECT_ID ||
      process.env.REQUIRE_PAGEWELL_ACCESS === "1",
  );
}

export const requirePagewellAccess: RequestHandler = (req, res, next) => {
  const expected = expectedAccessCode();

  if (!expected) {
    if (isHostedDeploy()) {
      res.status(503).json({
        error:
          "Server misconfigured: set PAGEWELL_ACCESS_CODE on Railway before exposing this API.",
        needsAccessCode: true,
      });
      return;
    }
    // Local interview loop — open unless you set a code.
    next();
    return;
  }

  const provided = String(req.header("x-pagewell-access") || "").trim();
  if (!provided || provided !== expected) {
    res.status(401).json({
      error: "Demo access code required.",
      needsAccessCode: true,
    });
    return;
  }
  next();
};

/** Tight limit on Claude digests — paid path. */
export const digestRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many digest requests. Try again in a few minutes.",
  },
});

export const pagewellWriteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Slow down and try again." },
});
