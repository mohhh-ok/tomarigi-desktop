// Prints the windows of process <pid> (macOS): number, layer, whether it is on screen in the Space in view, bounds and
// title, then the app in front. Used to see where a report window shows (R17, R21) without computer use, which takes
// the screen. Usage: swift tools/window-spaces.swift <pid>
import AppKit
import CoreGraphics
import Foundation

let args = CommandLine.arguments
guard args.count == 2, let pid = Int(args[1]) else {
  FileHandle.standardError.write("usage: window-spaces.swift <pid>\n".data(using: .utf8)!)
  exit(2)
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
