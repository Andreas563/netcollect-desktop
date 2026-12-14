<p align="center"><img src="assets/logo-256.png" width="120" alt="NETCOLLECT logo"></p>

<h1 align="center">NETCOLLECT Desktop</h1>

<p align="center">Read-only network collector and topology viewer for Cisco, Aruba ProVision, Aruba AOS-CX and FortiSwitch – as a Tauri desktop app.<br>
Spanning tree, LLDP, interfaces, Layer 3, running/startup-config, time/NTP and reachability. Everything stays on your PC.</p>

---

## What this is

NETCOLLECT Desktop is NETCOLLECT 3.21.1 rebuilt as a [Tauri 2](https://tauri.app) app. It has the same features: the topology drawing with moveable devices and cables, the Spanning-Tree, Layer 3, Interfaces, LLDP, Ping and Insights pages, scan & collect, per-site and per-switch logins, the encrypted vault, scheduled collects, running- vs startup-config checks, VRRP/HSRP, and every export.

NETCOLLECT 3.x (the C# + Edge version in the `netcollect` repository) is kept as its own program and is updated separately. This repository started from its 3.21.1 page; changes are not shared automatically.

| | NETCOLLECT 3.21.1 | NETCOLLECT Desktop 4.x |
|---|---|---|
| Window | Edge in app mode, local web server on 127.0.0.1 | Own window (WebView2), no TCP port – the page talks to the program through the `nc://` protocol |
| Program | C# (.NET Framework) | Rust |
| Downloads / exports | browser download | native **Save as** dialog |
| Tray, start with Windows, single instance | yes | yes |
| Installer | Inno Setup | NSIS (per user, no admin rights) and MSI |

## How it works

- `web/` – the page (HTML/JS), the same as 3.21.1 plus `desktop.js` (native Save dialog, tray Exit). `web/build.py` builds it into `dist/index.html`.
- `src-tauri/src/core/` – the program, a Rust port of the C# code with the same `/api/...` endpoints:
  - **read-only guard** (`guard.rs`): every line sent to a switch must be a `show`/`get` command, paging-off or `enable`; anything else is refused and logged.
  - **collecting** (`collector.rs`, `session.rs`): the OpenSSH client (`ssh.exe`) in a Windows pseudo console (ConPTY), with login, enable, vendor detection, the queue (“Parallel sessions”), legacy algorithms and the optional telnet fallback.
  - **scan** (`scanner.rs`): up to 254 addresses at once – ping, SSH (and telnet), banner, reverse DNS, ARP MAC vendor, SNMP v2c sysName/sysDescr.
  - **vault** (`vault.rs`, `creds.rs`, `dpapi.rs`): AES-256-CBC + HMAC-SHA-512, the key wrapped by Windows DPAPI or by a passphrase (PBKDF2-HMAC-SHA-512). Same file format as 3.x.
  - ping monitor, scheduler, clean-up and SSH console launch (SecureCRT or OpenSSH with askpass) work as in 3.x.
  - **Push VLANs** (`change.rs`, `web/push.js`) – the only feature that changes switches. The page plans the change (new VLANs on the uplink / downlink ports from LLDP, optionally AP ports; port-channels on the channel; only ports that already are trunks; never a replaced allowed list), shows every command, and needs the number of switches typed to approve. The program then refuses anything outside a narrow allowlist (`guard::check_change`) and runs each switch, edge first, through fixed steps: connect (the hostname must match) → read and compare with the plan → save → arm the rollback (IOS `reload in`, ProVision `reload after`, AOS-CX `checkpoint auto`, NX-OS checkpoint) → apply → log in again → compare before / after (VLAN, ports, LLDP neighbours, STP root) → cancel the rollback and save. Every line is written to `<data>\changes\<date>_<site>\`.
- `src-tauri/src/main.rs` – window, tray icon, single instance and the `nc://` protocol.

## Data

| | Folder |
|---|---|
| Project, collected output, scans, backups, logs | `%USERPROFILE%\NETCOLLECT-Desktop` |
| Vault key, saved logins, known_hosts | `%LOCALAPPDATA%\NETCOLLECT-Desktop` |

On the very first start the project, vault key, saved logins, stored configs and collected output of NETCOLLECT 3.x are **copied** (not moved) from `%USERPROFILE%\NETCOLLECT` and `%LOCALAPPDATA%\NETCOLLECT`, so you start where 3.x is and both programs keep working on their own copy. Schedules are not copied, so a site is never collected twice by both programs.

## Install

Download `NETCOLLECT-Desktop-Setup-<version>.exe` (or the `.zip` with the same installer) from [Releases](../../releases) and run it. No administrator rights are needed. There is also an `.msi` and a portable zip.

If antivirus or SmartScreen blocks it, see **Code signing** below.

## Code signing

A brand-new, unsigned Windows app has no reputation, so antivirus and SmartScreen often quarantine it (Microsoft Defender flags it as a generic Trojan). The fix is a code signature from a publisher the PC trusts. With a self-signed certificate that is **trusted on a PC**, Windows and most antivirus treat the installer and the app as a known, signed program and stop blocking them on that PC.

### One-time setup

1. On Windows, run `tools/make-signing-cert.ps1`. It creates the certificate (the private key stays on your machine) and writes three files to your Desktop.
2. Copy the `.cer` it made to `signing/NETCOLLECT-codesign.cer` in the repo and commit it (the `.cer` is public, no private key).
3. In GitHub → repo **Settings → Secrets and variables → Actions**, add `WINDOWS_CERT_BASE64` and `WINDOWS_CERT_PASSWORD` as the script prints them.

From then on every build is signed, and the `.cer` is published with each release so PCs can trust it.

**Trust it on one PC** — run as Administrator, in the folder with the `.cer`:

```powershell
powershell -ExecutionPolicy Bypass -File .\trust-netcollect-cert.ps1
```

This adds the certificate to the machine's Trusted Root and Trusted Publishers stores. `-Remove` undoes it.

**Trust it across the organization (Group Policy)** — the clean way for many PCs:

1. Domain Controller → **Group Policy Management** → edit a GPO linked to the relevant computers.
2. **Computer Configuration → Policies → Windows Settings → Security Settings → Public Key Policies**.
3. Into **Trusted Publishers**, import `NETCOLLECT-codesign.cer`. Into **Trusted Root Certification Authorities**, import the same file.
4. The PCs trust it at the next policy refresh (`gpupdate /force` to do it now).

Without the two secrets the build still runs, just unsigned (so forks and pull requests build). The build reads the certificate's thumbprint automatically, so rotating the certificate only means re-running `make-signing-cert.ps1`, replacing the `.cer`, and updating the two secrets.

## Build it yourself (Windows)

Needs [Rust](https://rustup.rs) (stable, MSVC toolchain), the Visual Studio C++ Build Tools, [Node.js](https://nodejs.org) 20+ and Python 3.

```powershell
npm ci
npx tauri build        # builds the page, the program and the installers
```

The installers end up in `src-tauri\target\release\bundle\nsis` and `...\msi`. `npx tauri dev` runs it without installing. Every push to `main` is built by GitHub Actions (`.github/workflows/build.yml`) and published as a release for the version in `VERSION`.

To release a new version, change it in `VERSION`, `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` (CI checks that they agree).

### Testing without Windows

`cargo test --manifest-path src-tauri/Cargo.toml --lib --no-default-features` runs the backend tests. `nc-devserver` serves the page and the API on `http://127.0.0.1:47900/` for browser tests:

```bash
(cd web && python3 build.py ../dist/index.html)
cargo run --manifest-path src-tauri/Cargo.toml --no-default-features --features devserver --bin nc-devserver -- dist/index.html 47900 /tmp/nc-test
```

On Linux the DPAPI part is replaced by an unprotected stand-in, so use it only with test data.
