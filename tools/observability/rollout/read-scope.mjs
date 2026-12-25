// Inspect account token metadata only. A secret binding does not disclose the
// installed token ID. Keep that fact separate from the registered policy.
import { isDeepStrictEqual } from "node:util";
import { receiptSlice, weeklyBucket } from "../ingest/rotation.mjs";
import { readCommand } from "./inventory.mjs";

const bucketRead = "6a018a9f2fc74eb6b293b0c548f38b39";
const sqlRead = "f45430d92e2b4a6cb9f94f2594c141b8";
const catalogRead = "45db74139a62490b9b60eb7c4f34994b";
const valid = (id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

export function verifyReadScope(input, record, token, now = Date.now()) {
  const { start, account, sundayFrom } = input;
  const end = Date.parse(input.through);
  const expiry = Date.parse(input.expiresOn);
  if (
    !valid(account) ||
    !valid(record?.id) ||
    token?.id !== record.id ||
    token.status !== "active" ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    !(end > start) ||
    end - start > 42 * 86400000 ||
    !(expiry >= end) ||
    expiry <= now ||
    Date.parse(record.expires) !== expiry ||
    Date.parse(token.expires_on) !== expiry ||
    (token.not_before != null && !(Date.parse(token.not_before) <= now))
  )
    throw Error("Invalid dashboard credential identity or lifetime");

  const buckets = {};
  for (let at = start; at < end;) {
    const slice = receiptSlice({ SUNDAY_FROM: sundayFrom }, at);
    const name = weeklyBucket("production", slice.name);
    buckets["com.cloudflare.edge.r2.bucket." + account + "_default_" + name] =
      "*";
    at = slice.end;
  }
  const exact = (p, ids, resources) =>
    p?.effect === "allow" &&
    Array.isArray(p.permission_groups) &&
    isDeepStrictEqual(
      p.permission_groups.map((g) => g?.id).sort(),
      ids.sort(),
    ) &&
    isDeepStrictEqual(p.resources, resources);
  if (
    !Array.isArray(token.policies) ||
    token.policies.length !== 2 ||
    !token.policies.some((p) => exact(p, [bucketRead], buckets)) ||
    !token.policies.some((p) =>
      exact(p, [sqlRead, catalogRead], {
        ["com.cloudflare.api.account." + account]: "*",
      }),
    )
  )
    throw Error("Dashboard read policy differs from approved storage");
  return {
    bucketItemRead: Object.keys(buckets).length,
    accountReads: ["catalog", "sql"],
    expires: new Date(expiry).toISOString(),
    installedTokenIdentity: "unverified",
  };
}

export function inspectReadScope(
  input,
  record,
  profile,
  read = readCommand,
  now = Date.now(),
) {
  if (!valid(record?.id) || !valid(input.account))
    throw Error("Invalid dashboard credential reference");
  const args = profile ? ["--profile", profile] : [];
  let token;
  try {
    const who = read("auth", "whoami", "--json", ...args);
    if (
      !who.authenticated ||
      who.accounts?.length !== 1 ||
      who.accounts[0].id !== input.account
    )
      throw Error("Account mismatch");
    token = read("accounts", "tokens", "get", record.id, ...args);
  } catch {
    // CLI errors can contain private arguments.
    throw Error("Dashboard credential metadata unavailable for this account");
  }
  return verifyReadScope(input, record, token, now);
}
