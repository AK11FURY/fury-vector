// The Mac host: shows wwwroot in a window of its own and does what a web page cannot.
// mac.js runs before the page and passes its requests to `answer` below.
import AppKit
import ImageIO
import UniformTypeIdentifiers
import WebKit

struct Failure: LocalizedError { let errorDescription: String?; init(_ text: String) { errorDescription = text } }

let images = ["png", "jpg", "jpeg", "gif", "bmp", "webp", "avif", "svg", "tif", "tiff", "ico", "psd", "jxr", "wdp", "heic"]
let outputs = ["svg", "pdf", "eps", "ai", "dxf", "emf", "png", "jpg"]
let home = URL(string: "fury://app/")!

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKURLSchemeHandler, WKScriptMessageHandlerWithReply {
    var window: NSWindow!, web: WKWebView!
    var picked: [String: URL] = [:] // the page only gets these names, never a path
    var waiting: [URL] = [], ready = false, closing = false
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""

    func applicationDidFinishLaunching(_: Notification) {
        let setup = WKWebViewConfiguration()
        setup.setURLSchemeHandler(self, forURLScheme: "fury")
        setup.mediaTypesRequiringUserActionForPlayback = []
        setup.preferences.isElementFullscreenEnabled = true
        setup.preferences.inactiveSchedulingPolicy = .none // a long batch goes on behind other windows
        setup.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "host")
        let script = try! String(contentsOf: Bundle.main.url(forResource: "mac", withExtension: "js")!, encoding: .utf8)
        setup.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: setup)
        web.navigationDelegate = self

        let room = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1440, room.width), height: min(900, room.height - 28)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "FURY Vector"
        window.titlebarAppearsTransparent = true // shows the color given by "theme"
        window.minSize = NSSize(width: 760, height: 540)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("main")
        makeMenu()
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
        web.load(URLRequest(url: home))
    }

    func makeMenu() {
        let bar = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)]) {
            let menu = NSMenu(title: title), item = NSMenuItem()
            for (name, action, key) in items { menu.addItem(withTitle: name, action: action, keyEquivalent: key) }
            item.submenu = menu
            bar.addItem(item)
        }
        add("FURY Vector", [("Hide FURY Vector", #selector(NSApplication.hide(_:)), "h"), ("Quit FURY Vector", #selector(NSApplication.terminate(_:)), "q")])
        add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = bar
    }

    /* ---------- files dropped on the icon ---------- */

    func application(_: NSApplication, open urls: [URL]) {
        waiting += urls.filter { $0.isFileURL && images.contains($0.pathExtension.lowercased()) }
        openWaiting()
    }
    func openWaiting() {
        guard ready, !waiting.isEmpty else { return }
        let files = waiting.map(hand)
        waiting = []
        web.callAsyncJavaScript("await furyOpen(files)", arguments: ["files": files], in: nil, in: .page)
    }

    /* ---------- closing ---------- */

    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }
    func windowShouldClose(_: NSWindow) -> Bool {
        if closing { return true }
        mayClose { if $0 { self.closing = true; self.window.close() } }
        return false
    }
    func applicationShouldTerminate(_: NSApplication) -> NSApplication.TerminateReply {
        if closing { return .terminateNow }
        mayClose { NSApp.reply(toApplicationShouldTerminate: $0) }
        return .terminateLater
    }
    func mayClose(_ then: @escaping (Bool) -> Void) {
        web.callAsyncJavaScript("return { lost: !dispatchEvent(new Event('beforeunload', { cancelable: true })), ar: document.documentElement.lang === 'ar' }", arguments: [:], in: nil, in: .page) { result in
            guard case .success(let value) = result, let said = value as? [String: Bool], said["lost"] == true else { return then(true) }
            let alert = NSAlert(), ar = said["ar"] == true
            alert.messageText = ar ? "لديك تعديلات غير محفوظة. إذا أغلقت البرنامج ستضيع." : "You have unsaved changes. Closing will discard them."
            alert.addButton(withTitle: ar ? "إلغاء" : "Cancel")
            alert.addButton(withTitle: ar ? "إغلاق بدون حفظ" : "Close without saving").hasDestructiveAction = true
            alert.beginSheetModal(for: self.window) { then($0 == .alertSecondButtonReturn) }
        }
    }

    /* ---------- the page ---------- */

    func webView(_: WKWebView, didFinish _: WKNavigation!) {
        ready = true
        openWaiting()
        #if TEST
        serveTests(self)
        #endif
    }
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.scheme == "fury" ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { ready = false; web.load(URLRequest(url: home)) }

    // fury://app/<file of wwwroot> and fury://app/picked/<name given by `hand`>
    func webView(_: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!, root = Bundle.main.resourceURL!.appendingPathComponent("wwwroot").standardizedFileURL
        var file = root.appendingPathComponent(url.path == "/" ? "index.html" : url.path).standardizedFileURL
        if url.path.hasPrefix("/picked/") { file = picked[url.lastPathComponent] ?? root } else if !file.path.hasPrefix(root.path + "/") { file = root }
        let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "svg": "image/svg+xml"]
        var data = file == root ? nil : try? Data(contentsOf: file)
        if file.lastPathComponent == "index.html", let page = data { data = Data(String(decoding: page, as: UTF8.self).replacingOccurrences(of: "__VERSION__", with: version).utf8) }
        let head = ["Content-Type": (types[file.pathExtension] ?? "application/octet-stream") + (types[file.pathExtension] == nil ? "" : "; charset=utf-8"), "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: head)!)
        task.didReceive(data ?? Data())
        task.didFinish()
    }
    func webView(_: WKWebView, stop _: WKURLSchemeTask) {}

    /* ---------- requests from mac.js ---------- */

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "fury", let ask = message.body as? [String: Any] else { return replyHandler(nil, "refused") }
        do { try answer(ask) { replyHandler($0, nil) } } catch { replyHandler(nil, error.localizedDescription) }
    }

    func hand(_ url: URL) -> [String: String] {
        let id = UUID().uuidString
        picked[id] = url
        return ["id": id, "name": url.lastPathComponent]
    }

    func answer(_ ask: [String: Any], _ reply: @escaping (Any) -> Void) throws {
        let name = ask["name"] as? String ?? "", ext = (name as NSString).pathExtension.lowercased()
        func bytes() throws -> Data { guard let d = Data(base64Encoded: ask["data"] as? String ?? "") else { throw Failure("bad data") }; return d }
        func place() throws -> URL { guard let u = picked[ask["id"] as? String ?? ""] else { throw Failure("unknown file") }; return u }
        switch ask["cmd"] as? String {
        case "pickFiles":
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = ask["multiple"] as? Bool == true
            panel.allowedContentTypes = images.compactMap { UTType(filenameExtension: $0) }
            show(panel, reply)
        case "pickFolder":
            let panel = NSOpenPanel()
            panel.canChooseFiles = false; panel.canChooseDirectories = true; panel.canCreateDirectories = true
            show(panel, reply)
        case "pickSave":
            guard outputs.contains(ext) else { throw Failure("unknown format") }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = name
            panel.isExtensionHidden = false
            panel.allowedContentTypes = [UTType(filenameExtension: ext)].compactMap { $0 }
            show(panel, reply)
        case "inFolder": // where a new file would go, and what is there now
            guard outputs.contains(ext) else { throw Failure("unknown format") }
            let file = try place().appendingPathComponent(name.replacingOccurrences(of: "/", with: ":"))
            var folder: ObjCBool = false
            let there = FileManager.default.fileExists(atPath: file.path, isDirectory: &folder)
            reply(hand(file).merging(["there": there ? (folder.boolValue ? "folder" : "file") : ""]) { $1 })
        case "write":
            try bytes().write(to: place(), options: .atomic)
            reply(true)
        case "paste":
            let board = NSPasteboard.general
            guard let data = board.data(forType: .png) ?? board.data(forType: .tiff) else { return reply("") }
            reply(try png(data).base64EncodedString())
        case "decode": // formats the page cannot read
            reply(try png(bytes()).base64EncodedString())
        case "open": // the result in its default program
            guard outputs.contains(ext) else { throw Failure("unknown format") }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("FuryVector-" + UUID().uuidString) // macOS empties this folder itself
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let file = dir.appendingPathComponent(name.replacingOccurrences(of: "/", with: ":"))
            try bytes().write(to: file)
            guard NSWorkspace.shared.open(file) else { throw Failure("No program on this Mac opens .\(ext) files.") }
            reply(true)
        case "download":
            NSWorkspace.shared.open(URL(string: "https://fury-vector.vercel.app/" + (name == "en" ? "en/" : "") + "download/")!)
            reply(true)
        case "theme":
            let light = name == "light"
            window.appearance = NSAppearance(named: light ? .aqua : .darkAqua)
            window.backgroundColor = light ? NSColor(srgbRed: 0.922, green: 0.906, blue: 0.882, alpha: 1) : NSColor(srgbRed: 0.11, green: 0.106, blue: 0.122, alpha: 1) // --bar of style.css
            reply(true)
        case "fonts":
            reply(NSFontManager.shared.availableFontFamilies.filter { !$0.hasPrefix(".") }.sorted())
        case "text":
            reply(try outline(ask["s"] as? String ?? "", font: ask["font"] as? String ?? "", bold: ask["bold"] as? Bool == true))
        default: throw Failure("unknown request")
        }
    }

    // A cancelled panel answers with an empty list.
    func show(_ panel: NSSavePanel, _ reply: @escaping (Any) -> Void) {
        #if TEST
        return reply(testAnswer(panel).map(hand))
        #else
        panel.beginSheetModal(for: window) { answer in
            let urls = (panel as? NSOpenPanel)?.urls ?? [panel.url].compactMap { $0 }
            reply(answer == .OK ? urls.map(self.hand) : [])
        }
        #endif
    }
}

func png(_ data: Data) throws -> Data {
    let turned = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary // full size, turned the way the camera was held
    let out = NSMutableData()
    guard let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateThumbnailAtIndex(source, 0, turned),
          let target = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil) else { throw Failure("unknown image format") }
    CGImageDestinationAddImage(target, image, nil)
    guard CGImageDestinationFinalize(target) else { throw Failure("unknown image format") }
    return out as Data
}

// Letters as outlines, 100 pixels tall, y down. Right-to-left text starts at x = 0 and grows to the left.
func outline(_ s: String, font family: String, bold: Bool) throws -> [[String: Any]] {
    if s.utf16.count > 2000 { throw Failure("The text is too long.") }
    let first = s.unicodeScalars.first { $0.properties.isAlphabetic }?.value ?? 0
    let rtl = (0x590...0x8FF).contains(first) || (0xFB1D...0xFEFF).contains(first)
    let font = NSFontManager.shared.font(withFamily: family, traits: bold ? .boldFontMask : [], weight: bold ? 9 : 5, size: 100)
        ?? NSFontManager.shared.font(withFamily: family, traits: [], weight: 5, size: 100) ?? .systemFont(ofSize: 100, weight: bold ? .bold : .regular)
    let style = NSMutableParagraphStyle()
    style.baseWritingDirection = rtl ? .rightToLeft : .leftToRight
    let all = CGMutablePath()
    var top: CGFloat = 0
    for part in s.components(separatedBy: .newlines) {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: part.isEmpty ? " " : part, attributes: [.font: font, .paragraphStyle: style]))
        var up: CGFloat = 0, down: CGFloat = 0, gap: CGFloat = 0
        let width = CTLineGetTypographicBounds(line, &up, &down, &gap)
        for run in CTLineGetGlyphRuns(line) as! [CTRun] {
            let used = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName] as! CTFont, n = CTRunGetGlyphCount(run) // another font where this one lacks the letters
            var glyphs = [CGGlyph](repeating: 0, count: n), at = [CGPoint](repeating: .zero, count: n)
            CTRunGetGlyphs(run, CFRange(), &glyphs)
            CTRunGetPositions(run, CFRange(), &at)
            for (g, p) in zip(glyphs, at) {
                var flip = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: p.x - (rtl ? CGFloat(width) : 0), ty: top + up - p.y)
                if let shape = CTFontCreatePathForGlyph(used, g, &flip) { all.addPath(shape) }
            }
        }
        top += up + down + gap
    }
    // Normalized: joined Arabic letters overlap, and the overlap must not become a hole.
    var loops: [(start: [Double], segs: [[Double]])] = [], last = CGPoint.zero
    func flat(_ p: CGPoint...) -> [Double] { p.flatMap { [Double($0.x), Double($0.y)] }.map { ($0 * 1e4).rounded() / 1e4 } }
    all.normalized(using: .winding).applyWithBlock { e in
        let p = e.pointee.points
        switch e.pointee.type {
        case .moveToPoint: loops.append((flat(p[0]), [])); last = p[0]
        case .addLineToPoint: loops[loops.count - 1].segs.append(flat(p[0])); last = p[0]
        case .addQuadCurveToPoint:
            func third(_ a: CGPoint) -> CGPoint { CGPoint(x: a.x + (p[0].x - a.x) * 2 / 3, y: a.y + (p[0].y - a.y) * 2 / 3) }
            loops[loops.count - 1].segs.append(flat(third(last), third(p[1]), p[1])); last = p[1]
        case .addCurveToPoint: loops[loops.count - 1].segs.append(flat(p[0], p[1], p[2])); last = p[2]
        default: break
        }
    }
    return loops.filter { !$0.segs.isEmpty }.map { ["start": $0.start, "segs": $0.segs] }
}

let delegate = App()
NSApplication.shared.delegate = delegate
NSApp.setActivationPolicy(.regular)
NSApp.run()
