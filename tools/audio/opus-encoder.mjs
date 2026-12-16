// Worker-compatible libopus binding. The caller provides a precompiled
// @evan/opus/wasm/opus.wasm module. No dynamic compilation on the edge.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let v = i << 24;
  for (let bit = 0; bit < 8; bit++) v = (v << 1) ^ (v < 0 ? 0x04c11db7 : 0);
  return v;
});

function page(sequence, flags, granule, packets) {
  const sizes = [];
  let bytes = 0;
  for (const packet of packets) {
    let n = packet.length;
    bytes += n;
    while (n >= 255) {
      sizes.push(255);
      n -= 255;
    }
    sizes.push(n);
  }
  if (sizes.length > 255) throw Error("Ogg page too large");
  const data = new Uint8Array(27 + sizes.length + bytes);
  const view = new DataView(data.buffer);
  data.set([79, 103, 103, 83, 0, flags]);
  view.setUint32(6, granule, true);
  view.setUint32(14, 1, true);
  view.setUint32(18, sequence, true);
  data[26] = sizes.length;
  data.set(sizes, 27);
  let at = 27 + sizes.length;
  for (const packet of packets) {
    data.set(packet, at);
    at += packet.length;
  }
  let crc = 0;
  for (const b of data) crc = (crc << 8) ^ crcTable[(crc >>> 24) ^ b];
  view.setUint32(22, crc, true);
  return data;
}

function unavailable() {
  throw Error("Unexpected libopus system call");
}
export const DEFAULT_OPUS_BITRATE = 32000;

export function createEncoder(module, bitrate = DEFAULT_OPUS_BITRATE) {
  if (![24000, 32000, 40000, 48000, 64000].includes(bitrate))
    throw new RangeError("Invalid Opus bitrate");
  const w = new WebAssembly.Instance(module, {
    env: { emscripten_notify_memory_growth() {} },
    wasi_snapshot_preview1: {
      proc_exit: unavailable,
      fd_close: unavailable,
      fd_write: unavailable,
      fd_seek: unavailable,
    },
  }).exports;
  w._initialize();
  const ptr = w.malloc(w.opus_encoder_get_size(1)),
    input = w.malloc(960),
    output = w.malloc(1275);
  if (!ptr || !input || !output) throw Error("Opus allocation failed");
  // Reinitialize for each independent mono sentence. Never yield with a live
  // encoder state, even when several requests share the same isolate.
  return function encode(pcm) {
    const count = pcm.byteLength / 2;
    if (
      !(pcm instanceof Uint8Array) ||
      !Number.isInteger(count) ||
      count < 480 ||
      count > 24000 * 120
    )
      throw RangeError("Invalid sentence length");
    if (
      w.opus_encoder_init(ptr, 24000, 1, 2049) !== 0 ||
      w.opus_encoder_ctl_set(ptr, 4002, bitrate) !== 0
    )
      throw Error("Opus initialization failed");
    const delay = w.opus_encoder_ctl_get(ptr, 4027);
    if (delay !== 156) throw Error("Unexpected Opus lookahead");
    const head = new Uint8Array(19),
      tags = new Uint8Array(19);
    head.set(new TextEncoder().encode("OpusHead"));
    head.set([1, 1], 8);
    const header = new DataView(head.buffer);
    header.setUint16(10, 2 * delay, true);
    header.setUint32(12, 24000, true);
    tags.set(new TextEncoder().encode("OpusTags"));
    tags.set([3, 0, 0, 0, 84, 80, 82], 8);
    const pages = [page(0, 2, 0, [head]), page(1, 0, 0, [tags])];
    const frame = new Uint8Array(w.memory.buffer, input, 960);
    const packets = [];
    // Ogg granules and pre-skip always use the 48 kHz clock. Pad the last
    // frame and trim its padding with the final granule, including delay.
    for (let i = 0; i < count + delay; i += 480) {
      frame.fill(0);
      frame.set(pcm.subarray(2 * i, 2 * i + 960));
      const n = w.opus_encode(ptr, input, 480, output, 1275);
      if (n <= 0 || n > 1275) throw Error("Opus encoding failed");
      packets.push(new Uint8Array(w.memory.buffer, output, n).slice());
      const last = i + 480 >= count + delay;
      if (last || packets.length === 40) {
        pages.push(
          page(
            pages.length,
            last ? 4 : 0,
            2 * Math.min(i + 480, count + delay),
            packets,
          ),
        );
        packets.length = 0;
      }
    }
    const ogg = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const data of pages) {
      ogg.set(data, offset);
      offset += data.length;
    }
    return ogg;
  };
}
