// One downstream pipe per listener. Advance in milliseconds. Distribute
// spare capacity within the same tick when a smaller request completes.
export class SlowLink {
  constructor(kbps, { latency = 180, jitter = 40, outage = [] } = {}) {
    if (!(
      kbps > 0 &&
      Number.isFinite(kbps) &&
      latency >= jitter &&
      jitter >= 0
    ))
      throw RangeError("Invalid link");
    this.rate = kbps / 8;
    this.latency = latency;
    this.jitter = jitter;
    this.outage = outage;
    this.time = 0;
    this.pending = new Set();
    this.ordinal = 0;
    this.bytes = 0;
  }
  add(size) {
    if (!Number.isSafeInteger(size) || size <= 0)
      throw RangeError("Invalid body");
    const delay =
      this.latency + this.jitter * [0, -1, 0.5, 1, -0.5][this.ordinal++ % 5];
    const job = { ready: this.time + delay, left: size };
    this.pending.add(job);
    return job;
  }
  advance(end) {
    if (!Number.isFinite(end) || end < this.time)
      throw RangeError("Invalid time");
    const [down, up] = this.outage;
    while (this.time < end && this.pending.size) {
      if (this.time >= down && this.time < up) {
        this.time = Math.min(up, end);
        continue;
      }
      let until = down > this.time ? Math.min(end, down) : end;
      const active = [];
      for (const job of this.pending) {
        if (job.ready > this.time) until = Math.min(until, job.ready);
        else active.push(job);
      }
      if (active.length) {
        const rate = this.rate / active.length;
        const slice = Math.min(
          (until - this.time) * rate,
          ...active.map((j) => j.left),
        );
        until = Math.min(until, this.time + slice / rate);
        for (const job of active) {
          job.left -= slice;
          this.bytes += slice;
          if (job.left <= 1e-6) {
            job.left = 0;
            job.done = until;
            this.pending.delete(job);
          }
        }
      }
      this.time = until;
    }
    this.time = end;
  }
}
