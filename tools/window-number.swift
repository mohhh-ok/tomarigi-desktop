// Prints the window number of the on-screen window of process <pid> whose title contains <text> (macOS), for
// `screencapture -l`. Used by report-app-shot.sh. Usage: swift tools/window-number.swift <pid> <text>
import CoreGraphics
import Foundation

let args = CommandLine.arguments
guard args.count == 3, let pid = Int(args[1]) else {
  FileHandle.standardError.write("usage: window-number.swift <pid> <title text>\n".data(using: .utf8)!)
  exit(2)
}
let text = args[2]
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
for w in list {
  guard (w[kCGWindowOwnerPID as String] as? Int) == pid else { continue }
  // The title needs the screen recording permission; without it, the largest window of the process is taken below
  let name = w[kCGWindowName as String] as? String ?? ""
  if name.contains(text), let n = w[kCGWindowNumber as String] as? Int {
    print(n)
    exit(0)
  }
}
let own = list.filter { ($0[kCGWindowOwnerPID as String] as? Int) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }
let area = { (w: [String: Any]) -> Double in
  let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
  return (b["Width"] ?? 0) * (b["Height"] ?? 0)
}
if let biggest = own.max(by: { area($0) < area($1) }), let n = biggest[kCGWindowNumber as String] as? Int {
  print(n)
  exit(0)
}
exit(1)
