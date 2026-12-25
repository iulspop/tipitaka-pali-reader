import { documents, layers, versions } from "./versions.mjs";
import { catalog, hash } from "./catalog.mjs";
import { recipe, segment } from "./provider.mjs";
import { loadMap, timing } from "./publication.mjs";

// Preserve UTF-16 coordinates even when a pronunciation spelling has a
// different length. Word boundaries remain anchored in the displayed edition.
export async function candidateInput(
  source,
  { from = "", to = "", revision, edition, group },
  generation = recipe,
) {
  if (
    !source ||
    typeof from !== "string" ||
    typeof to !== "string" ||
    !Number.isSafeInteger(group) ||
    group < 0 ||
    ![edition, revision].every(
      (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x),
    )
  )
    throw Error("Invalid selection");
  let text = source;
  const positions = Array.from({ length: source.length }, (_, i) => i);
  if (from || to) {
    if (
      !/^[\p{L}\p{M}]{1,64}$/u.test(from) ||
      !/^\p{L}[\p{L}\p{M}-]{0,63}$/u.test(to) ||
      from === to
    )
      throw Error("Invalid pronunciation");
    let cursor = 0;
    text = "";
    positions.length = 0;
    function append(original, replacement) {
      for (let j = 0; j < original.length; j++)
        positions.push(
          text.length + Math.floor((j * replacement.length) / original.length),
        );
      text += replacement;
    }
    for (const match of source.matchAll(/[\p{L}\p{M}]+/gu)) {
      if (match[0] !== from) continue;
      const gap = source.slice(cursor, match.index);
      append(gap, gap);
      append(from, to);
      cursor = match.index + from.length;
    }
    if (!cursor) throw Error("Word not found");
    const tail = source.slice(cursor);
    append(tail, tail);
  }
  if (text.length > 4500) throw Error("Selection too long");
  const token = await hash(
    JSON.stringify([generation, edition, group, revision, from, to, text]),
  );
  return {
    text,
    job: "takes/" + token,
    seed: parseInt(token.slice(0, 8), 16),
    positions,
  };
}

export async function reviewDemand(
  env,
  { edition, group, revision, from, to },
) {
  if (
    !Number.isSafeInteger(group) ||
    group < 0 ||
    typeof edition !== "string" ||
    !/^[a-f0-9]{64}$/.test(edition)
  )
    throw Error("Invalid edition");
  const current = await (await env.AUDIO.get("v2/current")).json();
  const version = layers(current, edition).find(
    (v) => documents(current, v)[edition] === revision,
  );
  if (!version || !revision) throw Error("Stale request");
  const manifest = await (await env.AUDIO.get("v2/" + revision)).json();
  if (
    !manifest.entries[group]?.length ||
    !(await env.AUDIO.get("private/timings/current"))
  )
    throw Error("Missing recording");
  const doc = await catalog(env, edition);
  const edit = { edition, group, revision, from, to };
  const { text, job } = await candidateInput(
    doc.groups[group],
    edit,
    versions[version],
  );
  return {
    job,
    doc: edition,
    idx: JSON.stringify([group, 0, 0, edit, null, null, version]),
    chars: text.length,
    owner: "admin",
    priority: 2,
  };
}

export async function stageCandidate(env, { doc, index, edit, release, job }) {
  const bucket = env.AUDIO;
  const source = (await catalog(env, doc)).groups[index];
  const input = await candidateInput(source, edit, env.recipe);
  if (input.job !== job || edit.group !== index || edit.edition !== doc)
    throw Error("Invalid revision");
  const take = await (await bucket.get(job)).json();
  if (
    take.starts.length !== input.text.length ||
    !take.prefix.startsWith(job + "/")
  )
    throw Error("Invalid take");
  const mapped = {
    ...take,
    starts: input.positions.map((i) => take.starts[i]),
  };
  const data = new Uint8Array(
    await (await segment(bucket, mapped, 0, source.length)).arrayBuffer(),
  );
  const pcm = data.subarray(4 + new DataView(data.buffer).getUint32(0));
  if (pcm.length !== take.size || !pcm.some((v) => v))
    throw Error("Invalid PCM");
  const seconds = pcm.length / 48000;
  const map = await loadMap(bucket, release, doc, index, index + 1);
  const alignment = timing(map.rows[0], mapped.starts, seconds);
  if (Object.keys(map.variants).length) {
    alignment.address = map.address;
    alignment.alternatives = {};
    for (const [address, rows] of Object.entries(map.variants))
      alignment.alternatives[address] = timing(
        rows[0],
        mapped.starts,
        seconds,
      ).passages;
  }
  async function digest(bytes) {
    const d = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(d), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
  }
  async function put(bytes) {
    const id = await digest(bytes);
    await bucket.put("private/candidates/" + id, bytes);
    return id;
  }
  const entry = {
    input: job.slice(6),
    audio: await digest(pcm),
    asset: await put(data),
    timing: await put(new TextEncoder().encode(JSON.stringify(alignment))),
    seconds,
  };
  await bucket.put(
    "private/proposals/" + doc + "/" + index + "/" + entry.asset,
    JSON.stringify({ entry, edit, version: env.version }),
  );
}
