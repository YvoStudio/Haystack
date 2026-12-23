//! Both services read the current Finder selection without resolving symlinks.
#![cfg(target_os = "macos")]

use std::path::PathBuf;

use objc2::ClassType;
use objc2_app_kit::{NSPasteboard, NSPasteboardURLReadingFileURLsOnlyKey};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSURL};

pub fn selected_paths(pasteboard: &NSPasteboard) -> Vec<PathBuf> {
    let classes = NSArray::from_slice(&[NSURL::class()]);
    // SAFETY: NSURL implements NSPasteboardReading and this option takes an NSNumber.
    let objects = unsafe {
        let options = NSDictionary::from_slices(
            &[NSPasteboardURLReadingFileURLsOnlyKey],
            &[NSNumber::new_bool(true).as_ref()],
        );
        pasteboard.readObjectsForClasses_options(&classes, Some(&options))
    };
    let Some(objects) = objects else {
        return Vec::new();
    };
    objects
        .iter()
        .filter_map(|object| object.downcast::<NSURL>().ok())
        // Finder may supply file reference URLs (file:///.file/id=...).
        .filter_map(|url| url.filePathURL())
        .filter_map(|url| url.to_file_path())
        .filter(|path| path.is_absolute())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::{msg_send, runtime::ProtocolObject};
    use objc2_foundation::{ns_string, NSString};

    #[test]
    fn reads_only_file_urls_from_the_service_pasteboard() {
        // Use a private pasteboard, never the user's clipboard.
        let board = NSPasteboard::pasteboardWithUniqueName();
        let folder = PathBuf::from("/tmp/中文 #100% 目录");
        let file = folder.join("report?.txt");
        let items = NSArray::from_retained_slice(&[
            ProtocolObject::from_retained(NSURL::from_directory_path(&folder).unwrap()),
            ProtocolObject::from_retained(NSURL::from_file_path(&file).unwrap()),
            ProtocolObject::from_retained(
                NSURL::URLWithString(ns_string!("https://example.org/")).unwrap(),
            ),
            ProtocolObject::from_retained(NSString::from_str("/tmp/plain-text")),
        ]);
        assert!(board.writeObjects(&items));
        let paths = selected_paths(&board);
        // SAFETY: releaseGlobally takes no arguments and returns void.
        unsafe {
            let _: () = msg_send![&*board, releaseGlobally];
        }
        assert_eq!(paths, [folder, file]);
    }
}
