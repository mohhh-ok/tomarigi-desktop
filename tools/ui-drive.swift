// Sends real mouse events to the window server (macOS), so a check can press, drag and click windows without
// computer use and its per-session app approval. Coordinates are global points with the origin at the top left
// of the main display, the same space as the bounds tools/window-spaces.swift prints.
// The process that runs it needs the Accessibility permission (on macOS 27.0-27.2 "Device Control and Data Access").
//
//   swift tools/ui-drive.swift trust            (asks macOS to list it for the permission)
//   swift tools/ui-drive.swift pos              (prints where the pointer is)
//   swift tools/ui-drive.swift move <x> <y>
//   swift tools/ui-drive.swift click <x> <y>
//   swift tools/ui-drive.swift drag <x1> <y1> <x2> <y2> [steps]
//   swift tools/ui-drive.swift key <keycode> [cmd+shift+alt+ctrl]   (any of them, joined by +; prints the app in front)
//   swift tools/ui-drive.swift front [bundle id]   (brings that app to the front, then prints the app in front)
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

func printFront() {
    let app = NSWorkspace.shared.frontmostApplication
    print("front=\(app?.bundleIdentifier ?? "-") pid=\(app?.processIdentifier ?? 0)")
}

func post(_ type: CGEventType, _ x: Double, _ y: Double) {
    let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)
    e?.post(tap: .cghidEventTap)
}

let a = CommandLine.arguments
guard a.count >= 2 else {
    FileHandle.standardError.write("usage: click x y | drag x1 y1 x2 y2 [steps] | key code [cmd+shift+alt+ctrl] | front [bundle id]\n".data(using: .utf8)!)
    exit(2)
}
let n = a.dropFirst(2).compactMap { Double($0) }

if !AXIsProcessTrusted() {
    FileHandle.standardError.write("ui-drive: this process is not trusted for Accessibility; events will be dropped\n".data(using: .utf8)!)
}

switch a[1] {
case "trust":
    // Puts the app on the permission's list (turned off) and has macOS ask the user to turn it on
    let asked = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue(): true] as CFDictionary)
    print(asked ? "trusted" : "not trusted yet: turn it on in System Settings")
case "pos":
    let p = CGEvent(source: nil)?.location ?? .zero
    print("x=\(Int(p.x)) y=\(Int(p.y))")
case "move" where n.count >= 2:
    post(.mouseMoved, n[0], n[1])
case "click" where n.count >= 2:
    post(.mouseMoved, n[0], n[1])
    usleep(100_000)
    post(.leftMouseDown, n[0], n[1])
    usleep(80_000)
    post(.leftMouseUp, n[0], n[1])
case "drag" where n.count >= 4:
    let steps = n.count >= 5 ? Int(n[4]) : 12
    post(.mouseMoved, n[0], n[1])
    usleep(150_000)
    post(.leftMouseDown, n[0], n[1])
    usleep(250_000)
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        post(.leftMouseDragged, n[0] + (n[2] - n[0]) * t, n[1] + (n[3] - n[1]) * t)
        usleep(30_000)
    }
    usleep(250_000)
    post(.leftMouseUp, n[2], n[3])
case "front":
    if a.count >= 3 {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: a[2]).first else {
            FileHandle.standardError.write("ui-drive: no running app \(a[2])\n".data(using: .utf8)!)
            exit(1)
        }
        app.activate()
        usleep(300_000)
    }
    printFront()
case "key" where n.count >= 1:
    var flags: CGEventFlags = []
    for word in (a.count >= 4 ? a[3] : "").split(separator: "+") {
        switch word {
        case "cmd": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "opt": flags.insert(.maskAlternate)
        case "ctrl": flags.insert(.maskControl)
        default:
            FileHandle.standardError.write("ui-drive: unknown modifier \(word)\n".data(using: .utf8)!)
            exit(2)
        }
    }
    let code = CGKeyCode(n[0])
    let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
    down?.flags = flags
    up?.flags = flags
    down?.post(tap: .cghidEventTap)
    usleep(50_000)
    up?.post(tap: .cghidEventTap)
    // Which app the key went to: a key reaches the app in front, and the run that opened this app may have changed it
    printFront()
default:
    FileHandle.standardError.write("ui-drive: bad arguments\n".data(using: .utf8)!)
    exit(2)
}
usleep(300_000)
