// ScriptingBridge and NSRunningApplication helpers shared by the AppleScript-dictionary adapters (Ghostty, iTerm2,
// Terminal.app). Apps are addressed by pid (`SBApplication applicationWithProcessIdentifier:`), so the instance that
// owns the agent is the one asked even when an app runs several times
#[cfg(target_os = "macos")]
mod imp {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace, NSWorkspaceOpenConfiguration};
    use objc2_foundation::{NSArray, NSNumber, NSString};

    #[link(name = "ScriptingBridge", kind = "framework")]
    unsafe extern "C" {}

    pub(crate) type Obj = Retained<AnyObject>;

    pub(crate) const fn fourcc(s: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*s)
    }

    pub(crate) fn pids_of_bundle(bundle_id: &str) -> Vec<u32> {
        // Called on a worker thread, which has no autorelease pool
        objc2::rc::autoreleasepool(|_| {
            let apps = NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(bundle_id));
            apps.iter().map(|a| a.processIdentifier() as u32).collect()
        })
    }

    pub(crate) fn bundle_id_of(pid: u32) -> Option<String> {
        objc2::rc::autoreleasepool(|_| {
            let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)?;
            app.bundleIdentifier().map(|b| b.to_string())
        })
    }

    /// The .app folder of the app running as pid (CLI tools are taken from inside it)
    pub(crate) fn bundle_path(pid: u32) -> Option<String> {
        objc2::rc::autoreleasepool(|_| {
            let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)?;
            app.bundleURL()?.path().map(|p| p.to_string())
        })
    }

    pub(crate) fn activate(pid: u32) {
        objc2::rc::autoreleasepool(|_| {
            if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32) {
                app.activateWithOptions(NSApplicationActivationOptions::empty());
            }
        })
    }

    /// Brings the app running as pid forward through LaunchServices, the same way opening it from the Dock does.
    /// For apps without an AppleScript dictionary, where NSRunningApplication's activate alone lost to another app
    /// coming forward at the same time
    pub(crate) fn open_app(pid: u32) {
        objc2::rc::autoreleasepool(|_| {
            let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32) else { return };
            let Some(url) = app.bundleURL() else { return };
            let config = NSWorkspaceOpenConfiguration::configuration();
            config.setActivates(true);
            NSWorkspace::sharedWorkspace().openApplicationAtURL_configuration_completionHandler(&url, &config, None);
        })
    }

    /// The scripting object of the app running as pid
    pub(crate) fn app(pid: u32) -> Option<Obj> {
        let cls = AnyClass::get(c"SBApplication")?;
        let app: Option<Obj> = unsafe { msg_send![cls, applicationWithProcessIdentifier: pid as i32] };
        let app = app?;
        // A hung app must not block the click for the default 2 minutes (the unit is 1/60 s)
        let _: () = unsafe { msg_send![&*app, setTimeout: 300isize] };
        Some(app)
    }

    pub(crate) fn value(obj: &AnyObject, key: &str) -> Option<Obj> {
        let key = NSString::from_str(key);
        unsafe { msg_send![obj, valueForKey: &*key] }
    }

    pub(crate) fn set_bool(obj: &AnyObject, key: &str, v: bool) {
        let key = NSString::from_str(key);
        let n = NSNumber::new_bool(v);
        let _: () = unsafe { msg_send![obj, setValue: &*n, forKey: &*key] };
    }

    pub(crate) fn set_int(obj: &AnyObject, key: &str, v: isize) {
        let key = NSString::from_str(key);
        let n = NSNumber::new_isize(v);
        let _: () = unsafe { msg_send![obj, setValue: &*n, forKey: &*key] };
    }

    pub(crate) fn text(obj: &AnyObject) -> Option<String> {
        obj.downcast_ref::<NSString>().map(|s| s.to_string())
    }

    /// The strings of an element array's property, fetched with one Apple Event (`tty of every terminal`)
    pub(crate) fn texts(elements: &AnyObject, key: &str) -> Vec<Option<String>> {
        let Some(list) = value(elements, key) else { return Vec::new() };
        let Some(list) = list.downcast_ref::<NSArray>() else { return Vec::new() };
        list.iter().map(|t| text(&t)).collect()
    }

    /// As `texts` of `elements` in `container`, but None when the list couldn't be read, so an app with nothing open isn't
    /// taken for one that didn't answer, nor the other way round. The error is asked of the container: an element array
    /// has no `lastError`, and asking it raises and aborts the process
    pub(crate) fn read_texts(container: &AnyObject, elements: &str, key: &str) -> Option<Vec<String>> {
        let list = value(&*value(container, elements)?, key)?;
        let error: Option<Obj> = unsafe { msg_send![container, lastError] };
        if error.is_some() {
            return None;
        }
        list.downcast_ref::<NSArray>()?.iter().map(|t| text(&t)).collect()
    }

    pub(crate) fn count(elements: &AnyObject) -> usize {
        unsafe { msg_send![elements, count] }
    }

    /// objectAtIndex: past the end raises and aborts the process, so the count is checked first
    pub(crate) fn at(elements: &AnyObject, index: usize) -> Option<Obj> {
        if index >= count(elements) {
            return None;
        }
        unsafe { msg_send![elements, objectAtIndex: index] }
    }

    /// The same element addressed by its `id` instead of its position, so it still points at the same window after
    /// activating the app reorders the windows
    pub(crate) fn by_id(elements: &AnyObject, element: &AnyObject) -> Option<Obj> {
        let id = value(element, "id")?;
        unsafe { msg_send![elements, objectWithID: &*id] }
    }

    /// Sends a command (event class + id) with obj as the direct parameter
    pub(crate) fn send(obj: &AnyObject, class: &[u8; 4], id: &[u8; 4]) {
        let _: Option<Obj> = unsafe { msg_send![obj, sendEvent: fourcc(class), id: fourcc(id), parameters: 0u32] };
    }

    // AEDataModel.h declares its types under `#pragma pack(push, 2)`, so the handle sits at offset 4
    #[repr(C, packed(2))]
    struct AEDesc {
        descriptor_type: u32,
        data_handle: *mut std::ffi::c_void,
    }

    #[link(name = "CoreServices", kind = "framework")]
    unsafe extern "C" {
        fn AECreateDesc(type_code: u32, data: *const std::ffi::c_void, size: isize, result: *mut AEDesc) -> i16;
        fn AEDisposeDesc(desc: *mut AEDesc) -> i16;
        fn AEDeterminePermissionToAutomateTarget(target: *const AEDesc, class: u32, id: u32, ask: u8) -> i32;
    }

    /// Whether this app may send Apple Events to the app running as pid, asking the user when macOS hasn't asked yet.
    /// Blocks until the user answers, so never on the main thread (docs/design/jumping-to-terminal.md "Asking for that
    /// permission")
    pub(crate) fn automation(pid: u32) -> super::Automation {
        permission(pid, true)
    }

    pub(crate) fn permission(pid: u32, prompt: bool) -> super::Automation {
        let pid = pid as i32;
        let mut desc = AEDesc { descriptor_type: 0, data_handle: std::ptr::null_mut() };
        let made = unsafe {
            AECreateDesc(fourcc(b"kpid"), (&pid as *const i32).cast(), size_of::<i32>() as isize, &mut desc)
        };
        if made != 0 {
            return super::automation_of(made.into());
        }
        // `core`/`getd` is what ScriptingBridge's reads send; some events go without asking, so not the wildcard
        let determine = |ask: bool| unsafe {
            AEDeterminePermissionToAutomateTarget(&desc, fourcc(b"core"), fourcc(b"getd"), ask.into())
        };
        let mut status = determine(false);
        if prompt && status == super::WOULD_REQUIRE_CONSENT {
            status = determine(true);
        }
        unsafe { AEDisposeDesc(&mut desc) };
        super::automation_of(status)
    }
}

/// What macOS answered about sending Apple Events to a terminal app
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Automation {
    Allowed,
    Refused,
    /// procNotFound and anything else: the adapter runs as before and fails as before if it must
    Other(i32),
}

const NOT_PERMITTED: i32 = -1743;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) const WOULD_REQUIRE_CONSENT: i32 = -1744;

/// AppleEvents.h: noErr allowed, errAEEventNotPermitted refused
pub(crate) fn automation_of(status: i32) -> Automation {
    match status {
        0 => Automation::Allowed,
        NOT_PERMITTED => Automation::Refused,
        other => Automation::Other(other),
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub(crate) fn pids_of_bundle(_bundle_id: &str) -> Vec<u32> {
        Vec::new()
    }
    pub(crate) fn bundle_id_of(_pid: u32) -> Option<String> {
        None
    }
    pub(crate) fn bundle_path(_pid: u32) -> Option<String> {
        None
    }
    pub(crate) fn activate(_pid: u32) {}
    pub(crate) fn open_app(_pid: u32) {}
    pub(crate) fn permission(_pid: u32, _prompt: bool) -> super::Automation {
        super::Automation::Allowed
    }
    pub(crate) fn automation(_pid: u32) -> super::Automation {
        super::Automation::Allowed
    }
}

pub(crate) use imp::*;
