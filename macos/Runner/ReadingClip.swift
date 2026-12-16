import AVFoundation
import Accelerate
import Foundation

// Only the dedicated portrait canvas and this window's narration enter the
// movie. No display capture, microphone or external encoder is involved.
final class ReadingClip {
  enum Failure: LocalizedError {
    case encoding, missingAudio, missingFrame
    var errorDescription: String? {
      switch self {
      case .encoding: return "Could not encode the reading clip."
      case .missingAudio: return "No narration recorded. Wait for speech before saving."
      case .missingFrame: return "No reading frame was recorded."
      }
    }
  }

  let directory: URL
  private let video: URL
  private let writer: AVAssetWriter
  private let input: AVAssetWriterInput
  private let pixels: AVAssetWriterInputPixelBufferAdaptor
  private var openingFrame: Data?
  private var origin = ProcessInfo.processInfo.systemUptime
  private var last: CMTime?
  private var sounds: [(url: URL, start: CMTime, rate: Double)] = []
  private var elapsed: CMTime {
    CMTime(seconds: ProcessInfo.processInfo.systemUptime - origin, preferredTimescale: 600)
  }

  init() throws {
    directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    video = directory.appendingPathComponent("frames.mp4")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    writer = try AVAssetWriter(outputURL: video, fileType: .mp4)
    input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 720, AVVideoHeightKey: 1280,
      AVVideoCompressionPropertiesKey: [AVVideoAllowFrameReorderingKey: false]
    ])
    input.expectsMediaDataInRealTime = true
    pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input,
      sourcePixelBufferAttributes: [
        kCVPixelBufferWidthKey as String: 720, kCVPixelBufferHeightKey as String: 1280,
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
      ])
    guard writer.canAdd(input) else { throw Failure.encoding }
    writer.add(input)
    guard writer.startWriting() else { throw writer.error ?? Failure.encoding }
    writer.startSession(atSourceTime: .zero)
  }

  deinit {
    if writer.status == .writing { writer.cancelWriting() }
    try? FileManager.default.removeItem(at: directory)
  }

  func frame(_ rgba: Data) throws -> Bool {
    guard rgba.count == 720 * 1280 * 4, writer.status == .writing else {
      throw writer.error ?? Failure.encoding
    }
    // Keep one still while waiting. Trimming through a long first H.264
    // sample at export can discard it and shift every highlight earlier.
    if sounds.isEmpty {
      openingFrame = rgba
      return true
    }
    return try appendFrame(rgba)
  }

  private func appendFrame(_ rgba: Data) throws -> Bool {
    let time = last == nil ? CMTime.zero : elapsed
    if !input.isReadyForMoreMediaData || time == last { return false }
    var image: CVPixelBuffer?
    guard let pool = pixels.pixelBufferPool,
          CVPixelBufferPoolCreatePixelBuffer(nil, pool, &image) == kCVReturnSuccess,
          let buffer = image else { throw Failure.encoding }
    CVPixelBufferLockBaseAddress(buffer, [])
    let status = rgba.withUnsafeBytes { bytes -> vImage_Error in
      var src = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: bytes.baseAddress!),
        height: 1280, width: 720, rowBytes: 720 * 4)
      var dst = vImage_Buffer(data: CVPixelBufferGetBaseAddress(buffer),
        height: 1280, width: 720, rowBytes: CVPixelBufferGetBytesPerRow(buffer))
      return vImagePermuteChannels_ARGB8888(&src, &dst, [2, 1, 0, 3], 0)
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
    guard status == kvImageNoError, pixels.append(buffer, withPresentationTime: time)
      else { throw writer.error ?? Failure.encoding }
    last = time
    return true
  }

  func sound(_ bytes: Data, ext: String, rate: Double) throws {
    guard ["wav", "caf"].contains(ext), rate > 0, rate.isFinite else { throw Failure.encoding }
    if sounds.isEmpty {
      guard let openingFrame, try appendFrame(openingFrame) else { throw Failure.missingFrame }
      self.openingFrame = nil
      let now = ProcessInfo.processInfo.systemUptime
      origin = max(origin, now - 0.2)
    }
    let start = elapsed
    let url = directory.appendingPathComponent("audio-\(sounds.count).\(ext)")
    try bytes.write(to: url)
    sounds.append((url, start, rate))
  }

  func finish(_ reply: @escaping (Result<URL, Error>) -> Void) {
    guard !sounds.isEmpty else { return reply(.failure(Failure.missingAudio)) }
    guard let last = last else { return reply(.failure(Failure.missingFrame)) }
    let stop = max(elapsed, last + CMTime(value: 1, timescale: 30))
    input.markAsFinished()
    writer.endSession(atSourceTime: stop)
    writer.finishWriting { [self] in
      do {
        guard writer.status == .completed else { throw writer.error ?? Failure.encoding }
        let movie = AVMutableComposition()
        let source = AVURLAsset(url: video)
        guard let pictures = source.tracks(withMediaType: .video).first,
              let visuals = movie.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
              let narration = movie.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
          else { throw Failure.encoding }
        try visuals.insertTimeRange(CMTimeRange(start: .zero, end: stop), of: pictures, at: .zero)
        for (i, sound) in sounds.enumerated() {
          let audio = AVURLAsset(url: sound.url)
          guard let track = audio.tracks(withMediaType: .audio).first else { throw Failure.missingAudio }
          let end = i+1 < sounds.count ? sounds[i+1].start : stop
          let available = end - sound.start
          let duration = min(track.timeRange.duration,
            CMTimeMultiplyByFloat64(available, multiplier: sound.rate))
          if duration <= .zero { continue }
          let at = sound.start
          try narration.insertTimeRange(CMTimeRange(start: track.timeRange.start, duration: duration),
            of: track, at: at)
          let target = min(available, CMTimeMultiplyByFloat64(duration, multiplier: 1 / sound.rate))
          narration.scaleTimeRange(CMTimeRange(start: at, duration: duration), toDuration: target)
        }
        guard narration.timeRange.duration > .zero,
              let export = AVAssetExportSession(asset: movie, presetName: AVAssetExportPresetHighestQuality)
          else { throw Failure.missingAudio }
        let url = directory.appendingPathComponent("reading.mp4")
        export.outputURL = url
        export.outputFileType = .mp4
        export.audioTimePitchAlgorithm = .timeDomain
        export.shouldOptimizeForNetworkUse = true
        export.exportAsynchronously { [self] in
          defer { withExtendedLifetime(self) {} }
          if export.status == .completed { reply(.success(url)) }
          else { reply(.failure(export.error ?? Failure.encoding)) }
        }
      } catch { reply(.failure(error)) }
    }
  }
}
