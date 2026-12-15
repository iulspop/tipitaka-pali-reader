import Accelerate
import AVFoundation
import desktop_multi_window
import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  private var readerStripHeight: CGFloat?

  private var fullScreenButtons: [NSButton] = []
  private var nativeBarHeight: CGFloat?

  // In full screen the system title bar slides away with the menu bar.
  // Keep AppKit controls in the reader strip for the duration of that Space.
  private func showFullScreenButtons(height: CGFloat) {
    guard let view = contentView else { return }
    if fullScreenButtons.isEmpty {
      for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
        guard let button = NSWindow.standardWindowButton(kind, for: [.titled, .closable,
          .miniaturizable, .resizable]) else { continue }
        button.target = self
        button.action = kind == .closeButton ? #selector(performClose(_:)) : #selector(toggleFullScreen(_:))
        button.isEnabled = kind != .miniaturizeButton
        view.addSubview(button)
        fullScreenButtons.append(button)
      }
    }
    let center = view.isFlipped ? view.bounds.minY + height / 2 : view.bounds.maxY - height / 2
    for (index, button) in fullScreenButtons.enumerated() {
      let origin = NSPoint(x: 9 + CGFloat(index) * 23, y: (center - button.frame.height / 2).rounded())
      if origin != button.frame.origin { button.setFrameOrigin(origin) }
    }
  }

  @objc private func alignReaderButtons() {
    if let height = readerStripHeight, styleMask.contains(.fullScreen) {
      showFullScreenButtons(height: height)
      return
    }
    if !fullScreenButtons.isEmpty {
      fullScreenButtons.forEach { $0.removeFromSuperview() }
      fullScreenButtons.removeAll()
    }
    // Keep the top edge fixed so the native window border stays in place.
    guard readerStripHeight != nil || nativeBarHeight != nil,
          let close = standardWindowButton(.closeButton),
          let container = close.superview?.superview,
          let parent = container.superview else { return }
    let original = nativeBarHeight ?? container.frame.height
    nativeBarHeight = readerStripHeight == nil ? nil : original
    var bar = container.frame
    let target = readerStripHeight.map { original + (($0 - original) / 2).rounded() } ?? original
    if !parent.isFlipped { bar.origin.y += bar.height - target }
    bar.size.height = target
    if container.frame != bar { container.frame = bar }
  }

  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)

    RegisterGeneratedPlugins(registry: flutterViewController)
    FlutterMultiWindowPlugin.setOnWindowCreatedCallback { controller in
      RegisterGeneratedPlugins(registry: controller)
      registerSystemAudio(controller)
      ReaderTabMenu.shared.register(controller)
      FolderAccess.register(with: controller.engine.binaryMessenger)
    }
    registerSystemAudio(flutterViewController)
    ReaderTabMenu.shared.register(flutterViewController)
    FolderAccess.register(with: flutterViewController.engine.binaryMessenger)

    super.awakeFromNib()
    let controls = FlutterMethodChannel(name: "tpr/reader_window",
      binaryMessenger: flutterViewController.engine.binaryMessenger)
    controls.setMethodCallHandler { [weak self] call, result in
      guard call.method == "setStripHeight" else { return result(FlutterMethodNotImplemented) }
      self?.readerStripHeight = (call.arguments as? NSNumber).map { CGFloat($0.doubleValue) }
      self?.alignReaderButtons()
      result(nil)
    }
    for event in [NSWindow.didResizeNotification, NSWindow.didUpdateNotification,
                  NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(alignReaderButtons),
                                             name: event, object: self)
    }
  }
}

/// Keeps the sandboxed app's access to a folder the reader picked once
/// (~/TPR, where Claude reads TPR's books), across restarts, with a
/// security-scoped bookmark.
enum FolderAccess {
  static let key = "folderAccessBookmarks"
  static var open: [String: URL] = [:]

  static func register(with messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(name: "tpr/folder_access", binaryMessenger: messenger)
    channel.setMethodCallHandler { call, result in
      let args = call.arguments as? [String: Any]
      let name = args?["name"] as? String ?? ""
      switch call.method {
      case "pick":
        // macOS's folder picker with our own button and message; the
        // sandbox may then write in the chosen folder.
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = false
        panel.allowsMultipleSelection = false
        if let dir = args?["directory"] as? String {
          panel.directoryURL = URL(fileURLWithPath: dir, isDirectory: true)
        }
        panel.prompt = args?["button"] as? String ?? "Choose"
        panel.message = args?["message"] as? String ?? ""
        result(panel.runModal() == .OK ? panel.url?.path : nil)
      case "remember":
        guard let path = args?["path"] as? String else { return result(false) }
        do {
          let data = try URL(fileURLWithPath: path, isDirectory: true)
            .bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil)
          var all = UserDefaults.standard.dictionary(forKey: key) ?? [:]
          all[name] = data
          UserDefaults.standard.set(all, forKey: key)
          result(true)
        } catch {
          result(FlutterError(code: "bookmark", message: error.localizedDescription, details: nil))
        }
      case "start":
        // The folder's path, now readable and writable, or nil if never
        // picked or no longer there.
        guard let data = (UserDefaults.standard.dictionary(forKey: key) ?? [:])[name] as? Data else {
          return result(nil)
        }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: .withSecurityScope,
                                 relativeTo: nil, bookmarkDataIsStale: &stale),
              url.startAccessingSecurityScopedResource() else {
          return result(nil)
        }
        if stale, let fresh = try? url.bookmarkData(options: .withSecurityScope,
                                                     includingResourceValuesForKeys: nil, relativeTo: nil) {
          var all = UserDefaults.standard.dictionary(forKey: key) ?? [:]
          all[name] = fresh
          UserDefaults.standard.set(all, forKey: key)
        }
        open[name]?.stopAccessingSecurityScopedResource()
        open[name] = url
        result(url.path)
      case "stop":
        open.removeValue(forKey: name)?.stopAccessingSecurityScopedResource()
        result(nil)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }
}

// Expose reader shortcuts to AppKit when the native menu gets the key
// equivalent before Flutter. Each window dispatches to its own engine.
private final class ReaderTabMenu: NSObject, NSMenuItemValidation {
  static let shared = ReaderTabMenu()
  private let channels = NSMapTable<NSWindow, FlutterMethodChannel>.weakToStrongObjects()
  private var installed = false

  func register(_ controller: FlutterViewController) {
    let channel = FlutterMethodChannel(name: "tpr/tab_menu",
      binaryMessenger: controller.engine.binaryMessenger)
    channel.setMethodCallHandler { [weak controller] call, result in
      guard call.method == "enabled", let window = controller?.view.window else {
        return result(FlutterMethodNotImplemented)
      }
      if call.arguments as? Bool == true {
        self.channels.setObject(channel, forKey: window)
        self.install()
      } else {
        self.channels.removeObject(forKey: window)
      }
      result(nil)
    }
  }

  private var active: FlutterMethodChannel? {
    guard let window = NSApp.keyWindow else { return nil }
    return channels.object(forKey: window)
  }

  func validateMenuItem(_ item: NSMenuItem) -> Bool { active != nil }

  @objc private func dispatch(_ sender: NSMenuItem) {
    guard let action = sender.representedObject as? String else { return }
    active?.invokeMethod(action, arguments: nil)
  }

  private func install() {
    guard !installed, let main = NSApp.mainMenu else { return }
    installed = true
    // Route the existing Edit > Find > Find… item to the active reader.
    for menu in main.items.compactMap({ $0.submenu }) {
      for submenu in menu.items.compactMap({ $0.submenu }) {
        if let find = submenu.items.first(where: {
          $0.keyEquivalent == "f" && $0.keyEquivalentModifierMask == .command
        }) {
          find.target = self
          find.action = #selector(dispatch(_:))
          find.representedObject = "find"
        }
      }
    }
    let menu = NSMenu(title: "Tab")
    func add(_ title: String, _ action: String, _ key: String,
             _ flags: NSEvent.ModifierFlags = [.command]) {
      let equivalent = flags.contains(.shift) ? key.uppercased() : key
      let item = menu.addItem(withTitle: title, action: #selector(dispatch(_:)), keyEquivalent: equivalent)
      item.keyEquivalentModifierMask = flags
      item.representedObject = action
      item.target = self
    }
    add("New Tab", "new", "t")
    add("Reopen Closed Tab", "restore", "t", [.command, .shift])
    add("Close Tab", "close", "w")
    menu.addItem(.separator())
    add("Search Tabs", "search", "a", [.command, .shift])
    add("Focus Address", "address", "l")
    add("Next Tab", "next", String(UnicodeScalar(NSRightArrowFunctionKey)!), [.command, .option])
    add("Previous Tab", "previous", String(UnicodeScalar(NSLeftArrowFunctionKey)!), [.command, .option])
    let numbered = menu.addItem(withTitle: "Go to Tab", action: nil, keyEquivalent: "")
    let numbers = NSMenu(title: "Go to Tab")
    numbered.submenu = numbers
    for number in 1...9 {
      let item = numbers.addItem(withTitle: number == 9 ? "Last Tab" : "Tab \(number)",
                                 action: #selector(dispatch(_:)), keyEquivalent: String(number))
      item.target = self
      item.representedObject = String(number)
    }
    menu.addItem(.separator())
    add("New Window", "newWindow", "n")
    add("Close Window", "closeWindow", "w", [.command, .shift])
    main.insertItem(withTitle: "Tab", action: nil, keyEquivalent: "",
                    at: max(1, main.items.count - 2)).submenu = menu
  }
}

private final class ReaderSystemAudio {
  private let synth = AVSpeechSynthesizer()

  func render(_ text: String, language: String, completion: @escaping (Data?) -> Void) {
    guard let voice = AVSpeechSynthesisVoice(language: language) else {
      return completion(nil)
    }
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = voice
    utterance.rate = 0.45
    let url = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString).appendingPathExtension("caf")
    var output: AVAudioFile?
    var finished = false
    func finish(_ success: Bool) {
      guard !finished else { return }
      finished = true
      output = nil
      let data: Data? = success ? try? Data(contentsOf: url) : nil
      try? FileManager.default.removeItem(at: url)
      DispatchQueue.main.async { completion(data) }
    }
    synth.write(utterance) { buffer in
      guard !finished else { return }
      guard let pcm = buffer as? AVAudioPCMBuffer else { return finish(false) }
      if pcm.frameLength == 0 { return finish(output != nil) }
      do {
        if output == nil {
          output = try AVAudioFile(forWriting: url, settings: pcm.format.settings,
            commonFormat: pcm.format.commonFormat, interleaved: pcm.format.isInterleaved)
        }
        try output?.write(from: pcm)
      } catch {
        finish(false)
      }
    }
  }
}

private func registerSystemAudio(_ controller: FlutterViewController) {
  registerReadingClip(controller.engine.binaryMessenger)
  let renderer = ReaderSystemAudio()
  let stream = ReaderAudioStream()
  let channel = FlutterMethodChannel(name: "tpr/system_audio",
    binaryMessenger: controller.engine.binaryMessenger)
  channel.setMethodCallHandler { call, result in
    if call.method == "stopPcm" {
      stream.stop()
      return result(nil)
    }
    if call.method == "playPcm", let args = call.arguments as? [String: Any],
       let audio = args["audio"] as? FlutterStandardTypedData,
       let rate = args["rate"] as? NSNumber {
      stream.play(audio.data, rate: rate.floatValue, continues: args["continues"] as? Bool ?? false) { ok in
        if ok { result(nil) }
        else { result(FlutterError(code: "playback", message: "Audio unavailable", details: nil)) }
      }
      return
    }
    guard call.method == "render", let args = call.arguments as? [String: String],
          let text = args["text"], let language = args["language"] else {
      return result(FlutterMethodNotImplemented)
    }
    renderer.render(text, language: language) { data in
      result(data.map { FlutterStandardTypedData(bytes: $0) })
    }
  }
}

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
private final class ReaderAudioStream {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let format = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1)!
  private var pending: ((Bool) -> Void)?
  private var generation = 0

  init() {
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
  }

  func play(_ data: Data, rate: Float, continues: Bool, completion: @escaping (Bool) -> Void) {
    if pending != nil { stop() }
    generation += 1
    let token = generation
    pending = completion
    DispatchQueue.global(qos: .userInitiated).async {
      let samples = data.withUnsafeBytes { raw in
        raw.bindMemory(to: Int16.self).map { Float($0) / 32768.0 }
      }
      let output = SpeechTempo.process(samples, rate: rate)
      DispatchQueue.main.async { [weak self] in
        guard let self = self, token == self.generation else { return }
        self.schedule(output, continues: continues, token: token)
      }
    }
  }

  private func finish(_ ok: Bool) {
    let callback = pending
    pending = nil
    callback?(ok)
  }

  private func schedule(_ output: [Float], continues: Bool, token: Int) {
    let frames = AVAudioFrameCount(output.count)
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
          let out = buffer.floatChannelData?[0] else { return finish(false) }
    buffer.frameLength = frames
    output.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: output.count) }
    if !engine.isRunning {
      do { try engine.start() } catch { return finish(false) }
    }
    // Only drain the output pipeline after the last clip.
    player.scheduleBuffer(buffer, completionCallbackType: continues ? .dataRendered : .dataPlayedBack) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self = self, token == self.generation else { return }
        self.finish(true)
      }
    }
    if !player.isPlaying { player.play() }
  }

  func stop() {
    generation += 1
    player.stop()
    engine.stop()
    finish(true)
  }
}
