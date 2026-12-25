// Keep only fixed-width digests in the handoff ledger. The object version
// changes even if a writer replaces a key with the same bytes and ETag.
const encoder = new TextEncoder();
const width = 64;
export async function objectDigest({ key, version, etag, size }) {
  if (
    ![key, version, etag].every((s) => typeof s === "string" && s.length > 0) ||
    !Number.isSafeInteger(size) ||
    size < 0
  )
    throw Error("Unversioned retirement object");
  const bytes = encoder.encode(JSON.stringify([key, version, etag, size]));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}

export function validManifest({ manifest, objects }) {
  return (
    Number.isSafeInteger(objects) &&
    objects > 0 &&
    typeof manifest === "string" &&
    manifest.length === objects * width &&
    /^[a-f0-9]+$/.test(manifest)
  );
}

// An interrupted delete may have removed any subset of its own claim.
// Only skip those entries. All following versions must still match in order.
export async function verifyPage(intent, proof, page) {
  if (!validManifest(intent)) throw Error("Missing retirement manifest");
  const offset = proof.processed ?? proof.removed;
  const pending = proof.pending?.count ?? 0;
  const limit = offset + pending;
  if (
    !Number.isSafeInteger(offset) ||
    offset < proof.removed ||
    !Number.isSafeInteger(pending) ||
    pending < 0 ||
    // Repeated lost replies can span more than one listed page.
    !Number.isSafeInteger(limit) ||
    limit > intent.objects
  )
    throw Error("Invalid manifest cursor");
  const objects = page.objects.filter((o) => o.key !== "retirement.json");
  const hashes = await Promise.all(objects.map(objectDigest));
  let i = offset;
  for (const digest of hashes) {
    while (
      i < limit &&
      intent.manifest.slice(width * i, width * (i + 1)) !== digest
    )
      i++;
    if (intent.manifest.slice(width * i, width * (i + 1)) !== digest)
      throw Error("Retirement object changed");
    i++;
  }
  if (
    (page.truncated && i < limit) ||
    (!page.truncated && Math.max(i, limit) !== intent.objects)
  )
    throw Error("Incomplete retirement inventory");
  return {
    processed: page.truncated ? i : Math.max(i, limit),
    hashes: hashes.join(""),
  };
}
