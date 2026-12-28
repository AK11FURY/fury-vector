// Only in the test build: test.mjs sends one JSON line per request and reads one per answer.
#if TEST
import AppKit
import WebKit

let testFolder = URL(fileURLWithPath: ProcessInfo.processInfo.environment["FURY_TEST_DIR"]!)
func testAnswer(_ panel: NSSavePanel) -> [URL] {
    guard let open = panel as? NSOpenPanel else { return [testFolder.appendingPathComponent(panel.nameFieldStringValue)] }
    return open.canChooseDirectories && !open.canChooseFiles ? [testFolder] : [testFolder.appendingPathComponent("pick.tiff")]
}

func say(_ id: Any, _ key: String, _ value: Any) {
    let data = (try? JSONSerialization.data(withJSONObject: ["id": id, key: value])) ?? Data("{\"id\":\(id),\"error\":\"not JSON\"}".utf8)
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}

var serving = false
func serveTests(_ app: App) {
    say(0, "value", "ready")
    if serving { return } // the page was only loaded again
    serving = true
    Thread.detachNewThread {
        while let line = readLine() {
            let ask = try! JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any], id = ask["id"]!
            DispatchQueue.main.async {
                if let js = ask["js"] as? String {
                    app.web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
                        switch r {
                        case .success(let v): say(id, "value", v ?? NSNull())
                        case .failure(let e): say(id, "error", (e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? "\(e)")
                        }
                    }
                } else if let path = ask["shot"] as? String {
                    app.web.takeSnapshot(with: nil) { image, e in
                        try? NSBitmapImageRep(data: image!.tiffRepresentation!)!.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
                        say(id, "value", e == nil)
                    }
                } else if let path = ask["open"] as? String {
                    app.application(NSApp, open: [URL(fileURLWithPath: path)])
                    say(id, "value", true)
                } else if let key = ask["command"] as? String { // a real Command key press
                    for type in [NSEvent.EventType.keyDown, .keyUp] {
                        NSApp.sendEvent(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: .command, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: app.window.windowNumber, context: nil,
                                                         characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: UInt16(ask["code"] as! Int))!)
                    }
                    say(id, "value", true)
                }
            }
        }
        exit(0)
    }
}
#endif
