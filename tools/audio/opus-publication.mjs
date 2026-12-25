import { documents, opusKey, processing, delivery } from "./versions.mjs";
// A derivative can only be built from a currently selected, public master.
// Queue and storage retries here never re-enter synthesis or change v2/current.
import { put, read, loadMap } from "./publication.mjs";
import { createEncoder } from "./opus-encoder.mjs";
import { sentencePackets } from "./opus-packets.mjs";

import { operation } from "../observability/ingest/manual.mjs";

// Keep the PCM publication live if scheduling the derivative fails.
// A successful enqueue has no outcome until the consumer actually encodes it.
export async function enqueueOpus(env, ctx, ticket) {
  const finish = operation(env, ctx, "audio", "audio.encode", null, ticket.job);
  try {
    await env.JOBS.send(ticket);
  } catch {
    finish("failure", { codec: "opus", artifact_state: "skipped", error_code: "unavailable" });
    console.warn({ event: "opus_enqueue_failed" });
  }
}

let encoder;
export function encoderFor(env) {
  return (encoder ??= createEncoder(env.OPUS_MODULE));
}
async function digest(bytes) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function publishOpus(env, { doc, release, start, end }) {
  if (
    !/^[a-f0-9]{64}$/.test(doc) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start
  )
    throw Error("Invalid Opus job");
  const bucket = env.AUDIO;
  const pointer = opusKey(env.version ?? "v2", doc);
  const current = async () => {
    const root = await (await bucket.get("v2/current")).json();
    return (env.version ? documents(root, env.version) : root.documents)[doc];
  };
  const master = await current();
  if (!master) return;
  const source = await read(bucket, "v2/", master);
  if (
    source.version !== 2 ||
    source.edition !== doc ||
    end > source.entries.length
  )
    throw Error("Invalid Opus source");
  const map = await loadMap(bucket, release, doc, start, end, {
    includeVariants: false,
  });
  const additions = new Map();
  for (let i = start; i < end; i++) {
    const item = source.entries[i][0];
    if (!item) continue;
    const obj = await bucket.get("v2/" + item.asset);
    if (!obj) throw Error("Missing Opus source");
    if (obj.size > 6 * 1024 * 1024) {
      await obj.body.cancel();
      continue;
    }
    const wire = new Uint8Array(await obj.arrayBuffer());
    if ((await digest(wire)) !== item.asset) throw Error("Corrupt Opus source");
    const at = 4 + new DataView(wire.buffer).getUint32(0);
    const times = JSON.parse(new TextDecoder().decode(wire.subarray(4, at)));
    const lines = map.rows[i - start];
    if (!lines.length || lines.some((l) => l[0] !== i))
      throw Error("Invalid Opus alignment");
    const packets = sentencePackets(
      encoderFor(env),
      wire.subarray(at),
      times,
      lines,
    );
    const opus = [];
    for (const { samples, bytes } of packets)
      opus.push([await put(bucket, bytes), samples]);
    additions.set(i, { ...item, opus });
  }
  if (!additions.size) return;
  // Rebase concurrent publications only where the exact source and alignment
  // are still preferred. Never resurrect replaced audio from an older edition.
  for (let attempt = 0; attempt < 5; attempt++) {
    const prior = await bucket.get(pointer);
    const previous = prior && (await prior.json());
    // Older builds used the unsuffixed Opus pointer for Roman recordings.
    if (env.version === "v2" && previous && previous.master !== master) {
      const root = await (await bucket.get("v2/current")).json();
      if (documents(root, "v1")[doc] === previous.master)
        await bucket.put(opusKey("v1", doc), JSON.stringify(previous), {
          onlyIf: { etagDoesNotMatch: "*" },
        });
    }
    const selected = await current();
    if (!selected) return;
    const manifest = await read(bucket, "v2/", selected);
    if (manifest.edition !== doc || manifest.version !== 2)
      throw Error("Invalid Opus edition");
    const existing = previous && (await read(bucket, "v2/", previous.variant));
    if (existing && existing.edition !== doc)
      throw Error("Invalid prior edition");
    let changed = false;
    for (const [i, row] of manifest.entries.entries()) {
      if (!row.length) continue;
      for (const item of [additions.get(i), existing?.entries[i]?.[0]]) {
        if (
          item?.opus &&
          item.asset === row[0].asset &&
          item.timing === row[0].timing
        ) {
          row[0].opus = item.opus;
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    const variant = await put(bucket, manifest);
    if (previous?.variant === variant && previous.master === selected) return;
    const result = await bucket.put(
      pointer,
      JSON.stringify({ master: selected, variant, processing, delivery }),
      {
        onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
      },
    );
    if (result && (await current()) === selected) return true;
  }
  throw Error("Concurrent Opus publication");
}
