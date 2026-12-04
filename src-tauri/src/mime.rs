// The MIME types the app tells by a file's extension: the type of an attachment for the agent (report_attach), of a
// report's media copy for the window (reports) and of the concierge's own image (concierge_image)

// The types of the extensions a report's media copy can have are report-core's (MEDIA_TYPES); these are the others
const OTHER_TYPES: &[(&str, &str)] = &[
    ("jpeg", "image/jpeg"),
    ("heic", "image/heic"),
    ("avif", "image/avif"),
    ("bmp", "image/bmp"),
    ("pdf", "application/pdf"),
    ("txt", "text/plain"),
    ("log", "text/plain"),
    ("md", "text/markdown"),
    ("csv", "text/csv"),
    ("json", "application/json"),
    ("html", "text/html"),
    ("htm", "text/html"),
    ("zip", "application/zip"),
];

fn of_ext(ext: &str) -> Option<&'static str> {
    report_core::media::MEDIA_TYPES.iter().chain(OTHER_TYPES).find(|(e, _)| *e == ext).map(|(_, t)| *t)
}

/// The type from the name's last extension in any case; None when unknown
pub(crate) fn of_name(name: &str) -> Option<&'static str> {
    of_ext(&name.rsplit_once('.')?.1.to_ascii_lowercase())
}

/// The type of a name the report's command writes a copy under (report-core keeps the one list both sides use)
pub(crate) fn of_report_media(name: &str) -> Option<&'static str> {
    report_core::media::of_copy_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_report_media_extension_has_a_type() {
        for (ext, mime) in report_core::media::MEDIA_TYPES {
            assert!(["image/", "video/", "audio/"].iter().any(|p| mime.starts_with(p)), "{ext} {mime}");
        }
    }

    // Every extension the app knew before the media types moved to report-core, with the type it gave
    #[test]
    fn every_extension_keeps_its_type() {
        for (ext, want) in [
            ("png", "image/png"), ("jpg", "image/jpeg"), ("jpeg", "image/jpeg"), ("gif", "image/gif"),
            ("webp", "image/webp"), ("svg", "image/svg+xml"), ("heic", "image/heic"), ("avif", "image/avif"),
            ("bmp", "image/bmp"), ("pdf", "application/pdf"),
            ("txt", "text/plain"), ("log", "text/plain"), ("md", "text/markdown"), ("csv", "text/csv"),
            ("json", "application/json"), ("html", "text/html"), ("htm", "text/html"), ("zip", "application/zip"),
            ("mp4", "video/mp4"), ("mov", "video/quicktime"), ("webm", "video/webm"), ("weba", "audio/webm"),
            ("mp3", "audio/mpeg"), ("m4a", "audio/mp4"), ("aac", "audio/aac"), ("wav", "audio/wav"),
            ("flac", "audio/flac"), ("ogg", "audio/ogg"),
        ] {
            assert_eq!(of_name(&format!("a.{ext}")), Some(want), "{ext}");
        }
        for (ext, _) in OTHER_TYPES {
            assert!(report_core::media::MEDIA_TYPES.iter().all(|(e, _)| e != ext), "{ext} is in both tables");
        }
    }

    #[test]
    fn names_by_extension() {
        for (name, want) in [
            ("Shot.PNG", Some("image/png")),
            ("a.JPEG", Some("image/jpeg")),
            ("a.b.pdf", Some("application/pdf")),
            ("a.log", Some("text/plain")),
            ("a.mov", Some("video/quicktime")),
            ("a.flac", Some("audio/flac")),
            ("a.unknown", None),
            ("Makefile", None),
        ] {
            assert_eq!(of_name(name), want, "{name}");
        }
    }

    #[test]
    fn report_media_takes_only_the_commands_names() {
        for (name, want) in [
            ("1.png", Some("image/png")),
            ("12.jpg", Some("image/jpeg")),
            ("3.svg", Some("image/svg+xml")),
            ("4.weba", Some("audio/webm")),
            ("5.flac", Some("audio/flac")),
            ("6.mov", Some("video/quicktime")),
            // The command writes the extension in lower case and never as jpeg or a document type
            ("1.PNG", None),
            ("1.jpeg", None),
            ("1.pdf", None),
            ("1.tar.png", None),
            ("a1.png", None),
            (".png", None),
            ("1", None),
        ] {
            assert_eq!(of_report_media(name), want, "{name}");
        }
    }
}
