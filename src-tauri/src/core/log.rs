//! Program log, one file per day in `<data>\logs`. Each line is sealed by the vault on its own (see
//! [`crate::vault::append_line`]), so the log is unreadable outside NETCOLLECT; the Logs viewer in the app opens it.
use std::sync::Mutex;

static LK: Mutex<()> = Mutex::new(());

pub fn info(m: &str) { write("INFO ", m) }
pub fn warn(m: &str) { write("WARN ", m) }
pub fn error(m: &str) { write("ERROR", m) }

fn write(lvl: &str, m: &str) {
    let now = chrono::Local::now();
    let Some(app) = crate::APP_REF() else { eprintln!("{lvl} {m}"); return };
    let file = app.data_dir.join("logs").join(format!("app-{}.log", now.format("%Y%m%d")));
    let _g = LK.lock().unwrap_or_else(|e| e.into_inner());
    crate::vault::append_line(&file, &format!("{} {} {}", now.format("%Y-%m-%d %H:%M:%S"), lvl, m));
    if cfg!(debug_assertions) {
        eprintln!("{lvl} {m}");
    }
}
