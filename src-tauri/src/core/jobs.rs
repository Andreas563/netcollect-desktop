//! Background jobs (scan, collect) that the page polls with /api/job.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::util::Obj;

pub const MAX_LOGINS: usize = 48;
/// stack per worker thread (the Rust default is 2 MB)
pub const STACK: usize = 8 << 20;

#[derive(Default)]
pub struct JobData {
    pub state: String,
    pub total: i64,
    pub done: i64,
    pub items: Vec<Arc<Mutex<Obj>>>,
    pub log: Vec<String>,
    pub outputs: Vec<Value>,
    pub result_file: String,
    finished: Option<Instant>,
}

pub struct Job {
    pub id: String,
    pub kind: String,
    pub site_id: String,
    pub site_name: String,
    pub cancel: AtomicBool,
    pub d: Mutex<JobData>,
    pub scheduled: AtomicBool,
    /// collect: every switch logs in at once; this limits how many run their commands at the same time ("Parallel sessions")
    pub gate: Mutex<Option<Arc<Gate>>>,
}

impl Job {
    pub fn cancelled(&self) -> bool { self.cancel.load(Ordering::SeqCst) }
    pub fn state(&self) -> String { self.d.lock().unwrap().state.clone() }
    pub fn set_state(&self, s: &str) {
        let mut d = self.d.lock().unwrap();
        d.state = s.to_string();
        d.finished = (s != "running").then(Instant::now);
    }
    pub fn add_log(&self, m: &str) {
        let line = format!("{}  {}", chrono::Local::now().format("%H:%M:%S"), m);
        self.d.lock().unwrap().log.push(line);
        crate::log::info(&format!("[{} {}] {}", self.kind, self.id, m));
    }
    pub fn set(&self, item: &Arc<Mutex<Obj>>, status: &str, msg: &str) {
        let mut i = item.lock().unwrap();
        i.insert("status".into(), json!(status));
        i.insert("msg".into(), json!(msg));
    }
    pub fn add_item(&self, o: Obj) -> Arc<Mutex<Obj>> {
        let a = Arc::new(Mutex::new(o));
        self.d.lock().unwrap().items.push(a.clone());
        a
    }
    pub fn inc_done(&self) { self.d.lock().unwrap().done += 1; }
    pub fn items_copy(&self) -> Vec<Obj> {
        let items: Vec<_> = self.d.lock().unwrap().items.clone();
        items.iter().map(|i| i.lock().unwrap().clone()).collect()
    }
    pub fn snapshot(&self, out_since: usize, log_since: usize) -> Value {
        let (items, d) = {
            let d = self.d.lock().unwrap();
            // collected texts are handed out in portions (at most ~6 MB, at least one), so one poll never
            // builds a huge reply when many big switches finish at once; "more" tells the page to ask again
            let (mut outs, mut size) = (Vec::new(), 0usize);
            for o in d.outputs.iter().skip(out_since) {
                let n = o.get("text").and_then(|t| t.as_str()).map(|t| t.len()).unwrap_or(0);
                if !outs.is_empty() && size + n > OUT_PORTION { break; }
                size += n;
                outs.push(o);
            }
            let next = out_since.min(d.outputs.len()) + outs.len();
            (d.items.clone(), json!({
                "state": d.state, "total": d.total, "done": d.done,
                "log": d.log.iter().skip(log_since).collect::<Vec<_>>(), "logCount": d.log.len(),
                "outputs": outs, "outCount": next, "more": next < d.outputs.len(),
                "resultFile": d.result_file,
            }))
        };
        let mut o = d.as_object().unwrap().clone();
        o.insert("id".into(), json!(self.id));
        o.insert("type".into(), json!(self.kind));
        o.insert("siteId".into(), json!(self.site_id));
        o.insert("items".into(), Value::Array(items.iter().map(|i| Value::Object(i.lock().unwrap().clone())).collect()));
        Value::Object(o)
    }
}

const OUT_PORTION: usize = 6 * 1024 * 1024;

/// counting semaphore (SemaphoreSlim)
pub struct Gate {
    n: Mutex<usize>,
    cv: Condvar,
}
impl Gate {
    pub fn new(n: usize) -> Self { Gate { n: Mutex::new(n), cv: Condvar::new() } }
    pub fn wait_ms(&self, ms: u64) -> bool {
        let mut g = self.n.lock().unwrap();
        if *g == 0 && ms > 0 {
            g = self.cv.wait_timeout_while(g, Duration::from_millis(ms), |n| *n == 0).unwrap().0;
        }
        if *g > 0 { *g -= 1; true } else { false }
    }
    pub fn release(&self) {
        *self.n.lock().unwrap() += 1;
        self.cv.notify_one();
    }
}

static ALL: once_cell::sync::Lazy<Mutex<HashMap<String, Arc<Job>>>> = once_cell::sync::Lazy::new(|| Mutex::new(HashMap::new()));

pub fn create(kind: &str, site_id: &str, site_name: &str) -> Arc<Job> {
    let j = Arc::new(Job {
        id: crate::util::random_hex(5),
        kind: kind.into(),
        site_id: site_id.into(),
        site_name: site_name.into(),
        cancel: AtomicBool::new(false),
        d: Mutex::new(JobData { state: "running".into(), ..Default::default() }),
        scheduled: AtomicBool::new(false),
        gate: Mutex::new(None),
    });
    prune(KEEP_FINISHED);
    ALL.lock().unwrap().insert(j.id.clone(), j.clone());
    j
}
/// how long a finished job can still be read by the page
pub const KEEP_FINISHED: Duration = Duration::from_secs(30 * 60);
/// Forgets jobs that finished a while ago. They hold every collected text, and the program runs in the tray for weeks.
pub fn prune(keep: Duration) {
    ALL.lock().unwrap().retain(|_, j| j.d.lock().unwrap().finished.is_none_or(|t| t.elapsed() < keep));
}
pub fn get(id: &str) -> Option<Arc<Job>> { ALL.lock().unwrap().get(id).cloned() }
pub fn cancel_all() { for j in ALL.lock().unwrap().values() { j.cancel.store(true, Ordering::SeqCst); } }
pub fn any_running(kind: &str) -> bool { ALL.lock().unwrap().values().any(|j| j.kind == kind && j.state() == "running") }

pub fn start<F: FnOnce() -> Result<(), String> + Send + 'static>(j: &Arc<Job>, work: F) {
    let j = j.clone();
    std::thread::Builder::new()
        .name(format!("{}-{}", j.kind, j.id))
        .stack_size(STACK)
        .spawn(move || {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(work));
            match r {
                Ok(Ok(())) => { if j.state() == "running" { j.set_state(if j.cancelled() { "cancelled" } else { "done" }); } }
                Ok(Err(e)) => { j.add_log(&format!("ERROR: {e}")); crate::log::error(&e); j.set_state("failed"); }
                Err(_) => { j.add_log("ERROR: internal error"); j.set_state("failed"); }
            }
        })
        .expect("thread");
}

/// runs `act` on every element with up to `workers` threads (stops taking new ones when the job is cancelled)
pub fn parallel<T: Send + Sync, F: Fn(&T) + Send + Sync>(list: &[T], workers: usize, act: F, job: &Job) {
    let idx = std::sync::atomic::AtomicUsize::new(0);
    let n = workers.min(list.len()).max(1);
    std::thread::scope(|sc| {
        for _ in 0..n {
            let r = std::thread::Builder::new().stack_size(STACK).spawn_scoped(sc, || loop {
                let i = idx.fetch_add(1, Ordering::SeqCst);
                if i >= list.len() || job.cancelled() { break; }
                if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| act(&list[i]))).is_err() {
                    crate::log::error("worker panicked");
                }
            });
            if let Err(e) = r { crate::log::error(&format!("could not start a worker thread: {e}")); break; }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finished_jobs_are_forgotten() {
        let (a, b) = (create("test", "", ""), create("test", "", ""));
        a.set_state("done");
        prune(Duration::from_secs(60));
        assert!(get(&a.id).is_some(), "the page can still read a job that just finished");
        prune(Duration::ZERO);
        assert!(get(&a.id).is_none() && get(&b.id).is_some(), "only finished jobs are forgotten");
        b.set_state("done");
    }
}
