// Hatobumi's menu bar icon and its menu (docs/design/reports-app.md "The icon and the menu")
use chrono::{DateTime, Datelike, Local, TimeZone, Timelike};
use std::sync::Mutex;
use tauri::image::Image;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

use super::answers::Line;
use crate::reports::Waiting;
use crate::{append_log, reports, settings_window, tray};

const TRAY: &str = "main";
/// Before a report's id, in its item's id
const REPORT: &str = "report:";
const MOST: usize = 10;
const TITLE_MOST: usize = 40;

/// What the menu and the icon show of the waiting reports and of the answers not seen yet
#[derive(Debug, Default, PartialEq, Clone)]
struct Shown {
    heading: String,
    /// The reports' ids and lines, newest first
    lines: Vec<(String, String)>,
    more: Option<String>,
    /// Only until the window has shown them: the dot would otherwise be for nothing in the menu
    answers: Vec<String>,
    answers_heading: &'static str,
    /// One of them hasn't been shown in the window yet
    marked: bool,
}

/// Its first `top` items are the reports'; the ones below them stay
struct ReportsMenu {
    menu: Menu<Wry>,
    shown: Mutex<(Shown, usize)>,
}

fn cut(title: &str) -> String {
    // A line break or a tab would break the menu's line
    let line = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= TITLE_MOST {
        return line;
    }
    format!("{}…", line.chars().take(TITLE_MOST - 1).collect::<String>().trim_end())
}

/// The time alone on the day itself, as in the window's list
fn time_of<Z: TimeZone>(sent: &DateTime<Z>, now: &DateTime<Z>) -> String {
    let clock = format!("{}:{:02}", sent.hour(), sent.minute());
    if sent.date_naive() == now.date_naive() {
        return clock;
    }
    format!("{}/{} {clock}", sent.month(), sent.day())
}

fn answer_line(l: &Line, ja: bool) -> String {
    let what = match (l.state.as_str(), ja) {
        ("closable", true) => "閉じて大丈夫です",
        ("closable", false) => "It can be closed",
        ("not-yet", true) => "まだ閉じられません",
        ("not-yet", false) => "It can't be closed yet",
        (_, true) => "閉じてよいかの返事がまだありません",
        (_, false) => "No answer yet on whether it can be closed",
    };
    format!("• {} — {what}", cut(&l.name)).replace('&', "&&")
}

fn shown_of<Z: TimeZone>(waiting: &[Waiting], answers: &[Line], now: &DateTime<Z>, ja: bool) -> Shown {
    let heading = match (waiting.len(), ja) {
        (0, true) => "届いている報告はありません".into(),
        (0, false) => "No reports waiting".into(),
        (n, true) => format!("報告 {n} 件"),
        (1, false) => "1 report".into(),
        (n, false) => format!("{n} reports"),
    };
    let line = |r: &Waiting| {
        let sent = now.timezone().timestamp_millis_opt(r.sent_at as i64).single();
        let time = sent.map(|s| format!(" · {}", time_of(&s, now))).unwrap_or_default();
        // Which report the icon's dot is for: the line stays after it is read, until it is answered
        let dot = if r.read { "" } else { "• " };
        // A single & marks the next letter as the item's key, and isn't shown
        (r.id.clone(), format!("{dot}{} — {}{time}", cut(&r.title), cut(&r.name)).replace('&', "&&"))
    };
    let left = waiting.len().saturating_sub(MOST);
    Shown {
        heading,
        lines: waiting.iter().take(MOST).map(line).collect(),
        more: (left > 0).then(|| if ja { format!("ほか {left} 件…") } else { format!("{left} more…") }),
        answers: answers.iter().take(MOST).map(|l| answer_line(l, ja)).collect(),
        // As in the window (`reportAnswersHeading`)
        answers_heading: if ja { "閉じてよいか聞いたセッション" } else { "Sessions asked if they can close" },
        marked: !answers.is_empty() || waiting.iter().any(|r| !r.read),
    }
}

/// Which colour the dot on the icon has. macOS colours the whole icon itself, by its opacity alone
const DOT: [u8; 3] = if cfg!(target_os = "macos") { [0, 0, 0] } else { [0xf2, 0x6a, 0x1b] };

/// The icon with a dot at its top right, and a clear ring that parts the two
fn with_dot(icon: &Image<'_>) -> Image<'static> {
    let (w, h) = (icon.width(), icon.height());
    let size = w.min(h) as f32;
    let (radius, ring) = (size * 0.17, size * 0.07);
    let (cx, cy) = (w as f32 - radius, radius);
    let mut rgba = icon.rgba().to_vec();
    for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
        let (x, y) = ((i as u32 % w) as f32 + 0.5, (i as u32 / w) as f32 + 0.5);
        let from = (x - cx).hypot(y - cy);
        // How much of the pixel a circle of this radius covers
        let covers = |r: f32| (r - from + 0.5).clamp(0.0, 1.0);
        let (dot, cleared) = (covers(radius), covers(radius + ring));
        if dot > 0.0 {
            px[..3].copy_from_slice(&DOT);
        }
        px[3] = (px[3] as f32 * (1.0 - cleared)).max(255.0 * dot).round() as u8;
    }
    Image::new_owned(rgba, w, h)
}

fn icon(marked: bool) -> tauri::Result<Image<'static>> {
    #[cfg(target_os = "macos")]
    let plain = Image::from_bytes(include_bytes!("../../icons/hatobumi/tray.png"))?;
    #[cfg(not(target_os = "macos"))]
    let plain = Image::from_bytes(include_bytes!("../../icons/hatobumi/32x32.png"))?;
    Ok(if marked { with_dot(&plain) } else { plain })
}

fn tooltip(shown: &Shown) -> String {
    format!("Hatobumi — {}", shown.heading)
}

pub(super) fn setup(app: &tauri::App) -> tauri::Result<()> {
    let ja = tray::is_japanese();
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("open", if ja { "Hatobumi を開く" } else { "Open Hatobumi" })?,
            &item("settings", if ja { "設定…" } else { "Settings…" })?,
            &tray::update_item(app, "…")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", if ja { "Hatobumi を終了" } else { "Quit Hatobumi" })?,
        ],
    )?;
    let shown = shown_of(&[], &[], &Local::now(), ja);
    let top = put_top(app.handle(), &menu, &shown)?;
    let tray = TrayIconBuilder::with_id(TRAY)
        .icon(icon(false)?)
        .icon_as_template(true)
        .tooltip(tooltip(&shown))
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" | "more" => super::open(app),
            "answer" => reports::open_any(app, false),
            "settings" => settings_window::open(app, None),
            "update" => tray::on_update_item(app),
            "quit" => app.exit(0),
            id => {
                if let Some(id) = id.strip_prefix(REPORT) {
                    reports::open_waiting(app, id, false);
                }
            }
        });
    // Whether a press sent by a check came here at all, when no menu opens
    #[cfg(debug_assertions)]
    let tray = tray.on_tray_icon_event(|_, event| {
        if let tauri::tray::TrayIconEvent::Click { button_state, position, .. } = event {
            append_log(&format!("[menu] icon pressed: {button_state:?} at {position:?}"));
        }
    });
    tray.build(app)?;
    app.manage(ReportsMenu { menu, shown: Mutex::new((shown, top)) });
    Ok(())
}

/// Puts the reports' items above the ones that stay; how many
fn put_top(app: &AppHandle, menu: &Menu<Wry>, shown: &Shown) -> tauri::Result<usize> {
    let mut items: Vec<Box<dyn IsMenuItem<Wry>>> =
        vec![Box::new(MenuItem::with_id(app, "heading", &shown.heading, false, None::<&str>)?)];
    for (id, line) in &shown.lines {
        items.push(Box::new(MenuItem::with_id(app, format!("{REPORT}{id}"), line, true, None::<&str>)?));
    }
    if let Some(more) = &shown.more {
        items.push(Box::new(MenuItem::with_id(app, "more", more, true, None::<&str>)?));
    }
    if !shown.answers.is_empty() {
        items.push(Box::new(PredefinedMenuItem::separator(app)?));
        items.push(Box::new(MenuItem::with_id(app, "answers", shown.answers_heading, false, None::<&str>)?));
    }
    for line in &shown.answers {
        items.push(Box::new(MenuItem::with_id(app, "answer", line, true, None::<&str>)?));
    }
    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    menu.insert_items(&items.iter().map(|i| i.as_ref()).collect::<Vec<_>>(), 0)?;
    Ok(items.len())
}

/// The icon as macOS draws it on the menu bar of now, without the bar behind it (TOMARIGI_SHOT_ON_FILE)
#[cfg(all(debug_assertions, target_os = "macos"))]
pub(crate) fn shot_icon(app: &AppHandle, out: &str) {
    use objc2::{msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSData, NSRect};
    let Some(tray) = app.tray_by_id(TRAY) else { return };
    let out = format!("{out}-icon.tiff");
    let _ = tray.with_inner_tray_icon(move |tray| {
        let Some(item) = tray.ns_status_item() else { return };
        let written = unsafe {
            let button: Option<Retained<AnyObject>> = msg_send![&*item, button];
            button.is_some_and(|button| {
                let bounds: NSRect = msg_send![&*button, bounds];
                let rep: Option<Retained<AnyObject>> = msg_send![&*button, bitmapImageRepForCachingDisplayInRect: bounds];
                rep.is_some_and(|rep| {
                    let _: () = msg_send![&*button, cacheDisplayInRect: bounds, toBitmapImageRep: &*rep];
                    let data: Option<Retained<NSData>> = msg_send![&*rep, TIFFRepresentation];
                    data.is_some_and(|d| std::fs::write(&out, d.to_vec()).is_ok())
                })
            })
        };
        append_log(&format!("[menu] shot of the icon written={written}"));
    });
}

/// No list of windows has the icon, and other apps' icons move it, so a check from a shell reads here where to press
/// (tools/ui-drive-build.sh menu-icon): its centre in points, again each time it moves
#[cfg(debug_assertions)]
fn log_place(app: &AppHandle) {
    static LAST: Mutex<Option<(i64, i64)>> = Mutex::new(None);
    let Some(Ok(Some(rect))) = app.tray_by_id(TRAY).map(|t| t.rect()) else { return };
    let scale = app.primary_monitor().ok().flatten().map_or(1.0, |m| m.scale_factor());
    let (at, size) = (rect.position.to_logical::<f64>(scale), rect.size.to_logical::<f64>(scale));
    let centre = ((at.x + size.width / 2.0) as i64, (at.y + size.height / 2.0) as i64);
    if LAST.lock().unwrap().replace(centre) != Some(centre) {
        append_log(&format!("[menu] icon of {} at x={} y={}", std::process::id(), centre.0, centre.1));
    }
}

/// Called every second: touches the menu only when what it shows has changed, so one that is open stays as it is
pub(super) fn show(app: &AppHandle, waiting: &[Waiting], answers: &[Line]) {
    #[cfg(debug_assertions)]
    log_place(app);
    let next = shown_of(waiting, answers, &Local::now(), tray::is_japanese());
    if app.state::<ReportsMenu>().shown.lock().unwrap().0 == next {
        return;
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if let Err(e) = put(&handle, next) {
            append_log(&format!("[menu] couldn't be changed: {e}"));
        }
    })
    .ok();
}

fn put(app: &AppHandle, next: Shown) -> tauri::Result<()> {
    let state = app.state::<ReportsMenu>();
    let mut now = state.shown.lock().unwrap();
    let (before, top) = &mut *now;
    if (&before.heading, &before.lines, &before.more, &before.answers) != (&next.heading, &next.lines, &next.more, &next.answers) {
        while *top > 0 {
            state.menu.remove_at(0)?;
            *top -= 1;
        }
        *top = put_top(app, &state.menu, &next)?;
    }
    if let Some(tray) = app.tray_by_id(TRAY) {
        tray.set_tooltip(Some(tooltip(&next)))?;
        if before.marked != next.marked {
            tray.set_icon_with_as_template(Some(icon(next.marked)?), true)?;
        }
    }
    append_log(&format!("[menu] {} report(s), marked={}", next.lines.len(), next.marked));
    *before = next;
    Ok(())
}

/// Whether the desktop shows icons like this one, so that the settings can say so. null where it can't be asked: macOS
/// and Windows always have a place for it, though it may be hidden there
#[tauri::command]
pub(crate) async fn icon_shows() -> Option<bool> {
    #[cfg(target_os = "linux")]
    return Some(tauri::async_runtime::spawn_blocking(watched).await.unwrap_or(false));
    #[cfg(not(target_os = "linux"))]
    None
}

#[cfg(target_os = "linux")]
fn watched() -> bool {
    let asked = zbus::blocking::Connection::session().and_then(|bus| {
        let name = "org.kde.StatusNotifierWatcher";
        zbus::blocking::Proxy::new(&bus, name, "/StatusNotifierWatcher", name)?.get_property::<bool>("IsStatusNotifierHostRegistered")
    });
    asked.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    fn report(id: &str, title: &str, read: bool, sent: &DateTime<FixedOffset>) -> Waiting {
        Waiting { id: id.into(), title: title.into(), name: "blog".into(), sent_at: sent.timestamp_millis() as u64, opened: true, read }
    }

    fn at(day: u32, hour: u32, minute: u32) -> DateTime<FixedOffset> {
        FixedOffset::east_opt(9 * 3600).unwrap().with_ymd_and_hms(2026, 12, day, hour, minute, 0).unwrap()
    }

    #[test]
    fn a_report_is_one_line_with_its_session_and_time() {
        let now = at(29, 0, 41);
        let list = [report("a", "Tags & pages\n made", true, &at(29, 0, 37)), report("b", &"あ".repeat(41), true, &at(28, 23, 5))];
        let shown = shown_of(&list, &[], &now, true);
        assert_eq!(shown.heading, "報告 2 件");
        assert_eq!(shown.lines[0], ("a".into(), "Tags && pages made — blog · 0:37".into()));
        assert_eq!(shown.lines[1].1, format!("{}… — blog · 12/28 23:05", "あ".repeat(39)));
        assert!(!shown.marked && shown.more.is_none());
    }

    #[test]
    fn past_ten_the_rest_is_a_count_and_one_never_shown_marks_the_icon() {
        let now = at(29, 1, 0);
        let list: Vec<_> = (0..12).map(|i| report(&i.to_string(), "t", i != 11, &now)).collect();
        let shown = shown_of(&list, &[], &now, false);
        assert_eq!((shown.heading.as_str(), shown.lines.len(), shown.more.as_deref()), ("12 reports", 10, Some("2 more…")));
        assert!(shown.marked, "also by one below the ten shown");
        let mixed = shown_of(&list[10..], &[], &now, false);
        assert_eq!([&mixed.lines[0].1, &mixed.lines[1].1], ["t — blog · 1:00", "• t — blog · 1:00"]);
        assert_eq!(shown_of(&list[..1], &[], &now, false).heading, "1 report");
        assert_eq!(shown_of(&[], &[], &now, false), Shown { heading: "No reports waiting".into(), answers_heading: "Sessions asked if they can close", ..Shown::default() });
    }

    #[test]
    fn an_answer_not_seen_yet_marks_the_icon_and_has_a_line() {
        let answer = Line { key: "codex-a".into(), state: "closable".into(), name: "a & b".into(), reason: None, changed_at: 1, can_go: true, can_close: true, failed: None };
        let shown = shown_of(&[], &[answer], &at(29, 1, 0), true);
        assert!(shown.marked);
        assert_eq!((shown.heading.as_str(), shown.answers), ("届いている報告はありません", vec!["• a && b — 閉じて大丈夫です".to_string()]));
    }

    #[test]
    fn the_dot_is_parted_from_the_icon_and_leaves_the_rest() {
        let full = Image::new_owned([9, 9, 9, 255].repeat(44 * 44), 44, 44);
        let dotted = with_dot(&full);
        let px = |x: usize, y: usize| dotted.rgba()[(y * 44 + x) * 4..][..4].to_vec();
        assert_eq!(px(36, 7), [DOT[0], DOT[1], DOT[2], 255], "the dot");
        assert_eq!(px(27, 7)[3], 0, "the ring");
        assert_eq!(px(5, 38), [9, 9, 9, 255], "the icon");
    }
}
