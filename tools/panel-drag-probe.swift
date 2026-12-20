// Shows windows made the ways a report window can be made on macOS, to tell which step stops a window from being
// dragged by its title bar or keeps it above other apps' windows (docs/design/reports.md "Opening by itself"):
//   1 an ordinary titled window
//   2 a titled window whose class is changed to an NSPanel subclass afterwards (what tauri-nspanel's to_panel does)
//   3 the same, with NonactivatingPanel added afterwards (R17's report panel)
//   4 an NSPanel made with NonactivatingPanel from the start
//   5 3, and a press on it takes NonactivatingPanel off at once (what the app's press handling did, window_front.rs)
//   6 3, and a press on it activates the app at once
//   7 3, with the window server told to prevent activation (`_setPreventsActivation:`, what tauri-nspanel's
//     set_style_mask does after the flag)
//   8 3, with FullScreenAuxiliary added to its collection behaviour (show_without_keys)
//   9 7 and 8 together, built hidden and shown by orderFrontRegardless (R17's panel as the app makes it)
//   10 9, with FullSizeContentView and a web view filling the window under its title bar (as Tauri's window is)
//   11 1, with FullSizeContentView and a web view filling the window (the ordinary report window)
//   12 10, and a press on it does what the app's press handling did: NonactivatingPanel off, the window server told
//      again (`_setPreventsActivation:` false) and the app activated, all while the button is held
//   13 10, with the same done at the release instead
// Each window's title is its number. Every second it prints each window's frame, level and whether it is visible, so a
// drag or another app's click can be checked from the output. Quits after <seconds> (default 120).
// kill -USR1 brings every window back as a press on the line does.
// Usage: [PROBE_ORIGIN=x,y] [PROBE_POLICY=accessory] [PROBE_ON_OTHER=orderout|orderback|lower|noaux] swift tools/panel-drag-probe.swift [seconds] [only]   (only: numbers split by commas, e.g. 2,3)
import AppKit
import WebKit

final class Sub: NSPanel {}
let probes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]

let args = CommandLine.arguments
let seconds = args.count > 1 ? Double(args[1]) ?? 120 : 120
let only = args.count > 2 ? Set(args[2].split(separator: ",").compactMap { Int($0) }) : Set(probes)

let app = NSApplication.shared
// PROBE_POLICY=accessory runs it as the app runs in floating mode (no Dock icon)
app.setActivationPolicy(ProcessInfo.processInfo.environment["PROBE_POLICY"] == "accessory" ? .accessory : .regular)
let mask: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
var windows: [(Int, NSWindow)] = []

// PROBE_ORIGIN="x,y" (screen points, bottom-left origin) moves the windows, e.g. onto another display
let origin = (ProcessInfo.processInfo.environment["PROBE_ORIGIN"] ?? "120,200").split(separator: ",").compactMap { Double($0) }

func make(_ n: Int) -> NSWindow {
  let rect = NSRect(x: (origin.first ?? 120) + Double(n * 60), y: (origin.last ?? 200) + Double(n * 60), width: 420, height: 260)
  switch n {
  case 4:
    return NSPanel(contentRect: rect, styleMask: mask.union(.nonactivatingPanel), backing: .buffered, defer: false)
  default:
    let w = NSWindow(contentRect: rect, styleMask: mask, backing: .buffered, defer: false)
    if n >= 10 {
      w.styleMask.insert(.fullSizeContentView)
      let web = WKWebView(frame: w.contentView!.bounds)
      web.autoresizingMask = [.width, .height]
      web.loadHTMLString("<body style='background:#18181e;color:#ccc'>probe \(n)</body>", baseURL: nil)
      w.contentView!.addSubview(web)
    }
    if n == 11 { return w }
    if n >= 2 { object_setClass(w, Sub.self) }
    if n >= 3 { w.styleMask.insert(.nonactivatingPanel) }
    if n == 7 || n == 9 || n >= 10 {
      let sel = NSSelectorFromString("_setPreventsActivation:")
      if w.responds(to: sel) {
        typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(w.method(for: sel), to: Set.self)(w, sel, true)
      } else {
        print("probe \(n): no _setPreventsActivation:")
      }
    }
    if n == 8 || n == 9 || n >= 10 { w.collectionBehavior.insert(.fullScreenAuxiliary) }
    return w
  }
}

func preventsActivation(_ w: NSWindow, _ value: Bool) {
  let sel = NSSelectorFromString("_setPreventsActivation:")
  guard w.responds(to: sel) else { return }
  typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void
  unsafeBitCast(w.method(for: sel), to: Set.self)(w, sel, value)
}

/// What the app's press handling does to a panel pressed while the app is inactive (window_front.rs make_activating
/// through tauri-nspanel's set_style_mask, then activate_app)
func activatePanel(_ w: NSWindow) {
  guard w.styleMask.contains(.nonactivatingPanel) else { return }
  w.styleMask.remove(.nonactivatingPanel)
  preventsActivation(w, false)
  app.activate(ignoringOtherApps: true)
}

NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp]) { ev in
  guard let w = ev.window, let n = windows.first(where: { $0.1 === w })?.0 else { return ev }
  let down = ev.type == .leftMouseDown
  if down && n == 5 && w.styleMask.contains(.nonactivatingPanel) { w.styleMask.remove(.nonactivatingPanel) }
  if down && n == 6 { app.activate(ignoringOtherApps: true) }
  if (down && n == 12) || (!down && n == 13) { activatePanel(w) }
  print("\(down ? "pressed" : "released") probe \(n) origin=\(w.frame.origin)")
  return ev
}

for n in probes where only.contains(n) {
  let w = make(n)
  w.title = "probe \(n)"
  w.isReleasedWhenClosed = false
  if let p = w as? NSPanel { p.hidesOnDeactivate = false }
  w.orderFrontRegardless()
  windows.append((n, w))
}

func report() {
  for (n, w) in windows {
    let f = w.frame
    print("probe \(n) x=\(Int(f.minX)) y=\(Int(f.minY)) level=\(w.level.rawValue) movable=\(w.isMovable) visible=\(w.isVisible) key=\(w.isKeyWindow) class=\(type(of: w))")
  }
  let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "?"
  print("front \(front)")
  fflush(stdout)
}

// PROBE_ON_OTHER=<what>: done to every window when another app comes in front, to find a way for a window on a
// full-screen app's Space to go behind that app's window once it is pressed (R17; there the full-screen window stays
// under every other window). orderout: ordered out; orderback: orderBack; lower: level -1 (back to 0 when this app
// comes in front); noaux: FullScreenAuxiliary taken off
let onOther = ProcessInfo.processInfo.environment["PROBE_ON_OTHER"] ?? ""
func onOtherApp(_ own: Bool, _ why: String) {
  for (n, w) in windows {
    switch (onOther, own) {
    case ("orderout", false): w.orderOut(nil)
    case ("orderback", false): w.orderBack(nil)
    case ("lower", false): w.level = NSWindow.Level(rawValue: -1)
    case ("lower", true): w.level = .normal
    case ("noaux", false): w.collectionBehavior.remove(.fullScreenAuxiliary)
    default: continue
    }
    print("probe \(n): \(onOther) (\(why)) onActiveSpace=\(w.isOnActiveSpace)")
  }
}
NSWorkspace.shared.notificationCenter.addObserver(
  forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { note in
  let other = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
  let own = other == ProcessInfo.processInfo.processIdentifier
  onOtherApp(own, own ? "this app in front" : "another app in front")
}
// A press in another app's window while that app is already in front activates nothing (a full-screen app under a
// window this app showed without activating): a global monitor sees it
NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown]) { _ in onOtherApp(false, "pressed in another app") }

// PROBE_SPACE=restore: when the Space in view changes, a lowered window now on it goes back to the normal level and
// behind the windows there (orderBack), as when its full-screen app leaves full screen or closes its window
if ProcessInfo.processInfo.environment["PROBE_SPACE"] == "restore" {
  NSWorkspace.shared.notificationCenter.addObserver(
    forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main
  ) { _ in
    for (n, w) in windows { print("probe \(n): Space changed, onActiveSpace=\(w.isOnActiveSpace) level=\(w.level.rawValue)") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
      for (n, w) in windows where w.level.rawValue < 0 && w.isOnActiveSpace {
        w.level = .normal
        w.orderBack(nil)
        print("probe \(n): 500 ms after the Space changed, level back and ordered back")
      }
    }
  }
}

// kill -USR1 <pid>: what a press on the report's line does in floating mode (window_front::focus): the app activated,
// then each window back to the normal level, shown and made key
signal(SIGUSR1, SIG_IGN)
let bringBack = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
// PROBE_BACK=join|move: a window not on the Space in view first gets canJoinAllSpaces or moveToActiveSpace (taken off
// 500 ms later), so it is brought to the Space in view instead of taking the user to its own
let back = ProcessInfo.processInfo.environment["PROBE_BACK"] ?? ""
bringBack.setEventHandler {
  var added: [(NSWindow, NSWindow.CollectionBehavior)] = []
  for (_, w) in windows where !w.isOnActiveSpace {
    let b: NSWindow.CollectionBehavior? = back == "join" ? .canJoinAllSpaces : back == "move" ? .moveToActiveSpace : nil
    if let b { w.collectionBehavior.insert(b); added.append((w, b)) }
  }
  app.activate(ignoringOtherApps: true)
  for (n, w) in windows {
    w.level = .normal
    w.makeKeyAndOrderFront(nil)
    print("probe \(n): brought back (\(back)) onActiveSpace=\(w.isOnActiveSpace)")
  }
  DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
    for (w, b) in added { w.collectionBehavior.remove(b) }
  }
}
bringBack.resume()

Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in report() }
Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { _ in exit(0) }
report()
app.run()
