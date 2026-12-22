#[cfg(target_os = "macos")]
mod app_menu;
mod commands;
mod config;
mod directory_watch;
#[cfg(any(target_os = "macos", test))]
mod finder;
#[cfg(target_os = "macos")]
mod finder_service;
mod protocol;
mod server;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

// Alt+D 切换主窗口显示/隐藏:可见且聚焦 → 隐藏;否则 → 显示并聚焦。
// Why: 与托盘左键点击行为保持一致,避免出现"窗口被其它应用挡住时 toggle 直接隐藏"的反直觉。
fn toggle_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let is_visible = w.is_visible().unwrap_or(false);
        let is_minimized = w.is_minimized().unwrap_or(false);
        let is_focused = w.is_focused().unwrap_or(false);
        if is_visible && !is_minimized && is_focused {
            let _ = w.hide();
        } else {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed
                        && shortcut.matches(Modifiers::ALT, Code::KeyD)
                    {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        // 自定义协议:在 webview 里不靠端口加载本机文件,scope 由 ConfigStore 校验。
        // server.rs 的 HTTP 服务仍保留给"复制网络地址"(LAN/外部分享)。
        .register_uri_scheme_protocol(protocol::SCHEME, protocol::handle)
        .setup(|app| {
            // macOS 作为菜单栏应用运行：保留顶部状态栏图标，不在 Dock 中显示。
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            #[cfg(target_os = "macos")]
            app_menu::install(app.handle())?;

            let store = config::ConfigStore::load(app.handle())?;
            let http_state = server::HttpState::new();
            server::spawn(store.snapshot(), http_state.status.clone());
            app.manage(http_state);
            app.manage(store);
            app.manage(directory_watch::DirectoryWatch::new(app.handle().clone()));
            #[cfg(target_os = "macos")]
            {
                app.manage(finder::PendingOpens::default());
                finder_service::install(app.handle());
            }

            // 系统托盘(macOS 菜单栏图标)
            let show_item = MenuItem::with_id(app, "tray_show", "显示窗口", true, None::<&str>)?;
            let reload_item = MenuItem::with_id(app, "tray_reload", "刷新", true, None::<&str>)?;
            let settings_item = MenuItem::with_id(app, "tray_settings", "设置", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&show_item, &reload_item, &settings_item, &quit_item],
            )?;

            let tray_png = image::load_from_memory(include_bytes!("../icons/tray.png"))?
                .to_rgba8();
            let (tw, th) = (tray_png.width(), tray_png.height());
            let tray_icon = tauri::image::Image::new_owned(tray_png.into_raw(), tw, th);

            TrayIconBuilder::with_id("main-tray")
                .icon(tray_icon)
                .icon_as_template(true)
                .tooltip("Haystack")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "tray_show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "tray_reload" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                            let _ = w.eval("location.reload()");
                        }
                    }
                    "tray_settings" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                            let _ = w.eval("document.getElementById('btnSettings')?.click()");
                        }
                    }
                    "tray_quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            // 默认全局快捷键 Alt+D 呼出/隐藏主窗口
            let alt_d = Shortcut::new(Some(Modifiers::ALT), Code::KeyD);
            app.global_shortcut().register(alt_d)?;

            // 关闭按钮 → 隐藏窗口(应用驻留在菜单栏);只有托盘菜单"退出"才真正退出
            if let Some(window) = app.get_webview_window("main") {
                let w = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = w.hide();
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            finder::take_finder_requests,
            commands::can_install_updates,
            commands::list_dir,
            directory_watch::watch_directories,
            commands::search,
            commands::create_file,
            commands::move_path,
            commands::copy_path,
            commands::reveal_in_file_manager,
            commands::open_terminal,
            commands::detect_vcs,
            commands::vcs_update,
            commands::pick_folder,
            config::get_config,
            config::set_config,
            server::get_http_status,
            server::get_local_ip,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
