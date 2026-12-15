// Route only TPR's narration into the movie. The canvas is never attached to
// the page, so the recording cannot include other windows or playback controls.
window.TprReadingClip = class {
  async begin() {
    const mimeType = [
      'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
      'video/mp4',
    ].find(type => window.MediaRecorder?.isTypeSupported(type))
    if (!mimeType || !HTMLCanvasElement.prototype.captureStream) {
      throw new Error('This browser cannot record MP4. Try Chrome or Safari.')
    }
    const canvas = document.createElement('canvas')
    canvas.width = 720
    canvas.height = 1280
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', {alpha: false})
    this.audio = new AudioContext()
    this.destination = this.audio.createMediaStreamDestination()
    // Keep a single audio graph alive across sentence gaps and the ending.
    // Otherwise WebKit can stop delivering samples between buffer sources.
    this.mix = this.audio.createGain()
    this.mix.connect(this.audio.destination)
    this.mix.connect(this.destination)
    const silence = this.audio.createConstantSource()
    silence.offset.value = 0
    silence.connect(this.mix)
    silence.start()
    this.stream = canvas.captureStream(24)
    this.stream.addTrack(this.destination.stream.getAudioTracks()[0])
    this.recorder = new MediaRecorder(this.stream, {mimeType, videoBitsPerSecond: 2400000})
    this.chunks = []
    this.recorder.ondataavailable = event => {
      if (event.data.size) this.chunks.push(event.data)
    }
    this.recorder.onerror = () => { this.failed = true }
    await this.audio.resume()
  }

  frame(bytes) {
    const rgba = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.image = new ImageData(rgba, 720, 1280)
    this.paint()
    return true
  }

  paint() {
    this.ctx.putImageData(this.image, 0, 0)
  }

  // The ElevenLabs player supplies TPR's mono 24 kHz PCM16 WAV. Feeding
  // samples directly avoids lost audio when WebKit switches media elements.
  async play(wav, rate, tick) {
    if (this.failed || this.audio.state === 'closed') throw new Error('Recording stopped.')
    const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2)
    const samples = this.tempo(Float32Array.from(pcm, n => n / 32768), rate)
    const buffer = this.audio.createBuffer(1, samples.length, 24000)
    buffer.copyToChannel(samples, 0)
    const source = this.audio.createBufferSource()
    source.buffer = buffer
    source.connect(this.mix)
    const first = this.recorder.state === 'inactive'
    if (first) {
      // Start only once speech is ready. Repaint static passages too, so the
      // last frame lasts through the final consonant and the quiet ending.
      this.recorder.start()
      this.paint()
      this.timer = setInterval(() => this.paint(), 100)
    }
    const start = this.audio.currentTime + (first ? 0.18 : 0)
    await new Promise(resolve => {
      const progress = setInterval(() => {
        const elapsed = this.audio.currentTime - start
        if (elapsed >= 0) tick(elapsed * rate)
      }, 40)
      source.onended = () => {
        clearInterval(progress)
        source.disconnect()
        this.stopSource = null
        resolve()
      }
      this.stopSource = () => {
        source.stop()
        source.onended()
        source.onended = null
      }
      source.start(start)
    })
  }

  stop() {
    this.stopSource?.()
  }

  // Match the macOS player's overlap-add tempo adjustment without shifting
  // pitch. Compare every fourth sample when searching for a waveform match.
  tempo(input, rate) {
    const hop = 432, overlap = 336, search = 288, frame = hop + overlap
    const count = Math.round(input.length / rate)
    if (rate === 1 || input.length < 1200 || count <= frame + hop) return input
    const output = new Float32Array(count)
    output.set(input.subarray(0, frame))
    const fade = Float32Array.from({length: overlap}, (_, i) =>
      0.5 - 0.5 * Math.cos(Math.PI * i / (overlap - 1)))
    let previous = 0
    for (let pos = hop; pos + overlap < count; pos += hop) {
      const length = Math.min(frame, count - pos)
      const target = Math.min(input.length - length, Math.round(pos * rate))
      const low = Math.max(previous + 1, target - search)
      const high = Math.min(input.length - length, target + search)
      let best = target, score = -Infinity, energy = 0
      for (let i = 0; i < overlap; i += 4) energy += output[pos + i] ** 2
      if (energy > 0.000025) {
        for (let start = low; start <= high; start++) {
          let dot = 0, power = 0
          for (let i = 0; i < overlap; i += 4) {
            const sample = input[start + i]
            dot += sample * output[pos + i]
            power += sample * sample
          }
          const similarity = 2 * dot / (energy + power) - 0.08 * Math.abs(start - target) / search
          if (similarity > score) { score = similarity; best = start }
        }
      }
      for (let i = 0; i < overlap; i++) {
        output[pos + i] += (input[best + i] - output[pos + i]) * fade[i]
      }
      output.set(input.subarray(best + overlap, best + length), pos + overlap)
      previous = best
    }
    return output
  }

  async finish() {
    if (this.recorder.state !== 'recording') throw new Error('No narration was recorded.')
    this.paint()
    await new Promise(resolve => {
      this.recorder.onstop = resolve
      this.recorder.stop()
    })
    this.release()
    if (this.failed || !this.chunks.length) throw new Error('Could not encode MP4.')
    this.movie = new Blob(this.chunks, {type: 'video/mp4'})
    this.chunks = []
  }

  save() {
    const link = document.createElement('a')
    const url = URL.createObjectURL(this.movie)
    link.href = url
    link.download = 'TPR Reading.mp4'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }

  release() {
    this.stop()
    clearInterval(this.timer)
    this.stream?.getTracks().forEach(track => track.stop())
    if (this.audio && this.audio.state !== 'closed') this.audio.close()
  }

  discard() {
    if (this.recorder?.state === 'recording') this.recorder.stop()
    this.release()
    this.movie = null
  }
}
