//! Continuous ping (ICMP echo) for troubleshooting. Read-only: only echo requests are sent. Results are kept in memory.
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Local};
use serde_json::{json, Value};

use crate::sys;

// Limits that keep a large run light: at most MAX_DEVICES targets, MAX_IN_FLIGHT echo requests at the same time,
// and at most MAX_PER_SECOND pings per second in total (the interval is stretched if needed).
pub const MAX_DEVICES: usize = 1024;
pub const MAX_IN_FLIGHT: usize = 64;
pub const MAX_PER_SECOND: usize = 400;
/// the last results per device kept for the graph (reply time in ms, -1 = no reply)
pub const HIST: usize = 180;

#[derive(Clone, Default)]
struct PStat {
    ip: String,
    sent: i64, ok: i64, fail: i64,
    last_ms: i64, min_ms: i64, max_ms: i64,
    sum_ms: f64,
    ttl: i32, consec_fail: i64, max_consec_fail: i64,
    last_status: String,
    last_ok: Option<DateTime<Local>>, last_time: Option<DateTime<Local>>, last_fail: Option<DateTime<Local>>,
    hist: std::collections::VecDeque<i64>,
}

struct St {
    stats: Vec<Arc<Mutex<PStat>>>,
    running: bool,
    run_id: u64,
    interval_ms: u64, timeout_ms: u32, size: usize, count: i64,
    started: Option<DateTime<Local>>, stopped: Option<DateTime<Local>>,
}
static S: Mutex<St> = Mutex::new(St { stats: vec![], running: false, run_id: 0, interval_ms: 1000, timeout_ms: 1000, size: 32, count: 1000, started: None, stopped: None });

pub fn start(ips: Vec<String>, interval_sec: f64, total: i64, timeout: i64, bytes: i64) {
    let my;
    {
        let mut s = S.lock().unwrap();
        s.running = false;
        s.run_id += 1;
        s.interval_ms = ((interval_sec * 1000.0) as i64).max(200) as u64;
        s.timeout_ms = timeout.clamp(200, 10000) as u32;
        s.size = bytes.clamp(0, 1472) as usize;
        s.count = total.max(0);
        let mut seen = std::collections::HashSet::new();
        s.stats = ips.into_iter().filter(|ip| seen.insert(ip.clone())).take(MAX_DEVICES)
            .map(|ip| Arc::new(Mutex::new(PStat { ip, last_ms: -1, min_ms: -1, max_ms: -1, ttl: -1, ..Default::default() }))).collect();
        s.started = Some(Local::now());
        s.stopped = None;
        s.running = true;
        my = s.run_id;
    }
    std::thread::Builder::new().name("ping".into()).spawn(move || run_loop(my)).unwrap();
}
pub fn stop() {
    let mut s = S.lock().unwrap();
    if s.running { s.running = false; s.run_id += 1; s.stopped = Some(Local::now()); }
}
pub fn reset() {
    let mut s = S.lock().unwrap();
    s.running = false; s.run_id += 1; s.stats.clear(); s.started = None; s.stopped = None;
}

fn alive(my: u64) -> bool { let s = S.lock().unwrap(); s.running && s.run_id == my }

fn run_loop(my: u64) {
    let (list, timeout, size, count, iv) = {
        let mut s = S.lock().unwrap();
        let iv = s.interval_ms.max(((s.stats.len() as f64) * 1000.0 / MAX_PER_SECOND as f64).ceil() as u64);
        if s.run_id == my { s.interval_ms = iv; }
        (s.stats.clone(), s.timeout_ms, s.size, s.count, iv)
    };
    let mut round = 0i64;
    loop {
        if !alive(my) { return; }
        if count > 0 && round >= count {
            let mut s = S.lock().unwrap();
            if s.run_id == my { s.running = false; s.stopped = Some(Local::now()); }
            return;
        }
        round += 1;
        let t0 = Instant::now();
        // one round: every device once, at most MAX_IN_FLIGHT at the same time
        let next = AtomicUsize::new(0);
        std::thread::scope(|sc| {
            for _ in 0..MAX_IN_FLIGHT.min(list.len()).max(1) {
                sc.spawn(|| loop {
                    let k = next.fetch_add(1, Ordering::SeqCst);
                    if k >= list.len() { break; }
                    let ip = list[k].lock().unwrap().ip.clone();
                    let r = sys::ping(&ip, timeout, size);
                    record(my, &list[k], r);
                });
            }
        });
        let mut wait = iv as i64 - t0.elapsed().as_millis() as i64;
        // sleep in small steps so stop() takes effect quickly
        while wait > 0 {
            if !alive(my) { return; }
            std::thread::sleep(Duration::from_millis(wait.min(100) as u64));
            wait -= 100;
        }
    }
}

fn record(my: u64, st: &Arc<Mutex<PStat>>, r: sys::PingReply) {
    {
        let s = S.lock().unwrap();
        if s.run_id != my && s.running { return; }
    }
    let now = Local::now();
    let mut x = st.lock().unwrap();
    x.sent += 1;
    x.last_time = Some(now);
    if x.hist.len() >= HIST { x.hist.pop_front(); }
    x.hist.push_back(if r.ok { r.ms.max(0) } else { -1 });
    if r.ok {
        x.ok += 1; x.last_ok = Some(now); x.last_ms = r.ms; x.sum_ms += r.ms as f64;
        if x.min_ms < 0 || r.ms < x.min_ms { x.min_ms = r.ms; }
        if r.ms > x.max_ms { x.max_ms = r.ms; }
        if r.ttl >= 0 { x.ttl = r.ttl; }
        x.consec_fail = 0;
        x.last_status = "Success".into();
    } else {
        x.fail += 1; x.last_fail = Some(now); x.consec_fail += 1; x.last_ms = -1;
        if x.consec_fail > x.max_consec_fail { x.max_consec_fail = x.consec_fail; }
        x.last_status = r.status;
    }
}

fn t(d: &Option<DateTime<Local>>) -> Value {
    match d { Some(d) => json!(d.format("%Y-%m-%dT%H:%M:%S%.3f%:z").to_string()), None => Value::Null }
}

pub fn status() -> Value {
    let s = S.lock().unwrap();
    let rows: Vec<Value> = s.stats.iter().map(|x| {
        let x = x.lock().unwrap();
        json!({ "ip": x.ip, "sent": x.sent, "ok": x.ok, "fail": x.fail, "lastMs": x.last_ms, "minMs": x.min_ms, "maxMs": x.max_ms,
            "avgMs": if x.ok > 0 { (x.sum_ms / x.ok as f64 * 10.0).round() / 10.0 } else { -1.0 }, "ttl": x.ttl, "status": x.last_status,
            "consecFail": x.consec_fail, "maxConsecFail": x.max_consec_fail, "lastOk": t(&x.last_ok), "lastTime": t(&x.last_time), "lastFail": t(&x.last_fail), "hist": x.hist })
    }).collect();
    json!({ "running": s.running, "intervalMs": s.interval_ms, "count": s.count, "timeoutMs": s.timeout_ms, "size": s.size,
        "started": t(&s.started), "stopped": t(&s.stopped), "now": t(&Some(Local::now())), "maxDevices": MAX_DEVICES,
        "maxInFlight": MAX_IN_FLIGHT, "maxPerSecond": MAX_PER_SECOND, "histLen": HIST, "rows": rows })
}

/// one echo to each address (up to 1024), 1.2 s timeout: ip -> ms (-1 = no reply)
pub fn once(ips: Vec<String>) -> Value {
    let res = Mutex::new(serde_json::Map::new());
    let next = AtomicUsize::new(0);
    std::thread::scope(|sc| {
        for _ in 0..256.min(ips.len()).max(1) {
            sc.spawn(|| loop {
                let k = next.fetch_add(1, Ordering::SeqCst);
                if k >= ips.len() { break; }
                let r = sys::ping(&ips[k], 1200, 32);
                res.lock().unwrap().insert(ips[k].clone(), json!(if r.ok { r.ms } else { -1 }));
            });
        }
    });
    let m = res.into_inner().unwrap();
    let mut out = serde_json::Map::new();
    for ip in &ips { out.insert(ip.clone(), m.get(ip).cloned().unwrap_or(json!(-1))); }
    json!({ "results": out })
}
