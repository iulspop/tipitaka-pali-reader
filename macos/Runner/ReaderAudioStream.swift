import Accelerate
import AVFoundation
#if os(macOS)
import FlutterMacOS
#else
import Flutter

func registerReaderAudio(_ messenger: FlutterBinaryMessenger) {
  let channel = FlutterMethodChannel(name: "tpr/system_audio", binaryMessenger: messenger)
  let stream = ReaderAudioStream()
  channel.setMethodCallHandler { call, result in
    if !stream.handle(call, result) { result(FlutterMethodNotImplemented) }
  }
}
#endif

// Speech is locally periodic. Match adjacent waveform cycles in the time
// domain (WSOLA) to change tempo without changing the pitch of each cycle.
private enum SpeechTempo {
  static func process(_ input: [Float], rate: Float) -> [Float] {
    guard rate != 1, rate.isFinite, rate > 0, input.count >= 1200 else { return input }
    // 24 kHz mono. Advance 18 ms per output frame, with 14 ms of overlap.
    let hop = 432, overlap = 336, search = 288
    let frame = hop + overlap
    let count = Int((Double(input.count) / Double(rate)).rounded())
    guard count > frame + hop else { return input }
    var output = [Float](repeating: 0, count: count)
    output.replaceSubrange(0..<frame, with: input.prefix(frame))
    let fade = (0..<overlap).map { 0.5 - 0.5 * cos(Float.pi * Float($0) / Float(overlap - 1)) }

    input.withUnsafeBufferPointer { source in
      output.withUnsafeMutableBufferPointer { destination in
        let src = source.baseAddress!
        let dst = destination.baseAddress!
        var previous = 0
        var pos = hop
        while pos + overlap < count {
          let length = min(frame, count - pos)
          let target = min(input.count - length, Int((Float(pos) * rate).rounded()))
          let low = max(previous + 1, target - search)
          let high = min(input.count - length, target + search)
          var best = target
          let tail = dst + pos
          var energy: Float = 0
          vDSP_svesq(tail, 1, &energy, vDSP_Length(overlap))
          if energy > 0.0001 && low <= high {
            var score: Float = -.infinity
            for start in low...high {
              var dot: Float = 0, power: Float = 0
              let candidate = src + start
              vDSP_dotpr(tail, 1, candidate, 1, &dot, vDSP_Length(overlap))
              vDSP_svesq(candidate, 1, &power, vDSP_Length(overlap))
              // Penalize mismatched loudness and prefer nearby matches.
              let similarity = 2 * dot / (energy + power)
                - 0.08 * Float(abs(start - target)) / Float(search)
              if similarity > score { score = similarity; best = start }
            }
          }
          for i in 0..<overlap {
            tail[i] += (src[best + i] - tail[i]) * fade[i]
          }
          (tail + overlap).update(from: src + best + overlap, count: length - overlap)
          if pos + length == count { break }
          previous = best
          pos += hop
        }
      }
    }
    return output
  }
}

// Keep the device and mixer running across sentence boundaries.
final class ReaderAudioStream {
  func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) -> Bool {
    if call.method == "stopPcm" {
      stop()
      result(nil)
      return true
    }
    if ["playPcm", "queuePcm"].contains(call.method), let args = call.arguments as? [String: Any],
       let audio = args["audio"] as? FlutterStandardTypedData,
       let rate = args["rate"] as? NSNumber {
      play(audio.data, rate: rate.floatValue,
           continues: args["continues"] as? Bool ?? false,
           append: call.method == "queuePcm" && args["append"] as? Bool == true) { ok in
        if ok { result(nil) }
        else { result(FlutterError(code: "playback", message: "Audio unavailable", details: nil)) }
      }
      return true
    }
    return false
  }

  #if os(iOS)
  private var observers: [NSObjectProtocol] = []
  private var sessionActive = false
  private func observeSession() {
    let center = NotificationCenter.default
    let session = AVAudioSession.sharedInstance()
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
      object: session, queue: .main) { [weak self] note in
      if let value = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
         value == AVAudioSession.InterruptionType.began.rawValue {
        self?.interrupt()
      }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
      object: session, queue: .main) { [weak self] note in
      if let value = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
         value == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
        self?.interrupt()
      }
    })
  }

  deinit {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
  }

  private func interrupt() {
    guard !pending.isEmpty || sessionActive else { return }
    reset(false)
  }

  private func deactivate() {
    guard sessionActive else { return }
    sessionActive = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
  #endif

  private let engine: AVAudioEngine
  private let player = AVAudioPlayerNode()
  private let format = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1)!
  // Serialize conversion so a short successor cannot reach the mixer first.
  private let conversion = DispatchQueue(label: "tpr.reader.pcm", qos: .userInitiated)
  private var pending: [Int: (Bool) -> Void] = [:]
  private var sequence = 0
  private var generation = 0

  init(engine: AVAudioEngine = AVAudioEngine()) {
    self.engine = engine
    #if os(iOS)
    observeSession()
    #endif
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
  }

  func play(_ data: Data, rate: Float, continues: Bool, append: Bool,
            completion: @escaping (Bool) -> Void) {
    if !append && !pending.isEmpty { stop() }
    guard pending.count < 2 else { return completion(false) }
    sequence += 1
    let id = sequence
    let token = generation
    pending[id] = completion
    conversion.async {
      let samples = data.withUnsafeBytes { raw in
        raw.bindMemory(to: Int16.self).map { Float($0) / 32768.0 }
      }
      let output = SpeechTempo.process(samples, rate: rate)
      DispatchQueue.main.async { [weak self] in
        guard let self = self, token == self.generation else { return }
        self.schedule(output, continues: continues, token: token, id: id)
      }
    }
  }

  private func schedule(_ output: [Float], continues: Bool, token: Int, id: Int) {
    let frames = AVAudioFrameCount(output.count)
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
          let out = buffer.floatChannelData?[0] else { return reset(false) }
    buffer.frameLength = frames
    output.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: output.count) }
    if !engine.isRunning {
      do {
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .spokenAudio)
        try session.setActive(true)
        sessionActive = true
        #endif
        try engine.start()
      } catch {
        #if os(iOS)
        deactivate()
        #endif
        return reset(false)
      }
    }
    // Only drain the output pipeline after the last clip.
    player.scheduleBuffer(buffer, completionCallbackType: continues ? .dataRendered : .dataPlayedBack) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self = self, token == self.generation else { return }
        self.pending.removeValue(forKey: id)?(true)
        #if os(iOS)
        // A successor reuses the mixer. Release the session during long
        // network waits and after the final sentence.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
          guard let self = self, token == self.generation,
                self.sequence == id, self.pending.isEmpty else { return }
          self.stop()
        }
        #endif
      }
    }
    if !player.isPlaying { player.play() }
  }

  func stop() { reset(true) }

  private func reset(_ ok: Bool) {
    generation += 1
    player.stop()
    engine.stop()
    #if os(iOS)
    deactivate()
    #endif
    let callbacks = pending
    pending.removeAll()
    for callback in callbacks.values { callback(ok) }
  }
}
