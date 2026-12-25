// A visible writer vetoes retirement. Cloudflare may restrict token lists to
// the caller's own tokens. An empty result never proves exclusive control.
import { tableRange, weeklyBucket } from "../ingest/rotation.mjs";
import { readCommand } from "../rollout/inventory.mjs";

const catalogWrite = "d229766a2f7f4d299f20eaa8c9b1fde9";
const storageWrite = "bf7481a1826f439697cb59a20b22293e";
const id = (s) => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const invalid = () => {
  throw Error("Account token inventory unavailable");
};

function inventory(account, read, profile) {
  const args = profile ? ["--profile", profile] : [];
  try {
    const who = read("auth", "whoami", "--json", ...args);
    if (
      !id(account) ||
      !who.authenticated ||
      who.accounts?.length !== 1 ||
      who.accounts[0].id !== account
    )
      invalid();
    const tokens = read(
      "accounts",
      "tokens",
      "list",
      "--per-page",
      "50",
      ...args,
    );
    if (
      !Array.isArray(tokens) ||
      tokens.length >= 50 ||
      new Set(tokens.map((t) => t.id)).size !== tokens.length
    )
      invalid();
    return tokens.flatMap((t) => {
      if (!id(t.id)) invalid();
      if (["disabled", "expired", "revoked"].includes(t.status)) return [];
      const expires =
        t.expires_on == null ? Infinity : Date.parse(t.expires_on);
      if (
        t.status !== "active" ||
        !(expires > 0) ||
        !Array.isArray(t.policies) ||
        !t.policies.length
      )
        invalid();
      const policies = t.policies.flatMap((p) => {
        if (p.effect === "deny") return [];
        if (
          p.effect !== "allow" ||
          !Array.isArray(p.permission_groups) ||
          !p.permission_groups.length ||
          !p.resources ||
          !Object.keys(p.resources).length
        )
          invalid();
        const groups = p.permission_groups.map((g) => {
          if (!id(g.id) || typeof g.name !== "string" || !g.name) invalid();
          return g;
        });
        return [{ groups, resources: Object.keys(p.resources) }];
      });
      return [{ id: t.id, expires, policies }];
    });
  } catch {
    invalid();
  }
}

function mayWrite(token, account, bucket) {
  const prefix = "com.cloudflare.edge.r2.bucket." + account + "_default_";
  return token.policies.some(({ groups, resources }) => {
    if (
      !groups.some(
        (g) =>
          [catalogWrite, storageWrite].includes(g.id) ||
          (/R2|Basin|Catalog/i.test(g.name) && !g.name.endsWith(" Read")),
      )
    )
      return false;
    // Only exclude an exact, unrelated bucket. Treat wildcards and
    // unfamiliar resource formats as potentially account-wide.
    return resources.some(
      (r) =>
        !r.startsWith(prefix) ||
        !/^[a-z0-9-]{3,63}$/.test(r.slice(prefix.length)) ||
        r === prefix + bucket,
    );
  });
}

export function reviewTokenExposure(
  account,
  tables,
  read = readCommand,
  profile,
) {
  const tokens = inventory(account, read, profile);
  return tables.map((table) => {
    const { deadline } = tableRange(table);
    const writers = tokens.filter((t) =>
      mayWrite(t, account, weeklyBucket("production", table)),
    );
    return {
      table,
      visibleWriters: writers.length,
      throughDeadline: writers.filter((t) => t.expires >= deadline).length,
      // The deadline alone misses credentials expiring during cleanup.
      // A null expiry means at least one visible writer never expires.
      lastWriterExpiry:
        writers.length === 0
          ? undefined
          : writers.some((t) => t.expires === Infinity)
            ? null
            : new Date(
                Math.max(...writers.map((t) => t.expires)),
              ).toISOString(),
    };
  });
}

export function checkCompetingTokens(target, read = readCommand, profile) {
  const { account, bucket, credentialId } = target;
  const tokens = inventory(account, read, profile);
  if (
    !tokens.some((t) => t.id === credentialId && mayWrite(t, account, bucket))
  )
    invalid();
  if (tokens.some((t) => t.id !== credentialId && mayWrite(t, account, bucket)))
    throw Error("Competing account token can write to retirement destination");
}
