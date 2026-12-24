//! NETCOLLECT Desktop - the Tauri window, tray icon and the `nc://` protocol that serves the page and its API.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::borrow::Cow;

use tauri::http::{Request, Response};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

const SCHEME: &str = "nc";

/// the windows may only show the program's own page - never navigate to another site
fn own_page(url: &tauri::Url) -> bool {
    match url.scheme() {
        "blob" | "about" => true,
        "http" | "https" => url.host_str() == Some("nc.localhost"),
        s => s == SCHEME && url.host_str() == Some("localhost"),
    }
}

fn page_url() -> tauri::Url {
    // WebView2 (Windows) and WebKitGTK/Android serve custom protocols differently
    let u = if cfg!(any(windows, target_os = "android")) { format!("http://{SCHEME}.localhost/") } else { format!("{SCHEME}://localhost/") };
    u.parse().unwrap()
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// answers one request of the page: the page itself, its icon, or an /api/ call (on a worker thread)
fn serve(app: &AppHandle, req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let uri = req.uri().clone();
    let path = uri.path().to_string();
    let method = req.method().as_str().to_uppercase();
    let reply = |status: u16, ctype: &str, body: Vec<u8>| {
        Response::builder()
            .status(status)
            .header("Content-Type", ctype)
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .body(Cow::Owned(body))
            .unwrap()
    };
    if method == "GET" && (path == "/" || path == "/index.html") {
        let html = app
            .asset_resolver()
            .get("index.html".into())
            .map(|a| String::from_utf8_lossy(&a.bytes).into_owned())
            .unwrap_or_else(|| "<h1>index.html missing - reinstall</h1>".into());
        let (html, csp) = ncore::api::page(&html);
        let mut r = reply(200, "text/html; charset=utf-8", html.into_bytes());
        r.headers_mut().insert("Content-Security-Policy", csp.parse().unwrap());
        return r;
    }
    if method == "GET" && path == "/favicon.ico" {
        return reply(200, "image/x-icon", include_bytes!("../icons/icon.ico").to_vec());
    }
    let q = ncore::api::parse_query(uri.query().unwrap_or(""));
    let tok = req.headers().get("X-STP-Token").and_then(|v| v.to_str().ok()).map(str::to_string);
    let r = ncore::api::handle(&method, &path, &q, tok.as_deref(), req.body());
    reply(r.status, r.ctype, r.body)
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open NETCOLLECT", true, None::<&str>)?;
    let data = MenuItem::with_id(app, "data", "Open data folder", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let exit = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &data, &sep, &exit])?;
    TrayIconBuilder::with_id("tray")
        .icon(app.default_window_icon().cloned().expect("icon"))
        .tooltip("NETCOLLECT Desktop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_main(app),
            "data" => ncore::sys::open_folder(&ncore::app().data_dir),
            "exit" => {
                // same checks as the Quit button (unsaved layout, running job); the page then asks the program to quit
                show_main(app);
                let asked = app.get_webview_window("main").map(|w| w.eval("window.__ncQuit ? window.__ncQuit() : fetch('/api/quit',{method:'POST',headers:{'X-STP-Token':(window.__APP__||{}).token}})").is_ok());
                if asked != Some(true) { ncore::api::quit(); }
            }
            _ => {}
        })
        .on_tray_icon_event(|t, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } | TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = ev {
                show_main(t.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// WebView2 runs the page in its own processes. If one of them fails, log it and load the page again
/// (the project is saved by the program, so nothing is lost) instead of leaving a white window.
#[cfg(windows)]
fn watch_webview(w: &tauri::WebviewWindow) {
    let _ = w.with_webview(|pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND;
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        let handler = webview2_com::ProcessFailedEventHandler::create(Box::new(|wv, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND(-1);
            if let Some(a) = args { let _ = a.ProcessFailedKind(&mut kind); }
            let what = match kind.0 { 0 => "browser process exited", 1 => "page process exited", 2 => "page stopped responding", 3 => "frame process exited", _ => "a WebView2 process failed" };
            ncore::log::error(&format!("WebView2: {what} (kind {}) - reloading the page", kind.0));
            if let Some(wv) = wv { let _ = wv.Reload(); }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_ProcessFailed(&handler, &mut token);
    });
}
#[cfg(not(windows))]
fn watch_webview(_w: &tauri::WebviewWindow) {}

fn main() {
    // started by ssh as SSH_ASKPASS (double-click SSH with a saved login): print the password and leave
    if let Some(code) = ncore::terminal::askpass_main() {
        std::process::exit(code);
    }
    ncore::crash::install();
    let background = std::env::args().any(|a| a == "--background");

    tauri::Builder::default()
        // a second start opens the window of the running copy
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol(SCHEME, |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            let path = req.uri().path().to_string();
            let spawned = std::thread::Builder::new().name("api".into()).stack_size(8 << 20).spawn(move || {
                let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| serve(&app, req)));
                responder.respond(r.unwrap_or_else(|_| {
                    ncore::log::error(&format!("{path}: internal error"));
                    Response::builder().status(500).header("Content-Type", "application/json").body(Cow::Owned(br#"{"error":"internal error - see the log"}"#.to_vec())).unwrap()
                }));
            });
            if let Err(e) = spawned { ncore::log::error(&format!("could not start a request thread: {e}")); }
        })
        .setup(move |app| {
            let (data, local) = ncore::default_dirs();
            ncore::init(data, local);
            let h = app.handle().clone();
            let h2 = app.handle().clone();
            let h3 = app.handle().clone();
            let h4 = app.handle().clone();
            let h5 = app.handle().clone();
            ncore::set_hooks(ncore::Hooks {
                quit: Box::new(move || {
                    let h = h.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(300));
                        h.exit(0);
                    });
                    // never leave a copy behind
                    std::thread::spawn(|| {
                        std::thread::sleep(std::time::Duration::from_secs(5));
                        std::process::exit(0);
                    });
                }),
                save_dialog: Box::new(move |name| {
                    let mut d = h2.dialog().file().set_file_name(name);
                    if let Some(ext) = std::path::Path::new(name).extension().and_then(|e| e.to_str()) {
                        d = d.add_filter(ext.to_uppercase(), &[ext]).add_filter("All files", &["*"]);
                    }
                    if let Some(w) = h2.get_webview_window("main") {
                        d = d.set_parent(&w);
                    }
                    d.blocking_save_file().and_then(|p| p.into_path().ok())
                }),
                open_dialog: Box::new(move |title, exts| {
                    let mut d = h4.dialog().file().set_title(title);
                    if !exts.is_empty() { d = d.add_filter("Firmware images", exts).add_filter("All files", &["*"]); }
                    if let Some(w) = h4.get_webview_window("main") {
                        d = d.set_parent(&w);
                    }
                    d.blocking_pick_file().and_then(|p| p.into_path().ok())
                }),
                open_window: Box::new(move |what, arg| {
                    if what != "ping" { return Err("unknown window".into()); }
                    if let Some(w) = h3.get_webview_window("ping") {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                        return Ok(());
                    }
                    let mut url = page_url();
                    url.set_fragment(Some(&format!("pingwin={arg}")));
                    WebviewWindowBuilder::new(&h3, "ping", WebviewUrl::CustomProtocol(url))
                        .title("NETCOLLECT - Ping")
                        .inner_size(1180.0, 640.0)
                        .min_inner_size(600.0, 300.0)
                        .on_navigation(|u| own_page(u))
                        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                        .build()
                        .map(|_| ())
                        .map_err(|e| e.to_string())
                }),
                alerts: Box::new(move |open, fresh| {
                    if let Some(t) = h5.tray_by_id("tray") {
                        let tip = if open == 0 { "NETCOLLECT Desktop".to_string() } else { format!("NETCOLLECT Desktop - {open} alert(s) to review") };
                        let _ = t.set_tooltip(Some(tip));
                    }
                    if fresh > 0 {
                        use tauri_plugin_notification::NotificationExt;
                        let body = format!("A scheduled collect found {fresh} change(s) on the network. Open NETCOLLECT to review them.");
                        if let Err(e) = h5.notification().builder().title("NETCOLLECT").body(body).show() { ncore::log::warn(&format!("notification: {e}")); }
                    }
                }),
            });
            tray(app.handle())?;
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::CustomProtocol(page_url()))
                .title("NETCOLLECT")
                .inner_size(1560.0, 980.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .visible(!background)
                // without this WebView2 swallows a touchpad pinch, and the topology cannot zoom with it.
                // The page itself stops the browser from zooming the whole window (web/app3.js).
                .zoom_hotkeys_enabled(true)
                .on_navigation(|u| { let ok = own_page(u); if !ok { ncore::log::warn(&format!("blocked navigation to {u}")); } ok })
                .on_new_window(|u, _| { ncore::log::warn(&format!("blocked a new window for {u}")); tauri::webview::NewWindowResponse::Deny })
                .build()?;
            watch_webview(&win);
            Ok(())
        })
        .on_window_event(|w, ev| {
            // closing the window keeps the program in the tray (schedules keep running); Quit or the tray's Exit stops it
            // the ping window really closes, and its ping stops with it
            if w.label() != "main" {
                if let WindowEvent::Destroyed = ev {
                    if w.label() == "ping" { ncore::ping::stop(); ncore::log::info("ping window closed - ping stopped"); }
                }
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = ev {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building NETCOLLECT Desktop")
        .run(|_app, ev| match ev {
            RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
            RunEvent::Exit => ncore::log::info("Exit"),
            _ => {}
        });
}
