//! Only the Finder open service belongs to the windowed application.
use haystack_finder::selected_paths;
use objc2::{define_class, msg_send, rc::Retained, DefinedClass, MainThreadOnly};
use objc2_app_kit::{NSApplication, NSPasteboard, NSUpdateDynamicServices};
use objc2_foundation::{ns_string, MainThreadMarker, NSBundle, NSObject, NSString, NSURL};
use tauri::AppHandle;

define_class!(
    // SAFETY: NSObject has no subclassing requirements. AppKit calls the
    // services on the main thread with the selectors advertised in Info.plist.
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

// Finder can invoke the copy service even when Haystack isn't running.
// Register the bundled helper in place, without opening it or installing
// a second copy in the user's Library/Services directory.
#[link(name = "CoreServices", kind = "framework")]
extern "C" {
    fn LSRegisterURL(url: *const NSURL, update: u8) -> i32;
}

fn register_copy_service() {
    let Some(bundle) = NSBundle::mainBundle().bundleURL().to_file_path() else {
        return;
    };
    let helper = bundle.join("Contents/Helpers/HaystackCopyPath.app");
    if !helper.is_dir() {
        return; // cargo run has no app bundle.
    }
    if let Some(url) = NSURL::from_directory_path(&helper) {
        // SAFETY: NSURL is toll-free bridged with CFURL. The URL outlives the call.
        let status = unsafe { LSRegisterURL(&*url, 1) };
        if status != 0 {
            eprintln!("Failed to register Finder copy service ({status})");
        }
    }
}

pub fn install(app: &AppHandle) {
    let mtm = MainThreadMarker::new().expect("macOS setup must run on the main thread");
    let provider = HaystackFinderService::alloc(mtm).set_ivars(app.clone());
    // SAFETY: NSObject's init takes no arguments. NSApplication retains the
    // provider, which implements the standard service selectors above.
    unsafe {
        let provider: Retained<HaystackFinderService> = msg_send![super(provider), init];
        NSApplication::sharedApplication(mtm).setServicesProvider(Some(&provider));
    }
    register_copy_service();
    NSUpdateDynamicServices();
}
