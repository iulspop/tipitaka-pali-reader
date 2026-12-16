// Exercise the actual macOS player without opening the speakers.
import AVFoundation

@main
struct CheckAppleQueue {
  static func main() throws {
    let engine = AVAudioEngine()
    let stream = ReaderAudioStream(engine: engine)
    let format = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1)!
    try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 512)
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 512)!
    var completed = [Int]()
    for index in 1...2 {
      let samples = [Int16](repeating: Int16(index * 1000), count: 24000)
      stream.play(samples.withUnsafeBytes { Data($0) }, rate: 1, continues: false,
                  append: index == 2) { ok in
        precondition(ok)
        completed.append(index)
      }
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.25))
    var rendered = 0
    while rendered < 48000 {
      let status = try engine.renderOffline(512, to: buffer)
      precondition(status == .success && buffer.frameLength > 0)
      for i in 0..<Int(buffer.frameLength) where rendered < 48000 {
        let sample = buffer.floatChannelData![0][i] * 32768
        let expected: Float = rendered < 24000 ? 1000 : 2000
        precondition(abs(sample - expected) < 0.5, "Frame \(rendered) was \(sample)")
        rendered += 1
      }
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    // Offline rendering has no hardware clock for dataPlayedBack. Stopping
    // must settle any remaining callbacks exactly once, in either order.
    stream.stop()
    precondition(completed.sorted() == [1, 2])
    for index in 3...4 {
      stream.play(Data(repeating: 0, count: 48000), rate: 1, continues: false,
                  append: index == 4) { ok in
        precondition(ok)
        completed.append(index)
      }
    }
    stream.stop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    precondition(completed.sorted() == [1, 2, 3, 4] && !engine.isRunning)
    print("Verified \(rendered) consecutive frames and cancellation during conversion")
  }
}
