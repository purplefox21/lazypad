// Lazypad for macOS: shows the board in a real glass window, speaks with Apple's voices,
// starts the hub by itself, and connects or disconnects Claude Code, Codex and Antigravity.
//
// Built by scripts/package.mjs (with its own Node inside) or by `npm run app` (uses the Node of this Mac).

import AVFoundation
import Cocoa
import UserNotifications
import WebKit

let boardPort = ProcessInfo.processInfo.environment["LAZYPAD_PORT"] ?? "4242"
let dataDir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".lazypad")
let releasesPage = URL(string: "https://github.com/purplefox21/lazypad/releases/latest")!
let latestRelease = "https://api.github.com/repos/purplefox21/lazypad/releases/latest"
let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"

func readJSON(_ url: URL) -> [String: Any] {
    (try? Data(contentsOf: url)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
}

/// The language picked on the board, otherwise the system's.
var turkish: Bool {
    let chosen = readJSON(dataDir.appendingPathComponent("config.json"))["lang"] as? String
    if chosen == "tr" || chosen == "en" { return chosen == "tr" }
    return Locale.preferredLanguages.first?.hasPrefix("tr") ?? false
}
func L(_ en: String, _ tr: String) -> String { turkish ? tr : en }

/// The access key travels after the # so it is never sent to the server; the board reads it and removes it.
func boardURL() -> URL {
    let token = (try? String(contentsOf: dataDir.appendingPathComponent("token"), encoding: .utf8))?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return URL(string: "http://127.0.0.1:\(boardPort)/#t=\(token)")!
}

// MARK: - Lazypad's own command line

enum Engine {
    /// The packaged app carries Node and the code; an app built from source has their paths in its Info.plist.
    static let paths: (node: String, entry: String)? = {
        let inside = (
            node: Bundle.main.bundlePath + "/Contents/Helpers/node",
            entry: Bundle.main.bundlePath + "/Contents/Resources/lazypad/src/index.js"
        )
        let info = Bundle.main.infoDictionary ?? [:]
        let source = (node: info["LazypadNode"] as? String ?? "", entry: info["LazypadEntry"] as? String ?? "")
        return [inside, source].first {
            FileManager.default.isExecutableFile(atPath: $0.node) && FileManager.default.fileExists(atPath: $0.entry)
        }
    }()

    /// Opened from the disk image or from a quarantined copy: macOS runs it from a path that will not last.
    static var temporaryPlace: Bool {
        let p = Bundle.main.bundlePath
        return p.hasPrefix("/Volumes/") || p.contains("/AppTranslocation/")
    }

    /// Runs a command and hands over the JSON on its last line.
    static func run(_ command: String, _ arguments: [String] = [], done: @escaping ([String: Any]) -> Void) {
        guard let paths else { return done(["ok": false, "error": "Node or Lazypad's files are missing"]) }
        DispatchQueue.global(qos: .userInitiated).async {
            let p = Process(), out = Pipe()
            p.executableURL = URL(fileURLWithPath: paths.node)
            p.arguments = [paths.entry, command] + arguments
            p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
            p.standardOutput = out
            p.standardError = FileHandle.nullDevice
            p.standardInput = FileHandle.nullDevice
            var result: [String: Any] = ["ok": false, "error": "could not run"]
            do {
                try p.run()
                let text = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                p.waitUntilExit()
                if let line = text.split(separator: "\n").last,
                    let o = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any]
                {
                    result = o
                }
            } catch { result["error"] = error.localizedDescription }
            DispatchQueue.main.async { done(result) }
        }
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate,
    AVSpeechSynthesizerDelegate, NSWindowDelegate, UNUserNotificationCenterDelegate
{
    var window: NSWindow!
    var web: WKWebView!
    let synth = AVSpeechSynthesizer()
    var utteranceIds: [ObjectIdentifier: String] = [:]
    var setup: [String: Any] = ["state": "checking"]
    var newVersion: String?

    func applicationDidFinishLaunching(_ note: Notification) {
        if let look = UserDefaults.standard.string(forKey: "look") {  // for scripts/demo.mjs
            NSApp.appearance = NSAppearance(named: look == "light" ? .aqua : .darkAqua)
        }
        buildMenu()
        UNUserNotificationCenter.current().delegate = self

        let voices = AVSpeechSynthesisVoice.speechVoices().map {
            ["id": $0.identifier, "name": $0.name, "lang": $0.language]
        }
        let voicesJSON = (try? JSONSerialization.data(withJSONObject: voices))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "[]"

        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(self, name: "lazypad")
        cfg.userContentController.addUserScript(WKUserScript(
            source: "window.__lpVoices = \(voicesJSON);",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let glass = NSVisualEffectView()
        glass.material = .hudWindow
        glass.blendingMode = .behindWindow
        glass.state = .active

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "Lazypad"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isOpaque = false
        window.backgroundColor = .clear
        window.minSize = NSSize(width: 360, height: 420)
        window.contentView = glass
        window.delegate = self

        // The top 28 points stay free: the window is dragged there, next to the traffic lights
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 560, height: 820 - 28), configuration: cfg)
        web.autoresizingMask = [.width, .height]
        web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = self

        // Glass alone turns grey over bright windows and the text gets hard to read
        let tint = NSBox(frame: glass.bounds)
        tint.boxType = .custom
        tint.borderWidth = 0
        tint.fillColor = NSColor(name: nil) { look in
            look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
                ? NSColor(srgbRed: 0.043, green: 0.047, blue: 0.071, alpha: 0.72)
                : NSColor(srgbRed: 0.957, green: 0.961, blue: 0.98, alpha: 0.66)
        }
        tint.autoresizingMask = [.width, .height]
        glass.addSubview(tint)
        glass.addSubview(web)

        if !window.setFrameUsingName("LazypadMain") { window.center() }
        window.setFrameAutosaveName("LazypadMain")
        if UserDefaults.standard.bool(forKey: "pinned") { window.level = .floating }

        synth.delegate = self
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        Engine.run("ensure") { [weak self] r in
            guard let self else { return }
            if r["ok"] as? Bool != true { self.showMessage(r["error"] as? String ?? "") } else { self.load() }
        }
        refreshSetup()
        checkForUpdate(force: false)
    }

    func load() { web.load(URLRequest(url: boardURL())) }

    func showMessage(_ detail: String) {
        let safe = detail.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        web.loadHTMLString("""
            <html><head><meta name="color-scheme" content="light dark"></head><body style="background:transparent;opacity:.7;
            font:15px/1.5 -apple-system;display:grid;place-items:center;height:90vh;text-align:center;padding:0 30px"><div>
            \(L("The board could not start.", "Tahta başlatılamadı."))<br><small>\(safe)</small></div></body></html>
            """, baseURL: nil)
    }

    // The hub is not there (yet): start it and try again
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            Engine.run("ensure") { r in
                if r["ok"] as? Bool == true { self?.load() } else { self?.showMessage(r["error"] as? String ?? "") }
            }
        }
    }

    // Only the board opens in this window; editor links and web addresses go to their own apps
    func webView(
        _ w: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? true else { return decisionHandler(.allow) }
        if url.scheme == "about" || (url.host == "127.0.0.1" && url.port == Int(boardPort)) { return decisionHandler(.allow) }
        if ["vscode", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    // MARK: Messages from the board

    func userContentController(_ u: WKUserContentController, didReceive msg: WKScriptMessage) {
        guard let body = msg.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "speak":
            if UserDefaults.standard.bool(forKey: "silent") { return }  // for scripts/demo.mjs
            let u = AVSpeechUtterance(string: body["text"] as? String ?? "")
            let chosen = (body["voice"] as? String).flatMap { $0.isEmpty ? nil : AVSpeechSynthesisVoice(identifier: $0) }
            u.voice = chosen ?? AVSpeechSynthesisVoice(language: body["lang"] as? String ?? "en-US")
            u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.02
            if let id = body["id"] as? String { utteranceIds[ObjectIdentifier(u)] = id }
            synth.speak(u)
        case "stop":
            synth.stopSpeaking(at: .immediate)
        case "pin":
            let on = body["on"] as? Bool ?? false
            window.level = on ? .floating : .normal
            UserDefaults.standard.set(on, forKey: "pinned")
        case "badge":
            let n = body["n"] as? Int ?? 0
            NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
        case "notify":
            notify(body)
        case "setup":
            sendSetup()
        case "connect":
            connect(body["tools"] as? [String] ?? [])
        case "disconnect":
            disconnect(body["tools"] as? [String] ?? [])
        case "update":
            NSWorkspace.shared.open(releasesPage)
        case "getClaude":
            NSWorkspace.shared.open(URL(string: "https://claude.com/claude-code")!)
        default:
            break
        }
    }

    func callPage(_ function: String, _ value: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed),
            let json = String(data: data, encoding: .utf8)
        else { return }
        web.evaluateJavaScript("window.\(function) && window.\(function)(\(json))")
    }

    // MARK: Connections

    func sendSetup() {
        var s = setup
        s["temporary"] = Engine.temporaryPlace
        s["version"] = appVersion
        if let newVersion { s["newVersion"] = newVersion }
        callPage("__lpSetup", s)
    }

    func refreshSetup() {
        Engine.run("status") { [weak self] r in
            self?.setup = r
            self?.sendSetup()
        }
    }

    func connect(_ tools: [String]) {
        guard !tools.isEmpty, setup["busy"] == nil else { return }
        guard !Engine.temporaryPlace else { return sendSetup() }
        setup["busy"] = true
        setup["picked"] = tools
        setup.removeValue(forKey: "error")
        sendSetup()
        Engine.run("connect", tools) { [weak self] r in
            guard let self else { return }
            Engine.run("status") { s in
                self.setup = s
                if r["ok"] as? Bool != true {
                    self.setup["error"] = r["error"] ?? "?"
                    self.setup["picked"] = tools
                } else {
                    self.setup["justConnected"] = tools
                }
                self.sendSetup()
                self.setup.removeValue(forKey: "justConnected")
            }
            if r["ok"] as? Bool == true {
                UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
            }
        }
    }

    func disconnect(_ tools: [String]) {
        guard !tools.isEmpty, setup["busy"] == nil else { return }
        Engine.run("disconnect", tools) { [weak self] r in
            if r["ok"] as? Bool != true {
                let sorry = NSAlert()
                sorry.messageText = L("Could not disconnect", "Bağlantı kesilemedi")
                sorry.informativeText = r["error"] as? String ?? ""
                sorry.runModal()
            }
            self?.refreshSetup()
        }
    }

    // MARK: Notifications

    func notify(_ body: [String: Any]) {
        let c = UNMutableNotificationContent()
        c.title = body["title"] as? String ?? "Lazypad"
        c.body = body["text"] as? String ?? ""
        c.userInfo = ["tab": body["tab"] as? String ?? ""]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }
    func userNotificationCenter(
        _ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse,
        withCompletionHandler done: @escaping () -> Void
    ) {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        callPage("__lpOpenTab", r.notification.request.content.userInfo["tab"] as? String ?? "")
        done()
    }

    // MARK: New version

    /// Once a day, asks GitHub for the newest release. Nothing about the user is sent and nothing is downloaded.
    func checkForUpdate(force: Bool) {
        let d = UserDefaults.standard
        if let known = d.string(forKey: "newestVersion"), isNewer(known) { newVersion = known }
        guard force || Date().timeIntervalSince1970 - d.double(forKey: "updateCheckedAt") > 86_400,
            let url = URL(string: d.string(forKey: "updateURL") ?? latestRelease)
        else { return }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("Lazypad", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            let o = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let tag = (o?["tag_name"] as? String)?.trimmingCharacters(in: CharacterSet(charactersIn: "v"))
            DispatchQueue.main.async {
                guard let self else { return }
                if let tag, tag.range(of: #"^\d+(\.\d+)*$"#, options: .regularExpression) != nil {
                    d.set(tag, forKey: "newestVersion")
                    d.set(Date().timeIntervalSince1970, forKey: "updateCheckedAt")
                    self.newVersion = self.isNewer(tag) ? tag : nil
                    self.sendSetup()
                }
                if force { self.tellUpdate(found: tag != nil) }
            }
        }.resume()
    }
    func isNewer(_ v: String) -> Bool { v.compare(appVersion, options: .numeric) == .orderedDescending }
    func tellUpdate(found: Bool) {
        let a = NSAlert()
        if let newVersion {
            a.messageText = L("Lazypad \(newVersion) is available", "Lazypad \(newVersion) çıktı")
            a.addButton(withTitle: L("Open Download Page", "İndirme Sayfasını Aç"))
            a.addButton(withTitle: L("Later", "Sonra"))
            if a.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(releasesPage) }
        } else {
            a.messageText = found
                ? L("You have the newest Lazypad (\(appVersion))", "Lazypad güncel (\(appVersion))")
                : L("Could not check for updates", "Güncelleme kontrol edilemedi")
            a.runModal()
        }
    }
    @objc func checkNow() { checkForUpdate(force: true) }

    // MARK: Speech state → the orb on the board

    func report(_ on: Bool, _ u: AVSpeechUtterance) {
        DispatchQueue.main.async { [self] in
            let key = ObjectIdentifier(u)
            let id = utteranceIds[key] ?? ""
            if !on { utteranceIds.removeValue(forKey: key) }
            let speaking = on || synth.isSpeaking
            web.evaluateJavaScript("window.__lpSpeech && window.__lpSpeech(\(on), '\(id)', \(speaking))")
        }
    }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart u: AVSpeechUtterance) { report(true, u) }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { report(false, u) }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { report(false, u) }

    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }

    // MARK: Menu

    func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [(String, Selector?, String)]) {
            let item = NSMenuItem(), m = NSMenu(title: title)
            for (name, action, key) in items {
                if name == "-" { m.addItem(.separator()) } else { m.addItem(withTitle: name, action: action, keyEquivalent: key) }
            }
            item.submenu = m
            main.addItem(item)
        }
        menu("Lazypad", [
            (L("About Lazypad", "Lazypad Hakkında"), #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
            (L("Check for Updates…", "Güncellemeleri Denetle…"), #selector(checkNow), ""),
            ("-", nil, ""),
            (L("Reload", "Yenile"), #selector(reload), "r"),
            (L("Hide Lazypad", "Lazypad'i Gizle"), #selector(NSApplication.hide(_:)), "h"),
            ("-", nil, ""),
            (L("Quit Lazypad", "Lazypad'den Çık"), #selector(NSApplication.terminate(_:)), "q"),
        ])
        menu(L("Edit", "Düzen"), [
            (L("Undo", "Geri Al"), Selector(("undo:")), "z"),
            ("-", nil, ""),
            (L("Cut", "Kes"), #selector(NSText.cut(_:)), "x"),
            (L("Copy", "Kopyala"), #selector(NSText.copy(_:)), "c"),
            (L("Paste", "Yapıştır"), #selector(NSText.paste(_:)), "v"),
            (L("Select All", "Tümünü Seç"), #selector(NSText.selectAll(_:)), "a"),
        ])
        menu(L("Window", "Pencere"), [
            (L("Minimize", "Küçült"), #selector(NSWindow.performMiniaturize(_:)), "m"),
            (L("Close", "Kapat"), #selector(NSWindow.performClose(_:)), "w"),
        ])
        NSApp.mainMenu = main
    }
    @objc func reload() { load() }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
