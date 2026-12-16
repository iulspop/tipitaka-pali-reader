// Run via node tools/audio/check-clip.mjs --apple on macOS.
import AVFoundation
import Foundation

@main
struct CheckClip {
  static func main() throws {
    let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let count = Int(CommandLine.arguments[2])!
    let clip = try ReadingClip()
    func frame(_ index: Int) throws {
      let pixels = try Data(contentsOf: folder.appendingPathComponent("frame\(index).rgba"))
      for _ in 0..<50 {
        if try clip.frame(pixels) { return }
        Thread.sleep(forTimeInterval: 0.01)
      }
      throw ReadingClip.Failure.missingFrame
    }
    try frame(0)
    // Simulate a cold start before the first sentence.
    Thread.sleep(forTimeInterval: 1.2)
    for i in 0..<count {
      let url = folder.appendingPathComponent("speech\(i).wav")
      let file = try AVAudioFile(forReading: url)
      let seconds = Double(file.length) / file.processingFormat.sampleRate
      try clip.sound(Data(contentsOf: url), ext: "wav", rate: 1)
      Thread.sleep(forTimeInterval: seconds / 2)
      try frame(i + 1)
      Thread.sleep(forTimeInterval: seconds / 2)
    }
    try frame(count + 1)
    Thread.sleep(forTimeInterval: 0.5)
    let done = DispatchSemaphore(value: 0)
    var result: Result<Void, Error>?
    clip.finish { movie in
      result = Result {
        try FileManager.default.copyItem(at: movie.get(), to: folder.appendingPathComponent("apple.mp4"))
      }
      done.signal()
    }
    guard done.wait(timeout: .now() + 30) == .success else { throw ReadingClip.Failure.encoding }
    try result!.get()
  }
}
