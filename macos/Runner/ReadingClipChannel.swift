#if os(macOS)
import Cocoa
import FlutterMacOS
import UniformTypeIdentifiers
#else
import Flutter
import Foundation
#endif

// Keep each reader window's narration and recording state separate.
func registerReadingClip(_ messenger: FlutterBinaryMessenger) {
  let channel = FlutterMethodChannel(name: "tpr/reading_clip",
    binaryMessenger: messenger)
  var recording: ReadingClip?
  var movie: URL?
  channel.setMethodCallHandler { call, reply in
    func fail(_ error: Error) {
      reply(FlutterError(code: "recording", message: error.localizedDescription, details: nil))
    }
    do {
      switch call.method {
      case "begin":
        movie = nil
        recording = try ReadingClip()
        reply(nil)
      case "discard":
        recording = nil
        movie = nil
        reply(nil)
      case "frame":
        guard let clip = recording, let bytes = call.arguments as? FlutterStandardTypedData
          else { throw ReadingClip.Failure.missingFrame }
        reply(try clip.frame(bytes.data))
      case "sound":
        guard let clip = recording, let args = call.arguments as? [String: Any],
              let bytes = args["audio"] as? FlutterStandardTypedData,
              let ext = args["format"] as? String, let rate = args["rate"] as? NSNumber
          else { throw ReadingClip.Failure.missingAudio }
        try clip.sound(bytes.data, ext: ext, rate: rate.doubleValue)
        reply(nil)
      case "finish":
        guard let clip = recording else { throw ReadingClip.Failure.missingFrame }
        clip.finish { result in
          DispatchQueue.main.async {
            guard recording === clip else { return fail(ReadingClip.Failure.encoding) }
            switch result {
            case .success(let url): movie = url; reply(url.path)
            case .failure(let error): fail(error)
            }
          }
        }
      #if os(macOS)
      case "save":
        guard let url = movie else { throw ReadingClip.Failure.encoding }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.mpeg4Movie]
        panel.nameFieldStringValue = "TPR Reading.mp4"
        panel.canCreateDirectories = true
        panel.begin { outcome in
          guard outcome == .OK, let target = panel.url else { return reply(false) }
          do {
            try Data(contentsOf: url, options: .mappedIfSafe).write(to: target, options: .atomic)
            reply(true)
          } catch { fail(error) }
        }
      #endif
      default: reply(FlutterMethodNotImplemented)
      }
    } catch { fail(error) }
  }
}
