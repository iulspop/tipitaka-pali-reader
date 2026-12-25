export async function probe(page, languages, measure = false) {
  await page.addInitScript(
    ({ languages, measure }) => {
      if (measure) localStorage.setItem("flutter.reader.playbackStats", "true");
      if (languages)
        localStorage.setItem("flutter.ttsLanguages", JSON.stringify(languages));
      if (languages)
        localStorage.setItem(
          "flutter.reader.layout.v1",
          JSON.stringify(
            JSON.stringify({
              mode: "interleaved",
              language: "",
              second: "en",
              category: "",
              fraction: 0.5,
            }),
          ),
        );
      window.starts = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (t, ...args) {
        this.disconnect();
        const gain = this.context.createGain();
        gain.gain.value = 0;
        this.connect(gain);
        gain.connect(this.context.destination);
        window.starts.push({
          t,
          scheduledAt: performance.now(),
          d: this.buffer.duration,
          now: this.context.currentTime,
        });
        return start.call(this, t, ...args);
      };
    },
    { languages, measure },
  );
}
