import { documents, processing } from "./versions.mjs";
import { activeIndex } from "./kannada.mjs";
// This module cannot synthesize. It reads only completed masters and
// publisher-supplied alignment blocks. Failed deliveries can safely replay.
import { recipe, segment, joinedTiming, joinedSegment } from "./provider.mjs";
const encode = (s) => new TextEncoder().encode(s);
const hex = (b) =>
  Array.from(new Uint8Array(b), (v) => v.toString(16).padStart(2, "0")).join(
    "",
  );
const hash = async (b) => hex(await crypto.subtle.digest("SHA-256", b));
function check(ok) {
  if (!ok) throw Error("Invalid recording release");
}
export async function read(bucket, root, key) {
  check(/^[0-9a-f]{64}$/.test(key));
  const obj = await bucket.get(root + key);
  check(obj);
  const data = await obj.arrayBuffer();
  check((await hash(data)) === key);
  return JSON.parse(new TextDecoder().decode(data));
}
export async function planMetadata(bucket, release, id) {
  const root = "private/timings/";
  const shards = await read(bucket, root, release);
  const { archive, plans } = await read(bucket, root, shards[id.slice(0, 2)]);
  return { archive, plan: plans[id] };
}
export async function loadMap(
  bucket,
  release,
  id,
  start,
  end,
  { includeVariants = true } = {},
) {
  const root = "private/timings/";
  const { archive, plan } = await planMetadata(bucket, release, id);
  check(plan && start >= 0 && start < end);
  async function loadRows(blocks) {
    const rows = [];
    for (let i = Math.floor(start / 64); i < Math.ceil(end / 64); i++) {
      const [offset, length, key] = blocks[i];
      const part = await bucket.get(root + archive, {
        range: { offset, length },
      });
      const bytes = await part.arrayBuffer();
      check((await hash(bytes)) === key);
      const block = await new Response(
        new Response(bytes).body.pipeThrough(new DecompressionStream("gzip")),
      ).json();
      rows.push(...block.slice(Math.max(0, start - i * 64), end - i * 64));
    }
    check(rows.length === end - start);
    return rows;
  }
  const variants = {};
  for (const [address, other] of Object.entries(
    includeVariants ? (plan.variants ?? {}) : {},
  )) {
    variants[address] = await loadRows(other.blocks);
  }
  return {
    sections: plan.sections ?? [],
    document: plan.document,
    address: plan.address,
    rows: await loadRows(plan.blocks),
    variants,
  };
}
export function timing(rows, times, seconds) {
  check(rows.length && rows[0][3] === 0 && seconds > 0 && times.length);
  check(
    times.every(
      (t, i) =>
        Number.isFinite(t) &&
        t >= -0.1 &&
        t <= seconds + 0.1 &&
        (!i || times[i - 1] <= t),
    ),
  );
  const within = (t) => Math.max(0, Math.min(t, seconds));
  const passages = rows.map(([, place, lang, base, words], j) => {
    const stop = rows[j + 1]?.[3];
    const finish = stop === undefined ? seconds : within(times[stop]);
    check(
      Number.isFinite(finish) &&
        within(times[base]) <= finish &&
        words.length &&
        place &&
        ["en", "pi"].includes(lang),
    );
    const spans = words.map(([offset, left, right], k) => {
      const at = base + offset;
      const next = base + (words[k + 1]?.[0] ?? times.length);
      const begin = within(times[at]);
      const until = Math.min(
        finish,
        times[Math.min(next, at + right - left)] ?? finish,
      );
      check(
        left >= 0 &&
          right > left &&
          0 <= begin &&
          begin <= until &&
          until <= seconds,
      );
      return [left, right, begin, until];
    });
    return {
      place,
      lang,
      start: within(times[base]),
      end: finish,
      words: spans,
    };
  });
  return { version: 2, seconds, passages };
}
export async function put(bucket, value) {
  const data =
    value instanceof Uint8Array ? value : encode(JSON.stringify(value));
  const key = await hash(data);
  await bucket.put("v2/" + key, data);
  return key;
}
export async function merge(
  bucket,
  id,
  document,
  count,
  additions,
  expectedEtag,
) {
  // Five consumers can finish together. Rebase automatic additions only.
  // A caller with a pinned source must revalidate it before a retry.
  let staged;
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await bucket.get("v2/current");
    check(current && (!expectedEtag || current.etag === expectedEtag));
    const index = activeIndex(await current.json());
    const version = bucket.version ?? "v2";
    const selected = documents(index, version);
    const previous = selected[id];
    if (!staged || staged.previous !== previous) {
      const next = await appendEntries(
        bucket,
        previous,
        id,
        document,
        count,
        additions,
      );
      if (next === previous) return previous;
      staged = { previous, next };
    }
    selected[id] = staged.next;
    if (version === "v1") index.romanDocuments = selected;
    else if (version !== "v2") (index.generations ??= {})[version] = selected;
    const written = await bucket.put("v2/current", JSON.stringify(index), {
      onlyIf: { etagMatches: current.etag },
    });
    if (written) return staged.next;
    if (expectedEtag) break;
  }
  throw Error("Concurrent publication");
}

async function appendEntries(bucket, previous, id, document, count, additions) {
  const performance = await hash(
    encode(JSON.stringify(bucket.recipe ?? recipe)),
  );
  const manifest = previous
    ? await read(bucket, "v2/", previous)
    : {
        version: 2,
        document,
        edition: id,
        performance,
        processing,
        entries: Array.from({ length: count }, () => []),
      };
  check(
    manifest.version === 2 &&
      manifest.edition === id &&
      manifest.entries.length === count &&
      manifest.performance === performance,
  );
  let changed = false;
  for (const [i, entry] of additions) {
    const row = manifest.entries[i];
    if (!row.some((x) => x.asset === entry.asset)) {
      row.push(entry);
      changed = true;
    }
  }
  if (!changed) return previous;
  return put(bucket, manifest);
}

export async function publishBatch(
  bucket,
  release,
  id,
  groups,
  batch,
  key,
  onPublished,
) {
  const take = await (await bucket.get(key))?.json();
  const { start, end } = batch;
  const map = await loadMap(bucket, release, id, start, end);
  check(
    take &&
      take.starts.length === batch.text.length &&
      take.prefix.startsWith(key + "/"),
  );
  const digest = new crypto.DigestStream("SHA-256");
  const writer = digest.getWriter();
  const additions = [];
  let pos = 0,
    bytes = 0,
    signal = false;
  for (let i = start; i < end; i++) {
    const response = await segment(bucket, take, pos, groups[i].length);
    const wire = new Uint8Array(await response.arrayBuffer());
    const cut = 4 + new DataView(wire.buffer).getUint32(0);
    const times = JSON.parse(new TextDecoder().decode(wire.subarray(4, cut)));
    const pcm = wire.subarray(cut);
    check(
      times.length === groups[i].length && pcm.length && pcm.length % 2 === 0,
    );
    signal ||= pcm.some((b) => b !== 0);
    await writer.write(pcm);
    bytes += pcm.length;
    const seconds = pcm.length / 48000;
    const aligned = alignedGroup(map, i - start, times, seconds);
    const asset = await put(bucket, wire);
    const pointer = await put(bucket, aligned);
    additions.push([
      i,
      { input: key.slice(6), audio: null, asset, timing: pointer, seconds },
    ]);
    pos += groups[i].length + 2;
  }
  await writer.close();
  check(signal && bytes === take.size);
  const audio = hex(await digest.digest);
  for (const [, entry] of additions) entry.audio = audio;
  const revision = await merge(
    bucket,
    id,
    map.document,
    groups.length,
    additions,
  );
  await onPublished?.(map, additions);
  return revision;
}

function alignedGroup(map, index, times, seconds) {
  const aligned = timing(map.rows[index], times, seconds);
  if (Object.keys(map.variants).length) {
    aligned.address = map.address;
    aligned.alternatives = {};
    for (const [address, rows] of Object.entries(map.variants)) {
      aligned.alternatives[address] = timing(
        rows[index],
        times,
        seconds,
      ).passages;
    }
  }
  return aligned;
}

// Large passages can exceed a Worker's heap when flattened. Hash the exact
// legacy wire stream and PCM incrementally, then stream from immutable blocks
// again with checksum verification on the destination.
export async function publishSplit(
  bucket,
  release,
  id,
  groups,
  index,
  parts,
  onPublished,
) {
  const length = groups[index].length;
  const { times, bytes } = joinedTiming(parts, length);
  const seconds = bytes / 48000;
  const map = await loadMap(bucket, release, id, index, index + 1);
  const aligned = alignedGroup(map, 0, times, seconds);
  const wireDigest = new crypto.DigestStream("SHA-256"),
    audioDigest = new crypto.DigestStream("SHA-256");
  const wire = wireDigest.getWriter(),
    pcm = audioDigest.getWriter();
  const stream = () => joinedSegment(bucket, parts, length).body;
  let total = 0,
    remaining = 4 + encode(JSON.stringify(times)).length,
    signal = false;
  for await (const chunk of stream()) {
    total += chunk.length;
    await wire.write(chunk);
    const skip = Math.min(remaining, chunk.length);
    remaining -= skip;
    const samples = chunk.subarray(skip);
    if (samples.length) {
      signal ||= samples.some((b) => b !== 0);
      await pcm.write(samples);
    }
  }
  await Promise.all([wire.close(), pcm.close()]);
  check(
    signal &&
      remaining === 0 &&
      total === bytes + 4 + encode(JSON.stringify(times)).length,
  );
  const asset = hex(await wireDigest.digest),
    audio = hex(await audioDigest.digest);
  const inputs = parts.map((p) => [p.start, p.job.slice(6)]);
  const input = await hash(encode(JSON.stringify(inputs)));
  const output = new FixedLengthStream(total);
  await Promise.all([
    stream().pipeTo(output.writable),
    bucket.put("v2/" + asset, output.readable, { sha256: asset }),
  ]);
  const pointer = await put(bucket, aligned);
  const additions = [
    [index, { input, inputs, audio, asset, timing: pointer, seconds }],
  ];
  const revision = await merge(
    bucket,
    id,
    map.document,
    groups.length,
    additions,
  );
  await onPublished?.(map, additions);
  return revision;
}

// Only reuse immutable audio. Recompute all address and word locations for
// this edition, guarding against a concurrent withdrawal at the source.
export async function attachMatches(
  bucket,
  id,
  groups,
  map,
  start,
  found,
  etag,
) {
  const additions = [];
  for (const [i, take] of found) {
    const obj = await bucket.get("v2/" + take.asset);
    check(obj);
    const wire = new Uint8Array(await obj.arrayBuffer());
    check((await hash(wire)) === take.asset);
    const end = 4 + new DataView(wire.buffer).getUint32(0);
    const times = JSON.parse(new TextDecoder().decode(wire.subarray(4, end)));
    check(
      times.length === groups[i].length &&
        end < wire.length &&
        (wire.length - end) % 2 === 0 &&
        Math.abs(take.seconds - (wire.length - end) / 48000) < 0.001,
    );
    const aligned = alignedGroup(map, i - start, times, take.seconds);
    additions.push([i, { ...take, timing: await put(bucket, aligned) }]);
  }
  if (additions.length)
    await merge(bucket, id, map.document, groups.length, additions, etag);
}
