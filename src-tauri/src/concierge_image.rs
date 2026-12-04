// The concierge's own image (docs/design/concierge.md "Concierge", issue #42). The app keeps its own copy in
// <build folder>/concierge-image/: a new image is copied to staged.<ext> and becomes own.<ext> only when the user
// presses "Use this image", so a refused or cancelled image never touches the choice there was. Paths never come from
// the page: the picker is opened here, and a drop's paths stay in report_attach.rs behind a token
use crate::private_fs::{create_private, make_dir, read_json, write_private};
use crate::{append_log, now_ms};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub(crate) const SCHEME: &str = "tomarigi-concierge";
pub(crate) const LIMIT: u64 = 20 * 1024 * 1024;
const INFO_FILE: &str = "own.json";
const STAGED: &str = "staged";
const OWN: &str = "own";
/// What the copy may be named with: every kind taken, and png for a converted HEIC
const EXTS: &[&str] = &["png", "jpg", "gif", "webp", "avif", "bmp"];
/// The picker's filter: what is taken, HEIC included (refused with its reason where it can't be converted)
const PICK_EXTS: &[&str] = &["png", "apng", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "heic", "heif"];
/// Converted HEIC photos are capped on their longer side: a concierge is shown at most a few hundred pixels wide
#[cfg(target_os = "macos")]
const HEIC_MAX_SIDE: i32 = 2048;

pub(crate) fn dir() -> PathBuf {
    crate::reports::reports_dir().with_file_name("concierge-image")
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Kind {
    Png,
    Jpeg,
    Gif,
    Webp,
    Avif,
    Bmp,
    Heic,
    Svg,
}

impl Kind {
    fn ext(self) -> Option<&'static str> {
        Some(match self {
            Kind::Png | Kind::Heic => "png",
            Kind::Jpeg => "jpg",
            Kind::Gif => "gif",
            Kind::Webp => "webp",
            Kind::Avif => "avif",
            Kind::Bmp => "bmp",
            Kind::Svg => return None,
        })
    }
}

/// The ISO BMFF brands (`ftyp`) of an AVIF and of a HEIC / HEIF still or sequence
const AVIF_BRANDS: &[&[u8]] = &[b"avif", b"avis"];
const HEIC_BRANDS: &[&[u8]] = &[b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1"];

/// The kind of image by the file's first bytes, never its name. PNG, JPEG, GIF, WebP and SVG are told as a report's
/// images are (report-core); only BMP and the ISO BMFF stills are told here, as a report doesn't take them
pub(crate) fn kind_of(head: &[u8]) -> Option<Kind> {
    if let Some(s) = report_core::media::sniff_image(head) {
        return Some(match s.ext {
            "png" => Kind::Png,
            "jpg" => Kind::Jpeg,
            "gif" => Kind::Gif,
            "webp" => Kind::Webp,
            "svg" => Kind::Svg,
            _ => return None,
        });
    }
    if head.len() >= 26 && head.starts_with(b"BM") {
        return Some(Kind::Bmp);
    }
    if head.len() >= 16 && &head[4..8] == b"ftyp" {
        let size = (u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize).clamp(16, head.len());
        let mut brands = vec![&head[8..12]];
        brands.extend(head[16..size].chunks_exact(4));
        if brands.iter().any(|b| AVIF_BRANDS.contains(b)) {
            return Some(Kind::Avif);
        }
        if brands.iter().any(|b| HEIC_BRANDS.contains(b)) {
            return Some(Kind::Heic);
        }
    }
    None
}

/// Why an image wasn't taken; the page says it in the UI language
#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Refusal {
    Kind,
    Svg,
    Heic,
    TooLarge,
    Empty,
    Unreadable,
}

#[derive(Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase", tag = "result")]
pub(crate) enum Staged {
    Staged { file: String, rev: u64 },
    Refused { reason: Refusal },
    Cancelled,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub(crate) struct Crop {
    pub x: f64,
    pub y: f64,
    pub size: f64,
}

impl Crop {
    fn valid(&self) -> bool {
        [self.x, self.y, self.size].iter().all(|v| v.is_finite() && (0.0..=1.0).contains(v)) && self.size > 0.0
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub(crate) struct Info {
    pub file: String,
    pub width: u32,
    pub height: u32,
    pub crop: Crop,
    pub rev: u64,
}

fn is_copy_name(name: &str, stem: &str) -> bool {
    name.split_once('.').is_some_and(|(s, ext)| s == stem && EXTS.contains(&ext))
}

/// Removes the copies named `<stem>.<ext>`, all but `keep`
fn remove_named(dir: &Path, stem: &str, keep: Option<&str>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if is_copy_name(&name, stem) && keep != Some(name.as_str()) {
            fs::remove_file(e.path()).ok();
        }
    }
}

fn staged_in(dir: &Path) -> Option<PathBuf> {
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .find(|e| is_copy_name(&e.file_name().to_string_lossy(), STAGED))
        .map(|e| e.path())
}

/// Copies `src` to `<dir>/staged.<ext>` after checking it; a staged copy from before is replaced only once the new one
/// is whole, so a refusal at any step leaves it as it was
pub(crate) fn stage(dir: &Path, src: &Path) -> Result<String, Refusal> {
    let meta = fs::metadata(src).map_err(|_| Refusal::Unreadable)?;
    if meta.is_dir() {
        return Err(Refusal::Kind);
    }
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "svg" || ext == "svgz" {
        return Err(Refusal::Svg);
    }
    if meta.len() == 0 {
        return Err(Refusal::Empty);
    }
    if meta.len() > LIMIT {
        return Err(Refusal::TooLarge);
    }
    let mut file = fs::File::open(src).map_err(|_| Refusal::Unreadable)?;
    let head = report_core::media::read_head(&mut file).map_err(|_| Refusal::Unreadable)?;
    let kind = match kind_of(&head) {
        Some(Kind::Svg) => return Err(Refusal::Svg),
        Some(k) => k,
        None => return Err(Refusal::Kind),
    };
    make_dir(dir).map_err(|_| Refusal::Unreadable)?;
    let name = format!("{STAGED}.{}", kind.ext().unwrap_or("png"));
    let tmp = dir.join(format!("{name}.part"));
    let done = if kind == Kind::Heic {
        convert_heic(src, &tmp)
    } else {
        copy_capped(&head, &mut file, &tmp)
    };
    if let Err(r) = done.and_then(|_| fs::rename(&tmp, dir.join(&name)).map_err(|_| Refusal::Unreadable)) {
        fs::remove_file(&tmp).ok();
        return Err(r);
    }
    remove_named(dir, STAGED, Some(&name));
    Ok(name)
}

/// The rest of the file after `head`, refused when it grew past the limit since it was checked
fn copy_capped(head: &[u8], rest: &mut fs::File, to: &Path) -> Result<(), Refusal> {
    let mut out = create_private(to).map_err(|_| Refusal::Unreadable)?;
    out.write_all(head).map_err(|_| Refusal::Unreadable)?;
    let copied = std::io::copy(&mut rest.take(LIMIT + 1 - head.len() as u64), &mut out).map_err(|_| Refusal::Unreadable)?;
    if head.len() as u64 + copied > LIMIT {
        return Err(Refusal::TooLarge);
    }
    out.flush().map_err(|_| Refusal::Unreadable)
}

/// HEIC to PNG with ImageIO, the first image only, turned the way the photo says (an iPhone photo is stored sideways
/// with an orientation tag that a PNG wouldn't carry)
#[cfg(target_os = "macos")]
fn convert_heic(src: &Path, to: &Path) -> Result<(), Refusal> {
    use objc2_core_foundation::{CFBoolean, CFDictionary, CFNumber, CFString, CFType, CFURL};
    use objc2_image_io::{
        kCGImageSourceCreateThumbnailFromImageAlways, kCGImageSourceCreateThumbnailWithTransform,
        kCGImageSourceThumbnailMaxPixelSize, CGImageDestination, CGImageSource,
    };
    let failed = |what: &str| {
        append_log(&format!("[concierge-image] HEIC conversion failed: {what}"));
        Refusal::Heic
    };
    let src_url = CFURL::from_file_path(src).ok_or_else(|| failed("source path"))?;
    let to_url = CFURL::from_file_path(to).ok_or_else(|| failed("target path"))?;
    let source = unsafe { CGImageSource::with_url(&src_url, None) }.ok_or_else(|| failed("open"))?;
    if unsafe { source.count() } == 0 {
        return Err(failed("no image"));
    }
    let max = CFNumber::new_i32(HEIC_MAX_SIDE);
    let yes: &CFType = CFBoolean::new(true);
    let keys: [&CFString; 3] = unsafe {
        [
            kCGImageSourceCreateThumbnailFromImageAlways,
            kCGImageSourceCreateThumbnailWithTransform,
            kCGImageSourceThumbnailMaxPixelSize,
        ]
    };
    let values: [&CFType; 3] = [yes, yes, &max];
    let options = CFDictionary::<CFString, CFType>::from_slices(&keys, &values);
    let image = unsafe { source.thumbnail_at_index(0, Some(options.as_opaque())) }.ok_or_else(|| failed("decode"))?;
    let png = CFString::from_static_str("public.png");
    let dest = unsafe { CGImageDestination::with_url(&to_url, &png, 1, None) }.ok_or_else(|| failed("create png"))?;
    unsafe { dest.add_image(&image, None) };
    if !unsafe { dest.finalize() } {
        return Err(failed("write png"));
    }
    crate::private_fs::set_mode(to, crate::private_fs::FILE_MODE).ok();
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn convert_heic(_src: &Path, _to: &Path) -> Result<(), Refusal> {
    Err(Refusal::Heic)
}

/// Makes the staged copy the concierge's image (or, with nothing staged, changes only the part shown)
pub(crate) fn commit(dir: &Path, width: u32, height: u32, crop: Crop) -> Option<Info> {
    if !crop.valid() || width == 0 || height == 0 {
        return None;
    }
    let before = info_in(dir);
    let staged = staged_in(dir);
    let info = match &staged {
        Some(staged) => {
            let ext = staged.extension()?.to_string_lossy().to_string();
            Info { file: format!("{OWN}.{ext}"), width, height, crop, rev: before.as_ref().map_or(0, |b| b.rev) + 1 }
        }
        None => {
            let b = before?;
            Info { file: b.file, width, height, crop, rev: b.rev }
        }
    };
    let json_tmp = dir.join(format!("{INFO_FILE}.part"));
    write_private(&json_tmp, &json!(info).to_string()).ok()?;
    let placed = match &staged {
        Some(staged) => place_staged(dir, staged, &info.file, &json_tmp),
        None => fs::rename(&json_tmp, dir.join(INFO_FILE)).is_ok(),
    };
    if !placed {
        fs::remove_file(&json_tmp).ok();
        return None;
    }
    remove_named(dir, OWN, Some(&info.file));
    Some(info)
}

/// Puts the staged copy and its json in place; on a failure at any step, the image in use and the staged copy are put
/// back as they were. A copy in use under the same name is moved aside (`.part`, so a discard removes a leftover) and
/// deleted only once both are in place
fn place_staged(dir: &Path, staged: &Path, file: &str, json_tmp: &Path) -> bool {
    let target = dir.join(file);
    let aside = dir.join(format!("{file}.part"));
    let moved_aside = target.exists();
    if moved_aside && fs::rename(&target, &aside).is_err() {
        return false;
    }
    let restore = || {
        if moved_aside {
            fs::rename(&aside, &target).ok();
        }
    };
    if fs::rename(staged, &target).is_err() {
        restore();
        return false;
    }
    if fs::rename(json_tmp, dir.join(INFO_FILE)).is_err() {
        fs::rename(&target, staged).ok();
        restore();
        return false;
    }
    if moved_aside {
        fs::remove_file(&aside).ok();
    }
    true
}

/// The image in use, or None when its copy or its json is missing or broken
pub(crate) fn info_in(dir: &Path) -> Option<Info> {
    let info: Info = serde_json::from_value(read_json(&dir.join(INFO_FILE))?).ok()?;
    if !is_copy_name(&info.file, OWN) || !info.crop.valid() || !dir.join(&info.file).is_file() {
        return None;
    }
    Some(info)
}

/// Deletes a staged copy left by a cancel or a quit
pub(crate) fn discard_in(dir: &Path) {
    remove_named(dir, STAGED, None);
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().ends_with(".part") {
                fs::remove_file(e.path()).ok();
            }
        }
    }
}

fn staged_answer(result: Result<String, Refusal>, how: &str) -> Staged {
    match result {
        Ok(file) => {
            append_log(&format!("[concierge-image] staged {file} from the {how}"));
            Staged::Staged { file, rev: now_ms() }
        }
        Err(reason) => {
            append_log(&format!("[concierge-image] refused from the {how}: {reason:?}"));
            Staged::Refused { reason }
        }
    }
}

// ---- Commands ----

#[tauri::command]
pub(crate) fn concierge_image_info() -> Option<Info> {
    info_in(&dir())
}

#[tauri::command]
pub(crate) async fn concierge_image_pick() -> Staged {
    let picked = rfd::AsyncFileDialog::new().add_filter("Images", PICK_EXTS).pick_file().await;
    match picked {
        Some(f) => staged_answer(stage(&dir(), f.path()), "picker"),
        None => Staged::Cancelled,
    }
}

/// A drop on the settings window (`settings-drag`): the first of its paths
#[tauri::command]
pub(crate) fn concierge_image_drop(token: String) -> Staged {
    match crate::report_attach::take_drop(&token).first() {
        Some(path) => staged_answer(stage(&dir(), path), "drop"),
        None => Staged::Cancelled,
    }
}

#[tauri::command]
pub(crate) fn concierge_image_commit(width: u32, height: u32, crop: Crop) -> Option<Info> {
    let info = commit(&dir(), width, height, crop);
    append_log(&format!("[concierge-image] commit {}", info.as_ref().map_or("failed".into(), |i| format!("{} rev {}", i.file, i.rev))));
    info
}

#[tauri::command]
pub(crate) fn concierge_image_discard() {
    discard_in(&dir());
}

// ---- The scheme ----

/// Serves only the copy in use and the staged one; a query (`?rev=`) only keeps the engine from showing an old image
pub(crate) fn response_for(dir: &Path, path: &str) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{header, Response, StatusCode};
    let empty = |status: StatusCode| Response::builder().status(status).body(Vec::new()).unwrap();
    let name = path.trim_start_matches('/');
    if !(is_copy_name(name, OWN) || is_copy_name(name, STAGED)) {
        return empty(StatusCode::NOT_FOUND);
    }
    let Some(mime) = crate::mime::of_name(name) else { return empty(StatusCode::NOT_FOUND) };
    match fs::read(dir.join(name)) {
        Ok(body) => Response::builder()
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, "no-cache")
            .body(body)
            .unwrap(),
        Err(_) => empty(StatusCode::NOT_FOUND),
    }
}

pub(crate) fn serve<R: tauri::Runtime>(
    _ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    std::thread::spawn(move || responder.respond(response_for(&dir(), request.uri().path())));
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_dir::TestDir;

    const PNG_1X1: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49,
        0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d,
        0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];

    fn ftyp(major: &[u8], compatible: &[&[u8]]) -> Vec<u8> {
        let size = 16 + 4 * compatible.len();
        let mut v = (size as u32).to_be_bytes().to_vec();
        v.extend(b"ftyp");
        v.extend(major);
        v.extend([0, 0, 0, 0]);
        for b in compatible {
            v.extend(*b);
        }
        v.extend([0; 16]);
        v
    }

    #[test]
    fn kinds_by_first_bytes() {
        assert_eq!(kind_of(PNG_1X1), Some(Kind::Png));
        assert_eq!(kind_of(&[0xff, 0xd8, 0xff, 0xe0, 0, 0]), Some(Kind::Jpeg));
        assert_eq!(kind_of(b"GIF89a\x01\x00"), Some(Kind::Gif));
        assert_eq!(kind_of(b"RIFF\x10\x00\x00\x00WEBPVP8 "), Some(Kind::Webp));
        assert_eq!(kind_of(&[b"BM".as_slice(), &[0; 30]].concat()), Some(Kind::Bmp));
        assert_eq!(kind_of(&ftyp(b"avif", &[b"mif1", b"miaf"])), Some(Kind::Avif));
        // An AVIF may name mif1 first and avif among the compatible brands
        assert_eq!(kind_of(&ftyp(b"mif1", &[b"avif"])), Some(Kind::Avif));
        assert_eq!(kind_of(&ftyp(b"heic", &[b"mif1", b"heic"])), Some(Kind::Heic));
        assert_eq!(kind_of(&ftyp(b"mif1", &[b"heic"])), Some(Kind::Heic));
        assert_eq!(kind_of(&ftyp(b"isom", &[b"mp41"])), None, "an mp4 isn't an image");
        assert_eq!(kind_of(b"\xef\xbb\xbf  <?xml version=\"1.0\"?><svg xmlns=\"...\">"), Some(Kind::Svg));
        assert_eq!(kind_of(b"<svg width=\"1\"/>"), Some(Kind::Svg));
        // An SVG after a comment or a doctype with an internal subset is told as a report's image is
        assert_eq!(kind_of(b"<!-- c --><svg>"), Some(Kind::Svg));
        assert_eq!(kind_of(b"<!DOCTYPE svg [ <!ENTITY a \"b\"> ]><svg/>"), Some(Kind::Svg));
        assert_eq!(kind_of(b"hello, this is text"), None);
        assert_eq!(kind_of(b""), None);
    }

    #[test]
    fn stage_refuses_with_its_reason_and_keeps_nothing() {
        let d = TestDir::new("concierge-image-refuse");
        let src = TestDir::new("concierge-image-refuse-src");
        let write = |name: &str, bytes: &[u8]| {
            let p = src.join(name);
            fs::write(&p, bytes).unwrap();
            p
        };
        assert_eq!(stage(&d, &write("a.png", b"not a png at all")), Err(Refusal::Kind), "a renamed text file");
        assert_eq!(stage(&d, &write("a.svg", PNG_1X1)), Err(Refusal::Svg), "by its name");
        assert_eq!(stage(&d, &write("b.img", b"<svg/>")), Err(Refusal::Svg), "by its bytes");
        assert_eq!(stage(&d, &write("e.png", b"")), Err(Refusal::Empty));
        assert_eq!(stage(&d, &src.join("missing.png")), Err(Refusal::Unreadable));
        assert_eq!(stage(&d, &src), Err(Refusal::Kind), "a folder");
        let big = fs::File::create(src.join("big.png")).unwrap();
        big.set_len(LIMIT + 1).unwrap();
        assert_eq!(stage(&d, &src.join("big.png")), Err(Refusal::TooLarge));
        assert!(staged_in(&d).is_none());
    }

    #[test]
    fn staged_becomes_own_only_on_commit() {
        let d = TestDir::new("concierge-image-commit");
        let src = TestDir::new("concierge-image-commit-src");
        let png = src.join("photo.PNG");
        fs::write(&png, PNG_1X1).unwrap();
        let crop = Crop { x: 0.5, y: 0.5, size: 1.0 };

        assert_eq!(stage(&d, &png), Ok("staged.png".into()));
        assert_eq!(info_in(&d), None, "nothing is used before the commit");
        let first = commit(&d, 1, 1, crop).unwrap();
        assert_eq!((first.file.as_str(), first.rev), ("own.png", 1));
        assert_eq!(fs::read(d.join("own.png")).unwrap(), PNG_1X1);
        fs::remove_file(&png).unwrap();
        assert_eq!(info_in(&d), Some(first.clone()), "the original deleted changes nothing");

        // A cancelled second image keeps the first
        let gif = src.join("anim.gif");
        fs::write(&gif, b"GIF89a\x01\x00\x01\x00\x00\x00\x00;").unwrap();
        assert_eq!(stage(&d, &gif), Ok("staged.gif".into()));
        discard_in(&d);
        assert_eq!(info_in(&d), Some(first.clone()));
        assert!(staged_in(&d).is_none());

        // A refused one too, and the staged copy before it is gone
        stage(&d, &gif).unwrap();
        fs::write(src.join("x.txt"), b"text").unwrap();
        assert_eq!(stage(&d, &src.join("x.txt")), Err(Refusal::Kind));
        assert!(d.join("staged.gif").exists(), "a refusal leaves the staged copy of before as it was");
        discard_in(&d);

        // Another image replaces the copy
        stage(&d, &gif).unwrap();
        let second = commit(&d, 1, 1, Crop { x: 0.4, y: 0.6, size: 0.5 }).unwrap();
        assert_eq!((second.file.as_str(), second.rev), ("own.gif", 2));
        assert!(!d.join("own.png").exists());

        // Only the part shown changes when nothing is staged
        let third = commit(&d, 1, 1, Crop { x: 0.5, y: 0.5, size: 0.25 }).unwrap();
        assert_eq!((third.file.as_str(), third.rev, third.crop.size), ("own.gif", 2, 0.25));
        assert_eq!(commit(&d, 1, 1, Crop { x: 2.0, y: 0.5, size: 0.5 }), None, "a crop outside the image");
    }

    #[test]
    fn a_refusal_while_copying_keeps_the_staged_copy_of_before() {
        let d = TestDir::new("concierge-image-stage-fail");
        let src = TestDir::new("concierge-image-stage-fail-src");
        fs::write(src.join("a.gif"), b"GIF89a\x01\x00\x01\x00\x00\x00\x00;").unwrap();
        stage(&d, &src.join("a.gif")).unwrap();
        // Passes the check by its first bytes, then fails in the conversion
        fs::write(src.join("broken.heic"), ftyp(b"heic", &[b"mif1"])).unwrap();
        assert_eq!(stage(&d, &src.join("broken.heic")), Err(Refusal::Heic));
        assert_eq!(staged_in(&d), Some(d.join("staged.gif")));
        assert!(!d.join("staged.png.part").exists());
        // A new one of another kind replaces it
        fs::write(src.join("b.png"), PNG_1X1).unwrap();
        assert_eq!(stage(&d, &src.join("b.png")), Ok("staged.png".into()));
        assert_eq!(staged_in(&d), Some(d.join("staged.png")));
        assert!(!d.join("staged.gif").exists());
    }

    #[test]
    fn a_failed_commit_keeps_the_image_in_use() {
        let d = TestDir::new("concierge-image-commit-fail");
        let src = TestDir::new("concierge-image-commit-fail-src");
        let crop = Crop { x: 0.5, y: 0.5, size: 1.0 };
        fs::write(src.join("a.png"), PNG_1X1).unwrap();
        stage(&d, &src.join("a.png")).unwrap();
        let first = commit(&d, 1, 1, crop).unwrap();
        let first_json = fs::read(d.join(INFO_FILE)).unwrap();

        // The json can't be put in place (a folder in its way): the copy in use, under the same name or another,
        // and the staged one stay as they were
        let other_png = [PNG_1X1, b"other".as_slice()].concat();
        fs::write(src.join("b.png"), &other_png).unwrap();
        fs::write(src.join("c.gif"), b"GIF89a\x01\x00\x01\x00\x00\x00\x00;").unwrap();
        for (name, staged) in [("b.png", "staged.png"), ("c.gif", "staged.gif")] {
            stage(&d, &src.join(name)).unwrap();
            fs::remove_file(d.join(INFO_FILE)).unwrap();
            fs::create_dir_all(d.join(INFO_FILE).join("in-the-way")).unwrap();
            assert_eq!(commit(&d, 1, 1, crop), None, "{name}");
            assert_eq!(fs::read(d.join("own.png")).unwrap(), PNG_1X1, "{name}");
            assert!(d.join(staged).exists(), "{name}");
            assert!(!d.join("own.gif").exists() && !d.join("own.png.part").exists() && !d.join("own.json.part").exists());
            fs::remove_dir_all(d.join(INFO_FILE)).unwrap();
            fs::write(d.join(INFO_FILE), &first_json).unwrap();
            assert_eq!(info_in(&d), Some(first.clone()), "{name}");
            discard_in(&d);
        }

        // The json's own copy can't be written: nothing changes
        stage(&d, &src.join("b.png")).unwrap();
        fs::create_dir_all(d.join("own.json.part").join("in-the-way")).unwrap();
        assert_eq!(commit(&d, 1, 1, crop), None);
        assert_eq!(fs::read(d.join("own.png")).unwrap(), PNG_1X1);
        assert_eq!(info_in(&d), Some(first.clone()));
        fs::remove_dir_all(d.join("own.json.part")).unwrap();

        // And with nothing in the way, the new one is used
        let second = commit(&d, 1, 1, crop).unwrap();
        assert_eq!((second.file.as_str(), second.rev), ("own.png", 2));
        assert_eq!(fs::read(d.join("own.png")).unwrap(), other_png);
        assert!(!d.join("own.png.part").exists());
    }

    #[test]
    fn a_missing_or_broken_copy_is_none() {
        let d = TestDir::new("concierge-image-broken");
        let src = TestDir::new("concierge-image-broken-src");
        fs::write(src.join("a.png"), PNG_1X1).unwrap();
        stage(&d, &src.join("a.png")).unwrap();
        commit(&d, 1, 1, Crop { x: 0.5, y: 0.5, size: 1.0 }).unwrap();
        fs::write(d.join(INFO_FILE), "{ not json").unwrap();
        assert_eq!(info_in(&d), None);
        commit(&d, 1, 1, Crop { x: 0.5, y: 0.5, size: 1.0 });
        fs::write(d.join(INFO_FILE), json!({"file": "../x.png", "width": 1, "height": 1, "crop": {"x": 0.5, "y": 0.5, "size": 1}, "rev": 1}).to_string()).unwrap();
        assert_eq!(info_in(&d), None, "a name that isn't the copy's");
        fs::write(d.join(INFO_FILE), json!({"file": "own.png", "width": 1, "height": 1, "crop": {"x": 0.5, "y": 0.5, "size": 1}, "rev": 1}).to_string()).unwrap();
        assert!(info_in(&d).is_some());
        fs::remove_file(d.join("own.png")).unwrap();
        assert_eq!(info_in(&d), None, "the copy deleted");
    }

    #[test]
    fn the_scheme_serves_only_the_copies() {
        let d = TestDir::new("concierge-image-scheme");
        fs::write(d.join("own.png"), PNG_1X1).unwrap();
        fs::write(d.join(INFO_FILE), "{}").unwrap();
        let ok = response_for(&d, "/own.png");
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.headers()["content-type"], "image/png");
        for path in ["/own.json", "/../own.png", "/own.png.part", "/x.png", "/staged.png"] {
            assert_eq!(response_for(&d, path).status(), 404, "{path}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn heic_becomes_png_on_macos() {
        let d = TestDir::new("concierge-image-heic");
        let src = TestDir::new("concierge-image-heic-src");
        let heic = src.join("photo.heic");
        // A HEIC made by the OS itself from a PNG, so the test needs no photo in the repo
        let png = src.join("in.png");
        fs::write(&png, PNG_1X1).unwrap();
        let sips = |args: &[&str]| std::process::Command::new("sips").args(args).output().is_ok_and(|o| o.status.success());
        let (png_s, heic_s) = (png.to_str().unwrap(), heic.to_str().unwrap());
        assert!(sips(&["-z", "64", "64", png_s]));
        assert!(sips(&["-s", "format", "heic", png_s, "--out", heic_s]) && heic.exists());
        let head = report_core::media::read_head(&mut fs::File::open(&heic).unwrap()).unwrap();
        assert_eq!(kind_of(&head), Some(Kind::Heic));
        assert_eq!(stage(&d, &heic), Ok("staged.png".into()));
        let out = fs::read(d.join("staged.png")).unwrap();
        assert_eq!(kind_of(&out), Some(Kind::Png));
        fs::write(src.join("broken.heic"), ftyp(b"heic", &[b"mif1"])).unwrap();
        assert_eq!(stage(&d, &src.join("broken.heic")), Err(Refusal::Heic));
    }

    /// Width and height of a PNG, from its IHDR
    #[cfg(target_os = "macos")]
    fn png_size(bytes: &[u8]) -> (u32, u32) {
        let at = |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
        (at(16), at(20))
    }

    /// An iPhone photo keeps its pixels as taken and says "turn 90°" in its orientation (6); the PNG copy has the turn
    /// in its pixels, as WebKit doesn't read an orientation from a PNG
    #[cfg(target_os = "macos")]
    #[test]
    fn heic_orientation_is_turned_into_the_pixels() {
        use objc2_core_foundation::{CFDictionary, CFNumber, CFString, CFType, CFURL};
        use objc2_image_io::{kCGImagePropertyOrientation, CGImageDestination, CGImageSource};
        let d = TestDir::new("concierge-image-heic-turn");
        let src = TestDir::new("concierge-image-heic-turn-src");
        let png = src.join("wide.png");
        fs::write(&png, PNG_1X1).unwrap();
        // 64 wide, 32 high
        let ok = std::process::Command::new("sips").args(["-z", "32", "64"]).arg(&png).output().is_ok_and(|o| o.status.success());
        assert!(ok);
        assert_eq!(png_size(&fs::read(&png).unwrap()), (64, 32));

        let heic = src.join("turned.heic");
        unsafe {
            let source = CGImageSource::with_url(&CFURL::from_file_path(&png).unwrap(), None).unwrap();
            let image = source.image_at_index(0, None).unwrap();
            let kind = CFString::from_static_str("public.heic");
            let dest = CGImageDestination::with_url(&CFURL::from_file_path(&heic).unwrap(), &kind, 1, None).unwrap();
            let six = CFNumber::new_i32(6);
            let props = CFDictionary::<CFString, CFType>::from_slices(&[kCGImagePropertyOrientation], &[&*six]);
            dest.add_image(&image, Some(props.as_opaque()));
            assert!(dest.finalize());
        }

        assert_eq!(stage(&d, &heic), Ok("staged.png".into()));
        assert_eq!(png_size(&fs::read(d.join("staged.png")).unwrap()), (32, 64), "turned by the orientation");
    }
}
