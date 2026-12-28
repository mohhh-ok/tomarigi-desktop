// Whose a press or a key would be (macOS): tools/ui-drive-build.sh asks this right before it sends one, and sends nothing
// when it isn't the process the caller named. Reads the window list only, so it needs no permission, and it is apart
// from ui-drive.swift, which can't be built again without its permission being given again.
//
//   ui-target point <pid> <x> <y> [<x2> <y2>]   0 when the window on top at each point is <pid>'s
//   ui-target key <pid>                         0 when <pid> has a menu open, or is the app in front with no menu open
//   ui-target bar <x> <y>                       0 when the point is on the menu bar and no menu is open
//   ui-target menu <pid>                        0 when <pid> has a menu open
//   ui-target above                             the windows above the apps' own, menus among them, one a line
// Otherwise 1, with what is there on stderr
import AppKit
import CoreGraphics
import Foundation

struct Window {
  let number: Int, owner: String, pid: Int, layer: Int, frame: CGRect
  var line: String {
    "\(layer == menuLayer ? "a menu" : "a window") of \(owner) pid=\(pid) (window \(number), layer \(layer), x=\(Int(frame.minX)) y=\(Int(frame.minY)) w=\(Int(frame.width)) h=\(Int(frame.height)))"
  }
}

let menuLayer = Int(CGWindowLevelForKey(.popUpMenuWindow))
let barLayer = Int(CGWindowLevelForKey(.mainMenuWindow))
let cursorLayer = Int(CGWindowLevelForKey(.cursorWindow))

/// Front to back. The pointer's own picture and windows wholly see-through take no press
func onScreen() -> [Window] {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  return all.compactMap { w in
    guard let bounds = w[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: bounds) else { return nil }
    let layer = w[kCGWindowLayer as String] as? Int ?? 0
    if layer >= cursorLayer || (w[kCGWindowAlpha as String] as? Double ?? 1) == 0 { return nil }
    return Window(
      number: w[kCGWindowNumber as String] as? Int ?? 0, owner: w[kCGWindowOwnerName as String] as? String ?? "?",
      pid: w[kCGWindowOwnerPID as String] as? Int ?? 0, layer: layer, frame: frame)
  }
}

func refuse(_ why: String) -> Never {
  FileHandle.standardError.write("ui-target: \(why)\n".data(using: .utf8)!)
  exit(1)
}

func usage() -> Never {
  FileHandle.standardError.write("usage: point <pid> <x> <y> [<x2> <y2>] | key <pid> | bar <x> <y> | menu <pid> | above\n".data(using: .utf8)!)
  exit(2)
}

let args = Array(CommandLine.arguments.dropFirst())
let n = args.dropFirst().compactMap { Double($0) }
guard let what = args.first, n.count == args.count - 1 else { usage() }
let windows = onScreen()
let menus = windows.filter { $0.layer == menuLayer }

switch what {
case "point" where n.count == 3 || n.count == 5:
  for i in stride(from: 1, to: n.count, by: 2) {
    let at = CGPoint(x: n[i], y: n[i + 1])
    let place = "x=\(Int(at.x)) y=\(Int(at.y))"
    guard let top = windows.first(where: { $0.frame.contains(at) }) else { refuse("no window at \(place)") }
    if top.pid != Int(n[0]) { refuse("\(top.line) is on top at \(place), not one of pid \(Int(n[0]))") }
  }
case "key" where n.count == 1:
  let pid = Int(n[0])
  // An open menu takes the keys whichever app is in front
  if let other = menus.first(where: { $0.pid != pid }) { refuse("\(other.line) is open and would take the key") }
  let front = NSWorkspace.shared.frontmostApplication
  if menus.isEmpty && front.map({ Int($0.processIdentifier) }) != pid {
    refuse("\(front?.bundleIdentifier ?? "no app") pid=\(front?.processIdentifier ?? 0) is in front, not pid \(pid)")
  }
case "bar" where n.count == 2:
  if let open = menus.first { refuse("\(open.line) is already open") }
  let at = CGPoint(x: n[0], y: n[1])
  if !windows.contains(where: { $0.layer == barLayer && $0.frame.contains(at) }) { refuse("x=\(Int(at.x)) y=\(Int(at.y)) isn't on the menu bar") }
case "menu" where n.count == 1:
  if !menus.contains(where: { $0.pid == Int(n[0]) }) { refuse("pid \(Int(n[0])) has no menu open") }
case "above" where n.isEmpty:
  for w in windows where w.layer > 0 { print(w.line) }
default:
  usage()
}
