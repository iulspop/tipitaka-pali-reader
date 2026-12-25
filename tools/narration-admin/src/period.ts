// A host-only display preference, separate from authentication and report data.
const name = "__Host-tpr-period";
export const periods = ["1h", "24h", "7d", "28d"] as const;
export function preferredPeriod(cookies: string, fallback: unknown = "28d") {
  // Keep the reduced scan window when the service has restricted long queries.
  if (fallback === "1h") return "1h";
  const value = cookies.split(";").map(s => s.trim())
    .find(s => s.startsWith(name + "="))?.slice(name.length + 1);
  return periods.find(p => p === value) ?? periods.find(p => p === fallback) ?? "28d";
}

export function rememberPeriod(value: string) {
  if (!periods.some(p => p === value)) return;
  try {
    document.cookie = name + "=" + value + "; Path=/; Secure; SameSite=Lax; Max-Age=31536000";
  } catch { /* Keep the in-memory preference when storage is blocked. */ }
}

const sampleCookie = "__Host-tpr-synthetic";
export function prefersSynthetic(cookies: string) {
  return cookies.split(";").some(part => part.trim() === sampleCookie + "=1");
}
export function rememberSynthetic(enabled: boolean) {
  try {
    document.cookie = sampleCookie + "=1; Path=/; Secure; SameSite=Lax; Max-Age=" +
      (enabled ? 31536000 : 0);
  } catch { /* The current view still works without cookies. */ }
}
