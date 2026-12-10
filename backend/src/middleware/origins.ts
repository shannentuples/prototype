/**
 * Allowed browser Origins for CORS + cross-site write checks.
 * Explicit CLIENT_ORIGIN list only (localhost for dev + exact prod UI).
 */
export function parseClientOrigins(raw: string | undefined): string[] {
  return (raw ??
    "http://localhost:5173,http://127.0.0.1:5173,https://prototype-pagewell.vercel.app")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function isAllowedBrowserOrigin(
  origin: string | undefined,
  allowedOrigins: string[],
  options?: { allowMissing?: boolean },
): boolean {
  if (!origin) return Boolean(options?.allowMissing);
  return allowedOrigins.includes("*") || allowedOrigins.includes(origin);
}
