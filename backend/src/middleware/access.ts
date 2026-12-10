/**
 * Per-IP rate limits for the public Pagewell demo.
 * No shared access code — abuse control is rate limiting + signed sessions.
 */
import rateLimit from "express-rate-limit";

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

/** Session mint / persona switch — stop rapid identity churn. */
export const sessionRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many session requests. Slow down and try again." },
});

/** General Pagewell writes (edit, decide, request review, reset). */
export const pagewellWriteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Slow down and try again." },
});
