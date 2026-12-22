//! Finder → 服务 → 在 Haystack 中打开。只读取这次服务请求的文件 URL。
use std::path::PathBuf;

use objc2::{define_class, msg_send, rc::Retained, ClassType, DefinedClass, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSPasteboard, NSPasteboardURLReadingFileURLsOnlyKey, NSUpdateDynamicServices,
};
use objc2_foundation::{
    ns_string, MainThreadMarker, NSArray, NSDictionary, NSNumber, NSObject, NSString, NSURL,
};
use tauri::AppHandle;

fn selected_paths(pasteboard: &NSPasteboard) -> Vec<PathBuf> {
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

define_class!(
    // SAFETY: NSObject has no subclassing requirements. AppKit calls the
    // service on the main thread, with the selector advertised in Info.plist.
    #[unsafe(super = NSObject)]
    #[thread_kind = MainThreadOnly]
    #[ivars = AppHandle]
    struct HaystackFinderService;

    impl HaystackFinderService {
        #[unsafe(method(openInHaystack:userData:error:))]
        fn open_in_haystack(
            &self,
            pasteboard: &NSPasteboard,
            _user_data: Option<&NSString>,
            error: *mut *const NSString,
        ) {
            let paths = selected_paths(pasteboard);
            if !paths.is_empty() {
                crate::finder::enqueue(self.ivars(), paths);
            } else if !error.is_null() {
                // SAFETY: AppKit supplies a writable NSString **. The literal is static.
                unsafe { error.write(ns_string!("请在访达中选择文件或文件夹。")) };
            }
        }
    }
);

pub fn install(app: &AppHandle) {
    let mtm = MainThreadMarker::new().expect("macOS setup must run on the main thread");
    let provider = HaystackFinderService::alloc(mtm).set_ivars(app.clone());
    // SAFETY: NSObject's init takes no arguments. NSApplication retains the
    // provider, which implements the standard service selector above.
    unsafe {
        let provider: Retained<HaystackFinderService> = msg_send![super(provider), init];
        NSApplication::sharedApplication(mtm).setServicesProvider(Some(&provider));
    }
    NSUpdateDynamicServices();
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::runtime::ProtocolObject;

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
