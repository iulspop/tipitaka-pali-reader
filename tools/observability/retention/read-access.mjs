// Local operator only. Never give catalog mutation credentials to the SQL client.
import { receiptSlice, tableRange, weeklyBucket } from "../ingest/rotation.mjs";
import { readIdentity } from "../queries/read-identity.mjs";
import { inspectReadScope } from "../rollout/read-scope.mjs";

export async function checkMaintenanceRead({
  env,
  target,
  grant,
  read,
  policyProfile,
  clock = Date.now,
  maintenanceToken,
}) {
  const { account, table, credentialId } = target;
  const { start } = tableRange(table);
  const slice = receiptSlice(env, start);
  const expiry = Number(env.SQL_TOKEN_EXPIRES);
  if (
    target.stage !== "production" ||
    env.STAGE !== target.stage ||
    env.ACCOUNT !== account ||
    target.bucket !== weeklyBucket(target.stage, table) ||
    slice.name !== table ||
    env.SQL_TOKEN_ID === credentialId ||
    !env.SQL_TOKEN ||
    env.SQL_TOKEN === maintenanceToken ||
    !Number.isSafeInteger(grant?.expires) ||
    !Number.isSafeInteger(expiry) ||
    expiry < grant.expires ||
    expiry <= clock()
  )
    throw Error("Invalid maintenance read credential or lifetime");
  const expires = new Date(expiry).toISOString();
  try {
    inspectReadScope(
      {
        account,
        start,
        through: new Date(slice.end).toISOString(),
        sundayFrom: env.SUNDAY_FROM,
        expiresOn: expires,
      },
      { id: env.SQL_TOKEN_ID, expires },
      policyProfile,
      read,
      clock(),
    );
  } catch {
    throw Error("Cannot confirm read-only access to the retiring bucket");
  }
  const result = await readIdentity(env, clock);
  if (result.status !== "matched" || result.checked >= grant.expires)
    throw Error("Maintenance read identity unconfirmed");
}
