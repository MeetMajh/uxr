import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Foundation
import Darwin

struct LocalApplication: Codable {
    let applicationId: String
    let name: String
    let publisher: String
    let version: String
    let source: String
    let launchKind: String
    let launchTarget: String
    let bundleIdentifier: String
}

struct WindowRecord {
    let windowId: UInt32
    let processId: pid_t
    let bounds: CGRect
    let title: String
}

func stableId(bundleId: String, path: String) -> String {
    let digest = SHA256.hash(data: Data("\(bundleId)\0\(path)".utf8))
    return "macapp_" + digest.map { String(format: "%02x", $0) }.joined().prefix(24)
}

func applicationRoots() -> [URL] {
    let home = FileManager.default.homeDirectoryForCurrentUser
    return [
        URL(fileURLWithPath: "/Applications", isDirectory: true),
        URL(fileURLWithPath: "/System/Applications", isDirectory: true),
        URL(fileURLWithPath: "/System/Applications/Utilities", isDirectory: true),
        home.appendingPathComponent("Applications", isDirectory: true)
    ]
}

func discoverApplications() -> [LocalApplication] {
    var found: [String: LocalApplication] = [:]
    let fm = FileManager.default
    for root in applicationRoots() where fm.fileExists(atPath: root.path) {
        guard let enumerator = fm.enumerator(at: root,
                                             includingPropertiesForKeys: [.isDirectoryKey, .isPackageKey],
                                             options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { continue }
        for case let url as URL in enumerator {
            guard url.pathExtension.lowercased() == "app" else { continue }
            let standardized = url.standardizedFileURL
            guard let bundle = Bundle(url: standardized),
                  let bundleId = bundle.bundleIdentifier, !bundleId.isEmpty,
                  let info = bundle.infoDictionary else { continue }
            let displayName = (info["CFBundleDisplayName"] as? String)
                ?? (info["CFBundleName"] as? String)
                ?? standardized.deletingPathExtension().lastPathComponent
            if displayName.isEmpty || displayName.count > 120 { continue }
            // Do not run or upload paths from metadata. The app bundle path stays local
            // and is returned only to the trusted main process over stdout.
            let publisher = (info["NSHumanReadableCopyright"] as? String)
                ?? (info["CFBundleIdentifier"] as? String)
                ?? ""
            let version = (info["CFBundleShortVersionString"] as? String)
                ?? (info["CFBundleVersion"] as? String)
                ?? ""
            let id = stableId(bundleId: bundleId, path: standardized.path)
            found[id] = LocalApplication(
                applicationId: id,
                name: String(displayName.prefix(120)),
                publisher: String(publisher.prefix(160)),
                version: String(version.prefix(60)),
                source: standardized.path.hasPrefix("/System/Applications/") ? "system-applications" : "applications-directory",
                launchKind: "appbundle",
                launchTarget: standardized.path,
                bundleIdentifier: String(bundleId.prefix(255))
            )
        }
    }
    return found.values.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }.prefix(500).map { $0 }
}

func launchApplication(_ applicationId: String) -> Int32 {
    guard let app = discoverApplications().first(where: { $0.applicationId == applicationId }),
          app.launchKind == "appbundle",
          app.launchTarget.hasSuffix(".app"),
          FileManager.default.fileExists(atPath: app.launchTarget) else {
        fputs("UXR_MAC_ERROR Approved application is no longer installed or its identity changed.\n", stderr)
        return 3
    }
    let semaphore = DispatchSemaphore(value: 0)
    var launchError: Error?
    NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: app.launchTarget),
                                       configuration: NSWorkspace.OpenConfiguration()) { _, error in
        launchError = error
        semaphore.signal()
    }
    if semaphore.wait(timeout: .now() + 20) == .timedOut {
        fputs("UXR_MAC_ERROR Application launch timed out.\n", stderr)
        return 4
    }
    if let launchError {
        fputs("UXR_MAC_ERROR \(launchError.localizedDescription)\n", stderr)
        return 5
    }
    print("UXR_MAC_LAUNCHED")
    return 0
}

func windowRecord(_ windowId: UInt32) -> WindowRecord? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    for row in rows {
        guard (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowId,
              let pidNumber = row[kCGWindowOwnerPID as String] as? NSNumber,
              let boundsDictionary = row[kCGWindowBounds as String] as? NSDictionary,
              let bounds = CGRect(dictionaryRepresentation: boundsDictionary as CFDictionary) else { continue }
        let title = (row[kCGWindowName as String] as? String) ?? ""
        return WindowRecord(windowId: windowId, processId: pidNumber.int32Value, bounds: bounds, title: title)
    }
    return nil
}

func keyCode(_ code: String) -> CGKeyCode? {
    let map: [String: CGKeyCode] = [
        "KeyA":0,"KeyS":1,"KeyD":2,"KeyF":3,"KeyH":4,"KeyG":5,"KeyZ":6,"KeyX":7,"KeyC":8,"KeyV":9,"KeyB":11,
        "KeyQ":12,"KeyW":13,"KeyE":14,"KeyR":15,"KeyY":16,"KeyT":17,"Digit1":18,"Digit2":19,"Digit3":20,"Digit4":21,
        "Digit6":22,"Digit5":23,"Equal":24,"Digit9":25,"Digit7":26,"Minus":27,"Digit8":28,"Digit0":29,"BracketRight":30,
        "KeyO":31,"KeyU":32,"BracketLeft":33,"KeyI":34,"KeyP":35,"Enter":36,"KeyL":37,"KeyJ":38,"Quote":39,"KeyK":40,
        "Semicolon":41,"Backslash":42,"Comma":43,"Slash":44,"KeyN":45,"KeyM":46,"Period":47,"Tab":48,"Space":49,
        "Backquote":50,"Backspace":51,"Escape":53,"ShiftLeft":56,"CapsLock":57,"ControlLeft":59,
        "ShiftRight":60,"ControlRight":62,"F5":96,"F6":97,"F7":98,"F3":99,"F8":100,
        "F9":101,"F11":103,"F13":105,"F14":107,"F10":109,"F12":111,"F4":118,"F2":120,"F1":122,"ArrowLeft":123,
        "ArrowRight":124,"ArrowDown":125,"ArrowUp":126,"Delete":117,"Home":115,"End":119,"PageUp":116,"PageDown":121
    ]
    return map[code]
}

final class InputAgent {
    private let target: WindowRecord
    private var pressedKeys = Set<CGKeyCode>()
    private var mouseButtons = 0
    private var inputBuffer = Data()
    private var timer: DispatchSourceTimer?

    init(target: WindowRecord) { self.target = target }

    func start() -> Int32 {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        guard AXIsProcessTrustedWithOptions(options) else {
            fputs("UXR_MAC_ERROR Accessibility permission is required. Enable UXR Device Bridge under System Settings > Privacy & Security > Accessibility, then restart it.\n", stderr)
            return 10
        }
        guard target.bounds.width > 0, target.bounds.height > 0 else {
            fputs("UXR_MAC_ERROR The selected application window has no usable bounds.\n", stderr)
            return 11
        }
        print("UXR_INPUT_READY")
        fflush(stdout)

        FileHandle.standardInput.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                DispatchQueue.main.async { self?.releaseAll(); exit(0) }
                return
            }
            DispatchQueue.main.async { self?.consume(data) }
        }
        let watchdog = DispatchSource.makeTimerSource(queue: .main)
        watchdog.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
        watchdog.setEventHandler { [weak self] in
            guard let self else { return }
            if !self.targetIsForeground() { self.releaseAll() }
        }
        watchdog.resume()
        timer = watchdog
        dispatchMain()
        return 0
    }

    private func targetIsForeground() -> Bool {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processId,
              let current = windowRecord(target.windowId), current.processId == target.processId,
              let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return false }
        // Require the selected window to be the frontmost normal-level window
        // owned by the frontmost app, not merely another window in that process.
        let frontmostAppWindow = rows.first { row in
            let owner = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
            let layer = (row[kCGWindowLayer as String] as? NSNumber)?.intValue
            return owner == target.processId && layer == 0
        }
        return (frontmostAppWindow?[kCGWindowNumber as String] as? NSNumber)?.uint32Value == target.windowId
    }

    private func consume(_ data: Data) {
        inputBuffer.append(data)
        if inputBuffer.count > 64 * 1024 { inputBuffer.removeAll(keepingCapacity: true); releaseAll(); return }
        while let newline = inputBuffer.firstIndex(of: 10) {
            let line = inputBuffer[..<newline]
            inputBuffer.removeSubrange(...newline)
            guard line.count <= 4096,
                  let json = try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any],
                  let type = json["type"] as? String else { continue }
            if type == "release" { releaseAll(); continue }
            guard targetIsForeground() else { releaseAll(); continue }
            switch type {
            case "desktop_key": handleKey(json)
            case "pointer": handlePointer(json)
            case "wheel": handleWheel(json)
            default: break
            }
        }
    }

    private func number(_ json: [String: Any], _ key: String) -> Double { (json[key] as? NSNumber)?.doubleValue ?? 0 }
    private func flag(_ json: [String: Any], _ key: String) -> Bool { (json[key] as? Bool) ?? false }

    private func handleKey(_ json: [String: Any]) {
        guard let code = json["code"] as? String, let key = keyCode(code), code != "F4" else { return }
        let down = flag(json, "pressed")
        // Never synthesize the Command modifier or any Command chord. Also
        // block common Control/clipboard/system navigation shortcuts.
        if flag(json, "meta") { return }
        if flag(json, "ctrl") && ["KeyC", "KeyX", "KeyV", "KeyQ", "KeyW", "KeyH", "Tab", "Space"].contains(code) { return }
        let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down)
        event?.post(tap: .cghidEventTap)
        if down { pressedKeys.insert(key) } else { pressedKeys.remove(key) }
    }

    private func point(_ x: Double, _ y: Double) -> CGPoint {
        CGPoint(x: target.bounds.origin.x + target.bounds.width * min(1, max(0, x)),
                y: target.bounds.origin.y + target.bounds.height * min(1, max(0, y)))
    }

    private func mouseEvent(_ type: CGEventType, _ button: CGMouseButton, _ position: CGPoint) {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: position, mouseButton: button)?.post(tap: .cghidEventTap)
    }

    private func handlePointer(_ json: [String: Any]) {
        let location = point(number(json, "x"), number(json, "y"))
        let next = min(7, max(0, Int(number(json, "buttons"))))
        mouseEvent(.mouseMoved, .left, location)
        let changed = mouseButtons ^ next
        if changed & 1 != 0 { mouseEvent((next & 1) != 0 ? .leftMouseDown : .leftMouseUp, .left, location) }
        if changed & 2 != 0 { mouseEvent((next & 2) != 0 ? .rightMouseDown : .rightMouseUp, .right, location) }
        if changed & 4 != 0 { mouseEvent((next & 4) != 0 ? .otherMouseDown : .otherMouseUp, .center, location) }
        mouseButtons = next
    }

    private func handleWheel(_ json: [String: Any]) {
        let dy = Int32(min(1200, max(-1200, number(json, "deltaY"))))
        let dx = Int32(min(1200, max(-1200, number(json, "deltaX"))))
        guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) else { return }
        event.location = point(number(json, "x"), number(json, "y"))
        event.post(tap: .cghidEventTap)
    }

    private func releaseAll() {
        for key in pressedKeys {
            CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: false)?.post(tap: .cghidEventTap)
        }
        pressedKeys.removeAll()
        let location = point(0.5, 0.5)
        if mouseButtons & 1 != 0 { mouseEvent(.leftMouseUp, .left, location) }
        if mouseButtons & 2 != 0 { mouseEvent(.rightMouseUp, .right, location) }
        if mouseButtons & 4 != 0 { mouseEvent(.otherMouseUp, .center, location) }
        mouseButtons = 0
    }
}

func main() -> Int32 {
    let args = Array(CommandLine.arguments.dropFirst())
    if args.first == "--permissions" {
        // Accessibility is checked for this helper process. Screen Recording
        // consent is checked by Electron, the process that calls getDisplayMedia.
        let result: [String: Any] = ["accessibility": AXIsProcessTrusted()]
        if let data = try? JSONSerialization.data(withJSONObject: result),
           let text = String(data: data, encoding: .utf8) { print(text) }
        return 0
    }
    if args.first == "--request-accessibility" {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        let trusted = AXIsProcessTrustedWithOptions(options)
        print("{\"accessibility\":\(trusted)}")
        return 0
    }
    if args.first == "--inventory" {
        let apps = discoverApplications()
        guard let data = try? JSONEncoder().encode(apps) else { return 2 }
        print(String(data: data, encoding: .utf8) ?? "[]")
        return 0
    }
    if args.first == "--launch", args.count >= 2 { return launchApplication(args[1]) }
    if args.first == "--window-pid", args.count >= 2, let id = UInt32(args[1]), let row = windowRecord(id) {
        if let data = try? JSONSerialization.data(withJSONObject: ["pid": row.processId, "windowId": row.windowId, "title": row.title]), let text = String(data: data, encoding: .utf8) { print(text) }
        return 0
    }
    if args.first == "--input", args.count >= 2, args[1] == "--window-id", args.count >= 3, let id = UInt32(args[2]), let row = windowRecord(id) {
        return InputAgent(target: row).start()
    }
    fputs("UXR_MAC_ERROR Unknown command or invalid argument.\n", stderr)
    return 2
}

exit(main())
