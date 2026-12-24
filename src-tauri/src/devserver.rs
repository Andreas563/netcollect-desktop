//! Development/test server: the same API on http://127.0.0.1:<port>/ so the page can be tested in a browser.
//!   cargo run --no-default-features --features devserver --bin nc-devserver -- <page.html> [port] [data-dir]

fn main() {
    ncore::crash::install();
    let args: Vec<String> = std::env::args().collect();
    let page = args.get(1).cloned().unwrap_or_else(|| "../dist/index.html".into());
    let port: u16 = args.get(2).and_then(|p| p.parse().ok()).unwrap_or(47900);
    let (mut data, mut local) = ncore::default_dirs();
    if let Some(d) = args.get(3) { data = std::path::PathBuf::from(d).join("data"); local = std::path::PathBuf::from(d).join("local"); }
    let app = ncore::init(data, local);
    // the dev server has no window: "Save as" writes into <data>/downloads
    let dl = app.data_dir.join("downloads");
    ncore::set_hooks(ncore::Hooks {
        quit: Box::new(|| std::process::exit(0)),
        save_dialog: Box::new(move |name| { let _ = std::fs::create_dir_all(&dl); Some(dl.join(name)) }),
        // no window: the page can type the path of the file instead
        open_dialog: Box::new(|_, _| None),
        open_window: Box::new(|what, arg| { println!("open window {what} {arg} (open #pingwin={arg} in a browser tab)"); Ok(()) }),
        alerts: Box::new(|open, fresh| println!("alerts: open {open}, new {fresh}")),
    });
    let server = tiny_http::Server::http(("127.0.0.1", port)).expect("port");
    println!("NETCOLLECT Desktop dev server on http://127.0.0.1:{port}/");
    for mut rq in server.incoming_requests() {
        let page = page.clone();
        std::thread::spawn(move || {
            let url = rq.url().to_string();
            let (path, query) = url.split_once('?').unwrap_or((&url, ""));
            let path = path.to_string();
            let q = ncore::api::parse_query(query);
            let mut body = vec![];
            let _ = rq.as_reader().read_to_end(&mut body);
            let method = rq.method().as_str().to_uppercase();
            let tok = rq.headers().iter().find(|h| h.field.equiv("X-STP-Token")).map(|h| h.value.as_str().to_string());
            let mut policy = String::new(); // the same as in the app, so the browser tests run under it
            let r = if method == "GET" && (path == "/" || path == "/index.html") {
                let html = std::fs::read_to_string(&page).unwrap_or_else(|_| "<h1>page missing</h1>".into());
                let (html, csp) = ncore::api::page(&html);
                policy = csp;
                ncore::api::Response { status: 200, ctype: "text/html; charset=utf-8", body: html.into_bytes() }
            } else {
                ncore::api::handle(&method, &path, &q, tok.as_deref(), &body)
            };
            let mut resp = tiny_http::Response::from_data(r.body).with_status_code(r.status)
                .with_header(tiny_http::Header::from_bytes("Content-Type", r.ctype).unwrap())
                .with_header(tiny_http::Header::from_bytes("Cache-Control", "no-store").unwrap());
            if !policy.is_empty() { resp.add_header(tiny_http::Header::from_bytes("Content-Security-Policy", policy).unwrap()); }
            let _ = rq.respond(resp);
        });
    }
}
