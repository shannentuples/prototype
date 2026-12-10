/**
 * Per-IP rate limits for paid / abuse-prone paths only.
 * Persona switching is intentionally generous so the product feels snappy.
 */
import rateLimit from "express-rate-limit";

/** Tight limit on Claude digests — paid path. */
export const digestRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Digest limit reached. Try again in a few minutes.",
  },
});

/** Session mint — keep loose; people reload and switch often. */
export const sessionRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Session limit reached. Try again shortly." },
});

/** Mutating page actions only (not GETs or persona switch). */
export const pagewellWriteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Write limit reached. Try again shortly." },
});
