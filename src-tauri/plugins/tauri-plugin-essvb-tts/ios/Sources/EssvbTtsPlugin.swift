import AVFoundation
import Foundation
import MediaPlayer
import Tauri
import WebKit

private struct SpeakChunkArgs: Decodable {
  let text: String
  let rate: Float
  let lang: String
  let voiceId: String?
}

private struct NowPlayingArgs: Decodable {
  let title: String
  let author: String
  let chapter: String
  let playing: Bool
}

private struct CopyContentUriArgs: Decodable {
  let uri: String
}

@objc public class EssvbTtsPlugin: Plugin, AVSpeechSynthesizerDelegate {
  private let synthesizer = AVSpeechSynthesizer()
  private let queue = DispatchQueue(label: "dev.essvb.reader.tts.serial")
  private var activeUtteranceId: String?
  private var utteranceSeq: Int = 0
  private weak var webViewRef: WKWebView?
  private var currentVoiceName = "iOS AVSpeechSynthesizer (Türkçe)"
  private var lastSpokenOffset = 0
  private var remoteConfigured = false

  public override init() {
    super.init()
    synthesizer.delegate = self
    configureAudioSession()
    configureRemoteCommands()
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAudioInterruption(_:)),
      name: AVAudioSession.interruptionNotification,
      object: nil
    )
  }

  @objc public override func load(webview: WKWebView) {
    super.load(webview: webview)
    self.webViewRef = webview
  }

  private func configureAudioSession() {
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(
      .playback,
      mode: .spokenAudio,
      options: [.allowBluetooth, .allowBluetoothA2DP]
    )
    try? session.setActive(true)
  }

  private func emitMediaAction(_ action: String) {
    DispatchQueue.main.async { [weak self] in
      self?.webViewRef?.evaluateJavaScript(
        "window.dispatchEvent(new CustomEvent('essvb-media-action',{detail:'\(action)'}));",
        completionHandler: nil
      )
    }
  }

  private func configureRemoteCommands() {
    if remoteConfigured { return }
    remoteConfigured = true
    let center = MPRemoteCommandCenter.shared()
    center.playCommand.isEnabled = true
    center.pauseCommand.isEnabled = true
    center.togglePlayPauseCommand.isEnabled = true
    center.nextTrackCommand.isEnabled = true
    center.previousTrackCommand.isEnabled = true

    center.playCommand.addTarget { [weak self] _ in
      self?.emitMediaAction("play")
      return .success
    }
    center.pauseCommand.addTarget { [weak self] _ in
      self?.emitMediaAction("pause")
      return .success
    }
    center.togglePlayPauseCommand.addTarget { [weak self] _ in
      self?.emitMediaAction("toggle")
      return .success
    }
    center.nextTrackCommand.addTarget { [weak self] _ in
      self?.emitMediaAction("next")
      return .success
    }
    center.previousTrackCommand.addTarget { [weak self] _ in
      self?.emitMediaAction("prev")
      return .success
    }
  }

  @objc private func handleAudioInterruption(_ notification: Notification) {
    guard
      let userInfo = notification.userInfo,
      let rawType = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: rawType)
    else { return }
    if type == .began {
      emitMediaAction("pause")
    } else if type == .ended {
      let optsRaw = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
      if AVAudioSession.InterruptionOptions(rawValue: optsRaw).contains(.shouldResume) {
        emitMediaAction("play")
      }
    }
  }

  private func pickVoice(lang: String, requestedId: String?) -> AVSpeechSynthesisVoice? {
    if let rid = requestedId, !rid.isEmpty, let exact = AVSpeechSynthesisVoice(identifier: rid) {
      currentVoiceName = "iOS \(exact.name) (\(exact.language))"
      return exact
    }
    let prefix = lang.lowercased().hasPrefix("en") ? "en" : "tr"
    let matching = AVSpeechSynthesisVoice.speechVoices().filter {
      $0.language.lowercased().hasPrefix(prefix)
    }
    if let best = matching.sorted(by: { lhs, rhs in
      lhs.quality.rawValue > rhs.quality.rawValue
    }).first {
      currentVoiceName = "iOS \(best.name) (\(best.language))"
      return best
    }
    return AVSpeechSynthesisVoice(language: prefix == "en" ? "en-US" : "tr-TR")
  }

  private func emitUtteranceEvent(
    utteranceId: String?,
    status: String,
    charOffset: Int = 0
  ) {
    guard let uid = utteranceId else { return }
    var shouldEmit = false
    queue.sync {
      if activeUtteranceId == uid {
        activeUtteranceId = nil
        shouldEmit = true
      }
    }
    if !shouldEmit { return }
    let payload: [String: Any] = [
      "utteranceId": uid,
      "status": status,
      "charOffset": charOffset,
    ]
    guard
      let jsonData = try? JSONSerialization.data(withJSONObject: payload, options: []),
      let jsonStr = String(data: jsonData, encoding: .utf8)
    else { return }
    DispatchQueue.main.async { [weak self] in
      self?.webViewRef?.evaluateJavaScript(
        "window.dispatchEvent(new CustomEvent('essvb-tts-utterance',{detail:\(jsonStr)}));",
        completionHandler: nil
      )
    }
  }

  @objc public func get_info(_ invoke: Invoke) {
    _ = pickVoice(lang: "tr", requestedId: nil)
    invoke.resolve([
      "available": true,
      "voiceName": currentVoiceName,
      "platform": "ios",
    ])
  }

  @objc public func list_voices(_ invoke: Invoke) {
    let list: [[String: Any]] = AVSpeechSynthesisVoice.speechVoices()
      .filter { v in
        let l = v.language.lowercased()
        return l.hasPrefix("tr") || l.hasPrefix("en")
      }
      .sorted { lhs, rhs in
        let lTr = lhs.language.lowercased().hasPrefix("tr")
        let rTr = rhs.language.lowercased().hasPrefix("tr")
        if lTr != rTr { return lTr }
        return lhs.quality.rawValue > rhs.quality.rawValue
      }
      .map { v in
        let qualityLabel: String
        switch v.quality {
        case .premium:
          qualityLabel = "Premium"
        case .enhanced:
          qualityLabel = "Gelişmiş"
        default:
          qualityLabel = "Standart"
        }
        return [
          "id": v.identifier,
          "name": "\(v.name) (\(v.language) · \(qualityLabel))",
          "lang": v.language,
          "offline": true,
          "quality": qualityLabel,
        ]
      }
    invoke.resolve(["voices": list])
  }

  @objc public func open_tts_settings(_ invoke: Invoke) {
    invoke.resolve()
  }

  @objc public func speak_chunk(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SpeakChunkArgs.self)
      let trimmed = args.text.trimmingCharacters(in: .whitespacesAndNewlines)
      if trimmed.isEmpty {
        invoke.resolve([
          "status": "done",
          "voiceName": currentVoiceName,
          "charOffset": 0,
          "utteranceId": "",
        ])
        return
      }

      configureAudioSession()
      lastSpokenOffset = 0
      if synthesizer.isSpeaking {
        synthesizer.stopSpeaking(at: .immediate)
      }

      var uid = ""
      queue.sync {
        utteranceSeq += 1
        uid = "essvb-ios-\(utteranceSeq)"
        activeUtteranceId = uid
      }

      let utterance = AVSpeechUtterance(string: trimmed)
      utterance.voice = pickVoice(lang: args.lang, requestedId: args.voiceId)
      let clampedRate = min(max(args.rate, 0.5), 2.5)
      let mappedRate = AVSpeechUtteranceDefaultSpeechRate * clampedRate
      utterance.rate = min(
        max(mappedRate, AVSpeechUtteranceMinimumSpeechRate),
        AVSpeechUtteranceMaximumSpeechRate
      )
      synthesizer.speak(utterance)
      invoke.resolve([
        "status": "started",
        "voiceName": currentVoiceName,
        "charOffset": 0,
        "utteranceId": uid,
      ])
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func pause(_ invoke: Invoke) {
    queue.sync {
      activeUtteranceId = nil
    }
    if synthesizer.isSpeaking || synthesizer.isPaused {
      synthesizer.stopSpeaking(at: .immediate)
    }
    invoke.resolve()
  }

  @objc public func resume(_ invoke: Invoke) {
    if synthesizer.isPaused {
      synthesizer.continueSpeaking()
    }
    invoke.resolve()
  }

  @objc public func stop(_ invoke: Invoke) {
    queue.sync {
      activeUtteranceId = nil
    }
    if synthesizer.isSpeaking || synthesizer.isPaused {
      synthesizer.stopSpeaking(at: .immediate)
    }
    invoke.resolve()
  }

  @objc public func update_now_playing(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(NowPlayingArgs.self)
      var info: [String: Any] = [
        MPMediaItemPropertyTitle: args.title.isEmpty ? "ESSVB-Reader" : args.title,
        MPMediaItemPropertyArtist: args.author.isEmpty ? "Sesli Okuma" : args.author,
        MPNowPlayingInfoPropertyPlaybackRate: args.playing ? 1.0 : 0.0,
      ]
      if !args.chapter.isEmpty {
        info[MPMediaItemPropertyAlbumTitle] = args.chapter
      }
      MPNowPlayingInfoCenter.default().nowPlayingInfo = info
      invoke.resolve()
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  public func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer,
    willSpeakRangeOfSpeechString characterRange: NSRange,
    utterance: AVSpeechUtterance
  ) {
    lastSpokenOffset = characterRange.location
  }

  public func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer,
    didFinish utterance: AVSpeechUtterance
  ) {
    var uid: String?
    queue.sync {
      uid = activeUtteranceId
    }
    emitUtteranceEvent(utteranceId: uid, status: "done", charOffset: 0)
  }

  @objc public func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer,
    didCancel utterance: AVSpeechUtterance
  ) {
    var uid: String?
    queue.sync {
      uid = activeUtteranceId
    }
    emitUtteranceEvent(utteranceId: uid, status: "stopped", charOffset: lastSpokenOffset)
  }

  @objc public func copy_content_uri(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(CopyContentUriArgs.self)
      let trimmed = args.uri.trimmingCharacters(in: .whitespacesAndNewlines)
      guard let url = URL(string: trimmed) ?? URL(fileURLWithPath: trimmed) as URL? else {
        invoke.reject("Geçersiz dosya URL'si")
        return
      }
      let scoped = url.startAccessingSecurityScopedResource()
      defer {
        if scoped {
          url.stopAccessingSecurityScopedResource()
        }
      }
      let fileName = url.lastPathComponent.isEmpty ? "kitap.epub" : url.lastPathComponent
      let stageDir = FileManager.default.temporaryDirectory.appendingPathComponent(
        "essvb_import_\(Int(Date().timeIntervalSince1970))")
      try FileManager.default.createDirectory(at: stageDir, withIntermediateDirectories: true)
      let dst = stageDir.appendingPathComponent(fileName)
      if FileManager.default.fileExists(atPath: dst.path) {
        try? FileManager.default.removeItem(at: dst)
      }
      try FileManager.default.copyItem(at: url, to: dst)
      invoke.resolve([
        "path": dst.path,
        "fileName": fileName,
      ])
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }
}

@_cdecl("init_plugin_essvb_tts")
func initPlugin() -> Plugin {
  return EssvbTtsPlugin()
}
