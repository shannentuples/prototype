/**
 * Per-IP rate limits for paid / abuse-prone paths only.
 * Persona switching is intentionally generous so the product feels snappy.
 */
import rateLimit, { type AugmentedRequest } from "express-rate-limit";

function formatRetryWhen(resetTime: Date | undefined): string {
  if (!resetTime) return "in about an hour";
  const ms = resetTime.getTime() - Date.now();
  if (ms <= 0) return "shortly";
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes === 1) return "in about 1 minute";
  if (minutes < 60) return `in about ${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? "in about 1 hour" : `in about ${hours} hours`;
}

/** Claude digests — room for a full eval suite + shared demo use. */
export const digestRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res, _next, options) {
    const resetTime = (req as AugmentedRequest).rateLimit?.resetTime;
    const when = formatRetryWhen(resetTime);
    res.status(options.statusCode).json({
      error: `Digest limit reached for this network (60 per hour). This keeps Claude API cost under control for the shared workspace. You can try again ${when}.`,
    });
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
