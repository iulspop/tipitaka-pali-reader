// Keep George's entire bilingual performance in one provider call. The v4
// response can be tens of MB of JSON. Peel off its base64 string as it
// arrives, retaining only the small alignment object and one PCM block.
const blockSize = 1536 * 1024;
const encoded = (blockSize / 3) * 4;
export const recipe = {
  model_id: "eleven_v4",
  seed: 42,
  settings: { stability: 0 },
  voice_id: "JBFqnCBsd6RMkjVDRZzb",
  format: "pcm_24000",
  revision: 2,
  paliScript: "kannada",
};

export class NarrationError extends Error {}

export async function generate(
  env,
  key,
  text,
  report = {},
  alternateSeed,
  streamTrial = false,
  onFrame,
  positions,
  generation = recipe,
) {
  const began = Date.now();
  if (
    streamTrial &&
    (text.length !== 257 || key !== "private/trials/george-1/crossing-stream")
  )
    throw Error("Unsupported stream trial");
  const { model_id, seed, settings, voice_id, format } = generation;
  const result = await fetch(
    "https://api.elevenlabs.io/v1/text-to-dialogue/" +
      (streamTrial || onFrame ? "stream/" : "") +
      "with-timestamps?output_format=" +
      format,
    {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(600000),
      headers: {
        "xi-api-key": env.ELEVENLABS_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model_id,
        seed: alternateSeed ?? seed,
        settings,
        inputs: [{ voice_id, text }],
      }),
    },
  );
  function integer(name) {
    const value = result.headers.get(name);
    return value !== null && /^\d{1,9}$/.test(value) ? Number(value) : null;
  }
  report.maximum = integer("maximum-concurrent-requests");
  report.actual = integer("character-cost");
  report.requestId = result.headers.get("request-id")?.slice(0, 128) ?? null;
  const retry = result.headers.get("retry-after");
  const until = retry?.endsWith(" GMT") ? Date.parse(retry) : NaN;
  report.retryAfter =
    integer("retry-after") ??
    (Number.isFinite(until)
      ? Math.max(0, Math.ceil((until - Date.now()) / 1000))
      : 0);
  if (!result.ok) {
    const details = (await result.json().catch(() => null))?.detail;
    // Never persist provider messages, which may include account data.
    const known = [
      "missing_permissions",
      "invalid_api_key",
      "quota_exceeded",
      "too_many_concurrent_requests",
      "voice_not_found",
      "model_not_found",
    ];
    const status = known.includes(details?.status) ? details.status : "unknown";
    const permission =
      status === "missing_permissions"
        ? ["text_to_speech", "text_to_dialogue"].find((scope) =>
            details?.message?.includes(scope),
          )
        : undefined;
    throw new NarrationError(
      ["provider", result.status, status, permission].filter(Boolean).join("_"),
    );
  }
  if (streamTrial) {
    const arrivals = [];
    let data = "";
    async function* capture() {
      const decoder = new TextDecoder();
      for await (const chunk of result.body) {
        data += decoder.decode(chunk, { stream: true });
        if (data.length > 8000000 || arrivals.length > 20000)
          throw Error("Oversize trial");
        arrivals.push([Date.now() - began, data.length]);
        yield chunk;
      }
      data += decoder.decode();
      await env.AUDIO.put(key + "/stream", JSON.stringify({ arrivals, data }));
    }
    return storeStream(env.AUDIO, key, text, capture(), onFrame);
  }
  if (onFrame)
    return storeStream(env.AUDIO, key, text, result.body, onFrame, positions);
  return storeTake(env.AUDIO, key, text, result.body, positions);
}

// Network chunks can split UTF-8 characters or contain multiple records.
async function* records(body) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  for await (const chunk of body) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split(
      "\n",
    );
    pending = lines.pop();
    if (pending.length > 3000000) throw Error("Oversize frame");
    for (const line of lines) {
      if (line.length > 3000000) throw Error("Oversize frame");
      if (line.trim()) yield JSON.parse(line);
    }
  }
  pending += decoder.decode();
  if (pending.trim()) yield JSON.parse(pending);
}

// Alignment may lead PCM by several frames. Only expose timestamps once
// their samples exist. The complete master still requires final validation.
export async function storeStream(bucket, key, text, body, onFrame, positions) {
  const prefix = key + "/" + crypto.randomUUID();
  const characters = [],
    times = [],
    starts = [];
  let block = new Uint8Array(blockSize);
  let size = 0,
    signal = false,
    sent = 0;
  for await (const frame of records(body)) {
    const encodedAudio = frame.audio_base64;
    if (
      frame.error ||
      typeof encodedAudio !== "string" ||
      encodedAudio.length % 4 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(encodedAudio)
    )
      throw Error("Invalid audio frame");
    const pcm = Uint8Array.fromBase64(encodedAudio, {
      lastChunkHandling: "strict",
    });
    if (pcm.length % 2 || size + pcm.length > 64 * 1024 * 1024)
      throw Error("Invalid PCM size");
    if (frame.alignment != null) {
      const { characters: chars, character_start_times_seconds: seconds } =
        frame.alignment;
      if (
        !Array.isArray(chars) ||
        !Array.isArray(seconds) ||
        chars.length !== seconds.length
      )
        throw new NarrationError("incomplete_alignment");
      for (const [i, char] of chars.entries()) {
        const t = seconds[i];
        if (
          typeof char !== "string" ||
          !char ||
          !text.startsWith(char, starts.length) ||
          !Number.isFinite(t) ||
          t < (times.at(-1) ?? 0)
        )
          throw new NarrationError("incomplete_alignment");
        characters.push(char);
        times.push(t);
        for (let j = 0; j < char.length; j++) starts.push(t);
      }
    }
    signal ||= pcm.some((byte) => byte !== 0);
    const offset = size;
    for (let i = 0; i < pcm.length;) {
      const n = Math.min(pcm.length - i, blockSize - (size % blockSize));
      block.set(pcm.subarray(i, i + n), size % blockSize);
      size += n;
      i += n;
      if (size % blockSize === 0) {
        await bucket.put(prefix + "/" + (size / blockSize - 1), block);
        block = new Uint8Array(blockSize);
      }
    }
    const first = sent;
    while (sent < starts.length && starts[sent] * 48000 < size) sent++;
    if (onFrame && (pcm.length || first !== sent))
      await onFrame({ offset, pcm, first, starts: starts.slice(first, sent) });
  }
  if (size % blockSize)
    await bucket.put(
      prefix + "/" + Math.floor(size / blockSize),
      block.slice(0, size % blockSize),
    );
  return finishTake(
    bucket,
    key,
    text,
    prefix,
    size,
    signal,
    characters,
    times,
    positions,
  );
}

export async function storeTake(bucket, key, text, body, positions) {
  const prefix = key + "/" + crypto.randomUUID();
  let metadata = "",
    audio = "",
    state = "before",
    signal = false,
    size = 0;
  async function flush(length) {
    const decoded = Uint8Array.fromBase64(audio.slice(0, length));
    audio = audio.slice(length);
    if (size + decoded.length > 64 * 1024 * 1024)
      throw Error("Audio too large");
    signal ||= decoded.some((byte) => byte !== 0);
    await bucket.put(prefix + "/" + size / blockSize, decoded);
    size += decoded.length;
  }
  const decoder = new TextDecoder();
  for await (const bytes of body) {
    let part = decoder.decode(bytes, { stream: true });
    if (state === "before") {
      metadata += part;
      const match = /"audio_base64"\s*:\s*"/.exec(metadata);
      if (match) {
        const at = match.index + match[0].length;
        part = metadata.slice(at);
        metadata = metadata.slice(0, at);
        state = "audio";
      }
    } else if (state === "after") metadata += part;
    if (state === "audio") {
      const end = part.indexOf('"');
      audio += end < 0 ? part : part.slice(0, end);
      while (audio.length >= encoded) await flush(encoded);
      if (end >= 0) {
        if (audio.length) await flush(audio.length);
        metadata += part.slice(end);
        state = "after";
      }
    }
    if (metadata.length > 3000000) throw Error("Alignment too large");
  }
  const { characters, character_start_times_seconds: times } =
    JSON.parse(metadata).alignment;
  if (state !== "after") throw new NarrationError("incomplete_alignment");
  return finishTake(
    bucket,
    key,
    text,
    prefix,
    size,
    signal,
    characters,
    times,
    positions,
  );
}

async function finishTake(
  bucket,
  key,
  text,
  prefix,
  size,
  signal,
  characters,
  times,
  positions,
) {
  if (
    !signal ||
    !size ||
    size % 2 ||
    characters.join("") !== text ||
    characters.length !== times.length ||
    times.some(
      (t, i) =>
        !Number.isFinite(t) ||
        t < 0 ||
        t < times[i - 1] ||
        t * 48000 > size + 4800,
    )
  ) {
    throw new NarrationError("incomplete_alignment");
  }
  // Use UTF-16 offsets, matching Flutter and JS even for supplementary characters.
  const starts = characters.flatMap((c, i) => Array(c.length).fill(times[i]));
  const take = {
    prefix,
    size,
    starts: positions ? positions.map((i) => starts[i]) : starts,
  };
  await bucket.put(key, JSON.stringify(take));
  return take;
}

// Return just this passage group, cut between the two newline timestamps.
// The first four bytes give the length of the timing JSON, followed by PCM.
function boundaries(size, starts, start, length) {
  const cut = (i) => Math.round((starts[i] + starts[i - 2]) * 12000) * 2;
  const left = start ? cut(start) : 0;
  const right =
    start + length === starts.length ? size : cut(start + length + 2);
  if (!(left >= 0 && right > left && right <= size))
    throw Error("Invalid boundaries");
  const times = starts
    .slice(start, start + length)
    .map((t) => t - left / 48000);
  const header = new TextEncoder().encode(JSON.stringify(times));
  const count = new DataView(new ArrayBuffer(4));
  count.setUint32(0, header.length);
  return { left, right, header, count };
}

// The next group's first timestamp fixes the preceding cut. Keep a bounded
// rolling window, leaving the final group to the normal master path.
export function earlyGroups(groups, send, sendPrefix) {
  // A prefix includes the quiet-point search window past the last
  // playable line. The reader computes its own exact cut as usual.
  const lines = [...groups[0].matchAll(/\n\n/g)].map((m) => m.index + 2);
  let nextLine = 0,
    threshold = 2;

  const starts = [];
  let index = 0,
    start = 0,
    base = 0,
    chunks = [],
    disabled = false;
  return async ({ offset, pcm, starts: delta }) => {
    if (disabled) return;
    const size = offset + pcm.length;
    // A single group can emit prefixes, never a provisional final cut.
    const canPrefix =
      sendPrefix &&
      !index &&
      nextLine < lines.length &&
      starts.length + delta.length < groups[0].length &&
      size <= 1200000;
    if (
      (index + 1 >= groups.length && !canPrefix) ||
      size - base > 4 * 1024 * 1024
    ) {
      disabled = true;
      chunks = [];
      return;
    }
    starts.push(...delta);
    chunks.push(pcm);
    if (canPrefix && size >= threshold * 48000) {
      let ready = false;
      while (nextLine < lines.length) {
        const at = lines[nextLine];
        if (at >= starts.length || starts[at] + 0.32 > size / 48000) break;
        ready ||= starts[at] >= threshold;
        nextLine++;
      }
      if (ready && chunks.some((chunk) => chunk.some((b) => b !== 0))) {
        const header = new TextEncoder().encode(JSON.stringify(starts));
        const data = new Uint8Array(4 + header.length + size);
        new DataView(data.buffer).setUint32(0, header.length);
        data.set(header, 4);
        let pos = 4 + header.length;
        for (const chunk of chunks) {
          data.set(chunk, pos);
          pos += chunk.length;
        }
        await sendPrefix("0-" + groups[0].length, data);
        threshold = Math.max(threshold * 2, size / 48000);
      }
    }
    while (index + 1 < groups.length) {
      const length = groups[index].length;
      if (starts.length <= start + length + 2) return;
      const { left, right, header, count } = boundaries(
        size,
        starts,
        start,
        length,
      );
      const bytes = new Uint8Array(size - base);
      let p = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, p);
        p += chunk.length;
      }
      const audio = bytes.subarray(left - base, right - base);
      if (audio.some((b) => b !== 0)) {
        const body = new Uint8Array(4 + header.length + audio.length);
        body.set(new Uint8Array(count.buffer));
        body.set(header, 4);
        body.set(audio, 4 + header.length);
        await send(start + "-" + length, body);
      }
      chunks = [bytes.slice(right - base)];
      base = right;
      start += length + 2;
      index++;
    }
  };
}

export async function segment(bucket, take, start, length) {
  const { prefix, size, starts } = take;
  const { left, right, header, count } = boundaries(
    size,
    starts,
    start,
    length,
  );
  let offset = left;
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(count.buffer));
        controller.enqueue(header);
      },
      async pull(controller) {
        const index = Math.floor(offset / blockSize);
        const length = Math.min(
          right - offset,
          blockSize - (offset % blockSize),
        );
        const part = await bucket.get(prefix + "/" + index, {
          range: { offset: offset % blockSize, length },
        });
        controller.enqueue(new Uint8Array(await part.arrayBuffer()));
        offset += length;
        if (offset === right) controller.close();
      },
    }),
  );
}

// Compose long groups without copying PCM or rewriting their paid masters.
export function joinedTiming(parts, length) {
  const times = [];
  let bytes = 0;
  for (const { start, take } of parts) {
    while (times.length < start) times.push(bytes / 48000);
    for (const time of take.starts)
      times.push((bytes + Math.min(take.size, time * 48000)) / 48000);
    bytes += take.size;
  }
  while (times.length < length) times.push(bytes / 48000);
  if (times.length !== length || !bytes) throw Error("Invalid split alignment");
  return { times, bytes };
}
export function joinedSegment(bucket, parts, length) {
  const { times } = joinedTiming(parts, length);
  const header = new TextEncoder().encode(JSON.stringify(times));
  const count = new DataView(new ArrayBuffer(4));
  count.setUint32(0, header.length);
  let index = 0,
    offset = 0;
  return new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(count.buffer));
        c.enqueue(header);
      },
      async pull(c) {
        const { take } = parts[index];
        const chunk = await bucket.get(take.prefix + "/" + offset / blockSize);
        if (!chunk || chunk.size !== Math.min(blockSize, take.size - offset))
          throw Error("Missing PCM");
        c.enqueue(new Uint8Array(await chunk.arrayBuffer()));
        offset += chunk.size;
        if (offset === take.size) {
          offset = 0;
          index++;
        }
        if (index === parts.length) c.close();
      },
    }),
  );
}
