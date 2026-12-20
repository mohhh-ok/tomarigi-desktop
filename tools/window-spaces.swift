// Prints the windows of process <pid> (macOS): number, layer, whether it is on screen in the Space in view, bounds and
// title, then the app in front. Used to see where a report window shows (R17, R21) without computer use, which takes
// the screen. Usage: swift tools/window-spaces.swift <pid> [order]
// With "order" it then prints the on-screen windows of the Space in view from front to back (layer, owner, bounds),
// marking <pid>'s, to see whether a report window stays above another app's window that was pressed
import AppKit
import CoreGraphics
import Foundation

let args = CommandLine.arguments
guard args.count == 2 || (args.count == 3 && args[2] == "order"), let pid = Int(args[1]) else {
  FileHandle.standardError.write("usage: window-spaces.swift <pid> [order]\n".data(using: .utf8)!)
  exit(2)
}
defer {
  if args.count == 3 {
    // onScreenOnly lists the windows front to back
    let shown = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var place = 0
    for w in shown {
      let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
      let layer = w[kCGWindowLayer as String] as? Int ?? 0
      // Menu bar, Dock and status items sit on high layers; the order that matters is among the app windows
      if (b["Width"] ?? 0) < 120 || (b["Height"] ?? 0) < 120 || layer > 100 { continue }
      place += 1
      let owner = w[kCGWindowOwnerName as String] as? String ?? "?"
      let mine = (w[kCGWindowOwnerPID as String] as? Int) == pid ? " <-" : ""
      print("order \(place) layer=\(layer) \(owner) window \(w[kCGWindowNumber as String] as? Int ?? 0) x=\(Int(b["X"] ?? 0)) y=\(Int(b["Y"] ?? 0)) w=\(Int(b["Width"] ?? 0)) h=\(Int(b["Height"] ?? 0))\(mine)")
    }
  }
}
let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
for w in all where (w[kCGWindowOwnerPID as String] as? Int) == pid {
  let n = w[kCGWindowNumber as String] as? Int ?? 0
  let layer = w[kCGWindowLayer as String] as? Int ?? 0
  let onScreen = w[kCGWindowIsOnscreen as String] as? Bool ?? false
  let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
  let name = w[kCGWindowName as String] as? String ?? ""
  // Tiny and layer-less windows are the app's own helpers (menus, the status item), not report windows
  if (b["Width"] ?? 0) < 50 { continue }
  print("window \(n) layer=\(layer) onscreen=\(onScreen) x=\(Int(b["X"] ?? 0)) y=\(Int(b["Y"] ?? 0)) w=\(Int(b["Width"] ?? 0)) h=\(Int(b["Height"] ?? 0)) title=\(name)")
}
let front = NSWorkspace.shared.frontmostApplication
print("front \(front?.bundleIdentifier ?? "?") pid=\(front?.processIdentifier ?? 0)")
