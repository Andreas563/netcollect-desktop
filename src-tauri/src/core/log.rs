use std::io::Write;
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
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = write!(f, "{} {} {}\r\n", now.format("%Y-%m-%d %H:%M:%S"), lvl, m);
    }
    if cfg!(debug_assertions) {
        eprintln!("{lvl} {m}");
    }
}
