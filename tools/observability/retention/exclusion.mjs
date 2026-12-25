// Read-only evidence issued by the independent administrator who controls
// catalog mutations. Only valid when every administrator honors the freeze.
// This process cannot issue, extend or release the freeze.
import { createPublicKey, verify } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export const requestTimeout = 15000;

// The broad maintenance credential can write any bucket in the TPR
// account. Verify the exact file against the offline custodian signature.
async function readFreeze(options, key) {
  const {
    exclusion,
    grant,
    target,
    maintenanceToken,
    exclusionRequest = fetch,
  } = options;
  const { account, bucket, token } = exclusion;
  if (
    !/^[a-f0-9]{32}$/.test(account) ||
    bucket === target.bucket ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    !token ||
    token === maintenanceToken ||
    grant.freezeAccount !== account ||
    grant.freezeBucket !== bucket ||
    !/^[a-f0-9]{32}$/.test(target.account) ||
    !/^[a-z0-9-]{3,63}$/.test(target.bucket)
  )
    return;
  try {
    const url =
      "https://api.cloudflare.com/client/v4/accounts/" +
      account +
      "/r2/buckets/" +
      bucket +
      "/objects/" +
      key;
    const response = await exclusionRequest(url, {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(requestTimeout),
      headers: {
        authorization: "Bearer " + token,
        "if-match": '"' + grant.freezeVersion + '"',
      },
    });
    const tag = response.headers.get("etag");
    if (
      response.status !== 200 ||
      (tag !== grant.freezeVersion && tag !== '"' + grant.freezeVersion + '"')
    )
      return;
    const bytes = Buffer.from(await response.arrayBuffer());
    const signer = createPublicKey(exclusion.publicKey);
    if (
      signer.asymmetricKeyType !== "ed25519" ||
      !verify(null, bytes, signer, Buffer.from(grant.freezeSignature, "base64"))
    )
      return;
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return;
  }
}

export async function checkExclusion(options, drainVersion, until) {
  const { target, grant, exclusion, clock = Date.now } = options;
  const reject = () => {
    throw Error("Exclusive catalog administration unconfirmed");
  };
  if (
    !exclusion ||
    !/^[a-f0-9]{32}$/.test(grant.freezeVersion) ||
    !/^[a-f0-9]{32}$/.test(drainVersion)
  )
    reject();
  const key = "catalog-freeze/v1/" + target.account + "/" + target.bucket;
  const freeze = await readFreeze(options, key);
  const now = clock();
  const scope = Object.fromEntries(
    [
      "stage",
      "account",
      "bucket",
      "catalog",
      "namespaceId",
      "tableId",
      "table",
      "revision",
      "stream",
      "pipeline",
      "sink",
      "credentialId",
    ].map((k) => [k, target[k]]),
  );
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(until) ||
    !Number.isSafeInteger(freeze?.from) ||
    freeze.from > now ||
    !Number.isSafeInteger(freeze.until) ||
    freeze.until < until ||
    now + requestTimeout >= until ||
    !isDeepStrictEqual(freeze, {
      action: "exclusive-detach",
      scope,
      drainVersion,
      from: freeze.from,
      until: freeze.until,
    })
  )
    reject();
}
