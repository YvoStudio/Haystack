//! Background-only Finder service. Running it must never launch a Tauri window.
#[cfg(target_os = "macos")]
mod macos {
    use std::cell::Cell;
    use std::time::{Duration, Instant};

    use haystack_finder::selected_paths;
    use objc2::{
        define_class, msg_send,
        rc::{autoreleasepool, Retained},
        DefinedClass, MainThreadOnly,
    };
    use objc2_app_kit::{
        NSPasteboard, NSPasteboardTypeString, NSRegisterServicesProvider,
        NSUnregisterServicesProvider,
    };
    use objc2_foundation::{ns_string, MainThreadMarker, NSDate, NSObject, NSRunLoop, NSString};

    fn copy_absolute_paths(
        selection: &NSPasteboard,
        clipboard: &NSPasteboard,
    ) -> Result<(), &'static NSString> {
        let paths = selected_paths(selection);
        if paths.is_empty() {
            return Err(ns_string!("请在访达中选择文件或文件夹。"));
        }

        // Preserve the selected name, including symlinks, without resolving or opening it.
        let lines = paths
            .iter()
            .map(|path| path.to_str())
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| ns_string!("路径不是有效的 UTF-8。"))?;
        let text = NSString::from_str(&lines.join("\n"));
        clipboard.clearContents();
        // SAFETY: AppKit provides this immutable pasteboard type constant.
        if !clipboard.setString_forType(&text, unsafe { NSPasteboardTypeString }) {
            return Err(ns_string!("无法将路径写入剪贴板。"));
        }
        Ok(())
    }

    define_class!(
        // SAFETY: NSObject has no subclassing requirements. The selector matches Info.plist.
        #[unsafe(super = NSObject)]
        #[thread_kind = MainThreadOnly]
        #[ivars = Cell<Instant>]
        struct HaystackCopyPathService;

        impl HaystackCopyPathService {
            #[unsafe(method(copyAbsolutePath:userData:error:))]
            fn copy_absolute_path(
                &self,
                pasteboard: &NSPasteboard,
                _user_data: Option<&NSString>,
                error: *mut *const NSString,
            ) {
                self.ivars().set(Instant::now());
                if let Err(message) = copy_absolute_paths(pasteboard, &NSPasteboard::generalPasteboard()) {
                    if !error.is_null() {
                        // SAFETY: AppKit supplies a writable NSString **. The message is static.
                        unsafe { error.write(message) };
                    }
                }
            }
        }
    );

    pub fn run() {
        autoreleasepool(|_| {
            let mtm = MainThreadMarker::new().expect("Services run on the main thread");
            let provider = HaystackCopyPathService::alloc(mtm).set_ivars(Cell::new(Instant::now()));
            let port = ns_string!("HaystackCopyPath");
            // SAFETY: NSObject's init takes no arguments. Keep the provider alive
            // on this thread until the registered port is removed.
            let provider: Retained<HaystackCopyPathService> =
                unsafe { msg_send![super(provider), init] };
            unsafe { NSRegisterServicesProvider(Some(&provider), port) };

            // Allow repeated copies without leaving a permanent second process.
            let run_loop = NSRunLoop::currentRunLoop();
            let idle = Duration::from_secs(15);
            while let Some(remaining) = idle.checked_sub(provider.ivars().get().elapsed()) {
                autoreleasepool(|_| {
                    run_loop.runUntilDate(&NSDate::dateWithTimeIntervalSinceNow(
                        remaining.as_secs_f64(),
                    ));
                });
            }
            NSUnregisterServicesProvider(port);
        });
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use objc2::runtime::ProtocolObject;
        use objc2_foundation::{NSArray, NSURL};
        use std::path::PathBuf;

        #[test]
        fn copies_full_names_and_multiple_paths_without_overwriting_on_empty_input() {
            let selection = NSPasteboard::pasteboardWithUniqueName();
            let clipboard = NSPasteboard::pasteboardWithUniqueName();
            // SAFETY: This is AppKit's immutable plain-text type.
            let text_type = unsafe { NSPasteboardTypeString };
            let read = || clipboard.stringForType(text_type).unwrap().to_string();
            let folder = PathBuf::from("/tmp/测试 #100% 目录");
            let file = folder.join("报告 v7.1.docx");
            let file_url = || ProtocolObject::from_retained(NSURL::from_file_path(&file).unwrap());

            assert!(selection.writeObjects(&NSArray::from_retained_slice(&[file_url()])));
            copy_absolute_paths(&selection, &clipboard).unwrap();
            assert_eq!(read(), "/tmp/测试 #100% 目录/报告 v7.1.docx");

            selection.clearContents();
            let items = NSArray::from_retained_slice(&[
                file_url(),
                ProtocolObject::from_retained(NSURL::from_directory_path(&folder).unwrap()),
            ]);
            assert!(selection.writeObjects(&items));
            copy_absolute_paths(&selection, &clipboard).unwrap();
            let expected = "/tmp/测试 #100% 目录/报告 v7.1.docx\n/tmp/测试 #100% 目录";
            assert_eq!(read(), expected);

            selection.clearContents();
            assert!(copy_absolute_paths(&selection, &clipboard).is_err());
            assert_eq!(read(), expected);
            // SAFETY: Both are private test pasteboards, never the user's clipboard.
            unsafe {
                let _: () = msg_send![&*selection, releaseGlobally];
                let _: () = msg_send![&*clipboard, releaseGlobally];
            }
        }
    }
}

fn main() {
    #[cfg(target_os = "macos")]
    macos::run();
}
