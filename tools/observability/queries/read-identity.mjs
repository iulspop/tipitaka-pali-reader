import { continuousFrom } from "../ingest/rotation.mjs";
// Compare the installed secret with the account token reviewed at assembly.
// Only sanitized status crosses the Worker boundary. No scans or token listing.
export async function readIdentity(env, clock = Date.now) {
  const valid = (value) =>
    typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  const live = env.BASIN_FROM !== undefined && clock() >= continuousFrom(env);
  if (live) env = { ...env, SQL_TOKEN: env.CONTINUOUS_SQL_TOKEN, SQL_TOKEN_ID: env.CONTINUOUS_SQL_TOKEN_ID };
  const expiry = live ? Number.MAX_SAFE_INTEGER : Number(env.SQL_TOKEN_EXPIRES);
  if (
    !valid(env.ACCOUNT) ||
    !valid(env.SQL_TOKEN_ID) ||
    !Number.isSafeInteger(expiry) ||
    !env.SQL_TOKEN
  )
    return { status: "unconfigured" };
  if (clock() >= expiry) return { status: "expired" };
  try {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" +
        env.ACCOUNT +
        "/tokens/verify",
      {
        method: "GET",
        headers: { Authorization: "Bearer " + env.SQL_TOKEN },
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return {
        status: [401, 403].includes(response.status) ? "denied" : "unavailable",
      };
    }
    const data = await response.json();
    const token = data?.result;
    const checked = clock();
    if (
      data?.success !== true ||
      !valid(token?.id) ||
      !Number.isSafeInteger(checked)
    )
      return { status: "unavailable" };
    if (checked >= expiry) return { status: "expired" };
    if (
      token.id !== env.SQL_TOKEN_ID ||
      token.status !== "active" ||
      (live ? token.expires_on != null : Date.parse(token.expires_on) !== expiry) ||
      (token.not_before != null && !(Date.parse(token.not_before) <= checked))
    )
      return { status: "mismatch" };
    return { status: "matched", checked, ...(live ? {} : { expiry }) };
  } catch {
    return { status: "unavailable" };
  }
}
