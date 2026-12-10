/**
 * Allowed browser Origins for CORS + cross-site write checks.
 * Explicit CLIENT_ORIGIN list only — no *.vercel.app wildcard.
 * Always includes local Vite + the exact production UI origin.
 */

const BUILTIN_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://prototype-pagewell.vercel.app",
] as const;

export function parseClientOrigins(raw: string | undefined): string[] {
  const fromEnv = (raw ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return [...new Set([...BUILTIN_ORIGINS, ...fromEnv])];
}

export function isAllowedBrowserOrigin(
  origin: string | undefined,
  allowedOrigins: string[],
  options?: { allowMissing?: boolean },
): boolean {
  if (!origin) return Boolean(options?.allowMissing);
  return allowedOrigins.includes("*") || allowedOrigins.includes(origin);
}
