/**
 * Allowed browser Origins for CORS + cross-site write checks.
 * Includes explicit CLIENT_ORIGIN entries and Vercel preview/prod hosts.
 */
export function parseClientOrigins(raw: string | undefined): string[] {
  return (raw ??
    "http://localhost:5173,http://127.0.0.1:5173,https://prototype.apps.grok.bot")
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
  if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
    return true;
  }
  try {
    const { protocol, hostname } = new URL(origin);
    if (protocol !== "https:") return false;
    // Vercel production + preview deployments
    if (hostname === "vercel.app" || hostname.endsWith(".vercel.app")) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
