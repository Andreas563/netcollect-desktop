use rand::RngCore;
use regex::Regex;
use serde_json::{Map, Value};

pub type Obj = Map<String, Value>;

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    b
}
pub fn random_hex(n: usize) -> String {
    random_bytes(n).iter().map(|b| format!("{b:02x}")).collect()
}

/// like C# Convert.ToString on a JSON value: strings as-is, numbers/bools as text, null/missing ""
pub fn s(o: &Obj, k: &str) -> String {
    match o.get(k) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(x)) => x.clone(),
        Some(Value::Bool(b)) => if *b { "True".into() } else { "False".into() },
        Some(Value::Number(n)) => n.to_string(),
        Some(v) => v.to_string(),
    }
}
pub fn sv(v: &Value, k: &str) -> String {
    v.as_object().map(|o| s(o, k)).unwrap_or_default()
}
pub fn i(o: &Obj, k: &str, def: i64) -> i64 {
    match o.get(k) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)).unwrap_or(def),
        Some(Value::String(x)) => x.trim().parse().unwrap_or(def),
        _ => def,
    }
}
pub fn f(o: &Obj, k: &str, def: f64) -> f64 {
    match o.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(def),
        Some(Value::String(x)) => x.trim().parse().unwrap_or(def),
        _ => def,
    }
}
pub fn b(o: &Obj, k: &str) -> bool {
    matches!(o.get(k), Some(Value::Bool(true)))
}
/// list of objects
pub fn l(o: &Obj, k: &str) -> Vec<Obj> {
    match o.get(k) {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_object().cloned()).collect(),
        _ => vec![],
    }
}
/// list of strings (trimmed)
pub fn l2(o: &Obj, k: &str) -> Vec<String> {
    match o.get(k) {
        Some(Value::Array(a)) => a
            .iter()
            .filter(|x| !x.is_null())
            .map(|x| match x {
                Value::String(s) => s.trim().to_string(),
                v => v.to_string().trim().to_string(),
            })
            .collect(),
        _ => vec![],
    }
}

#[macro_export]
macro_rules! obj {
    ($($k:expr => $v:expr),* $(,)?) => {{
        #[allow(unused_mut)]
        let mut m = serde_json::Map::new();
        $( m.insert(($k).to_string(), serde_json::json!($v)); )*
        m
    }};
}

pub fn safe_name(x: &str) -> String {
    static RX: once_cell::sync::Lazy<Regex> = once_cell::sync::Lazy::new(|| Regex::new(r"[^\w\-. ]").unwrap());
    let r = RX.replace_all(x, "_");
    let t = r.trim_matches(|c| c == ' ' || c == '.');
    if t.is_empty() { "unknown".into() } else { t.to_string() }
}

pub fn ip_key(ip: &str) -> String {
    ip.split('.').map(|p| format!("{p:0>3}")).collect::<Vec<_>>().join(".")
}

pub fn is_ipv4(x: &str) -> bool {
    static RX: once_cell::sync::Lazy<Regex> = once_cell::sync::Lazy::new(|| Regex::new(r"^\d{1,3}(\.\d{1,3}){3}$").unwrap());
    RX.is_match(x)
}
pub fn is_host(x: &str) -> bool {
    static RX: once_cell::sync::Lazy<Regex> = once_cell::sync::Lazy::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9.\-]*$").unwrap());
    RX.is_match(x)
}

pub fn now_s() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// text cut to n characters with "..."
pub fn trunc(x: &str, n: usize) -> String {
    if x.chars().count() > n {
        format!("{}...", x.chars().take(n).collect::<String>())
    } else {
        x.to_string()
    }
}

/// CSV field "..." with doubled quotes. Text that a spreadsheet would run as a formula ("=...", "@...") gets a ' in
/// front: names and banners come from the network. Same rule as csvCell in web/app1.js.
pub fn csv(v: &str) -> String {
    let v = if v.starts_with(['=', '+', '-', '@', '\t', '\r']) && v.parse::<f64>().is_err() { &format!("'{v}") } else { v };
    format!("\"{}\"", v.replace('"', "\"\""))
}

/// Write a file atomically: temp file, flushed to the disk, then renamed. Without the flush a power cut right after the
/// rename can leave an empty file. The rename is tried again when antivirus or a backup program holds the old file.
pub fn write_atomic(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|e| e.to_str()).unwrap_or("")
    ));
    {
        use std::io::Write;
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    let r = retry(|| std::fs::rename(&tmp, path));
    if r.is_err() { let _ = std::fs::remove_file(&tmp); }
    r
}

/// Read a file, trying again for about a second when another program (antivirus, backup) holds it.
/// `None` means that the file does not exist; every other failure is an error and never looks like "no file".
pub fn read_file(path: &std::path::Path) -> std::io::Result<Option<Vec<u8>>> {
    match retry(|| std::fs::read(path)) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}
fn retry<T>(f: impl Fn() -> std::io::Result<T>) -> std::io::Result<T> {
    for _ in 0..5 {
        match f() {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => std::thread::sleep(std::time::Duration::from_millis(200)),
            r => return r,
        }
    }
    f()
}

/// UTF-8 with BOM (like the C# UTF8Encoding(true)), for CSV files Excel opens
pub fn write_bom(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    let mut v = vec![0xEF, 0xBB, 0xBF];
    v.extend_from_slice(text.as_bytes());
    std::fs::write(path, v)
}

pub fn read_json_obj(path: &std::path::Path) -> Obj {
    match std::fs::read_to_string(path) {
        Ok(t) => match serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')) {
            Ok(Value::Object(o)) => o,
            Ok(_) => Obj::new(),
            Err(e) => {
                crate::log::error(&format!("{}: {e}", path.display()));
                Obj::new()
            }
        },
        Err(_) => Obj::new(),
    }
}

pub fn fmt_secs(ms: u128) -> String {
    format!("{:.1}", ms as f64 / 1000.0)
}
