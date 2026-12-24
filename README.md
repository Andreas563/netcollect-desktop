<p align="center"><img src="assets/logo-256.png" width="120" alt="NETCOLLECT logo"></p>

<h1 align="center">NETCOLLECT Desktop</h1>

<p align="center">Read-only network collector and topology viewer for Cisco (IOS / IOS-XE, NX-OS, Small Business), Aruba ProVision, Aruba AOS-CX, H3C / HPE Comware, Juniper, Extreme and FortiSwitch – as a Tauri desktop app.<br>
Spanning tree, LLDP, interfaces, Layer 3, running/startup-config, time/NTP and reachability. Everything stays on your PC.</p>

---

## What this is

NETCOLLECT Desktop is NETCOLLECT 3.21.1 rebuilt as a [Tauri 2](https://tauri.app) app. It has the same features: the topology drawing with moveable devices and cables, the Spanning-Tree, Layer 3, Interfaces, LLDP, Ping and Suggestions (formerly Insights) pages, scan & collect, per-site and per-switch logins, the encrypted vault, scheduled collects, running- vs startup-config checks, VRRP/HSRP, and every export.

NETCOLLECT 3.x (the C# + Edge version in the `netcollect` repository) is kept as its own program and is updated separately. This repository started from its 3.21.1 page; changes are not shared automatically.

| | NETCOLLECT 3.21.1 | NETCOLLECT Desktop 4.x |
|---|---|---|
| Window | Edge in app mode, local web server on 127.0.0.1 | Own window (WebView2), no TCP port – the page talks to the program through the `nc://` protocol |
| Program | C# (.NET Framework) | Rust |
| Downloads / exports | browser download | native **Save as** dialog |
| Tray, start with Windows, single instance | yes | yes |
| Installer | Inno Setup | NSIS (per user, no admin rights) and MSI |

## Supported switches

| System | Collect, topology, suggestions | Change from the app |
|---|---|---|
| Cisco IOS / IOS-XE, Aruba ProVision, Aruba AOS-CX, H3C / HPE Comware 5 and 7, FortiSwitch (standalone) | yes | yes |
| Cisco NX-OS (Nexus) | yes | VLANs and ports, no timed rollback, no firmware |
| Cisco Small Business (SG / SF / SX, CBS, Catalyst 1200 / 1300) | yes | no, read-only |
| Juniper Junos (EX, QFX) | yes | no, read-only |
| Extreme EXOS / Switch Engine | yes | no, read-only |
| Extreme Fabric Engine / VOSS (VSP) | yes | no, read-only |

Read-only is enforced in the program (`CHANGE_VENDORS` in `guard.rs`), not only on the page. For these switches the Suggestions page shows the commands as text to run by hand. Use a login with read-only rights where the switch has one (Junos: class `read-only` cannot show the configuration, so use a class with the `view` and `view-configuration` permissions).
Not supported: Cisco IOS-XR and Meraki, Extreme ERS / BOSS, EOS and SLX. The NX-OS, Junos, EXOS, VOSS and Small Business readers are tested with synthetic output (`web/samples`), so a release that words something differently can leave a field empty.

## How it works

- `web/` – the page (HTML/JS), the same as 3.21.1 plus `desktop.js` (native Save dialog, tray Exit). `web/build.py` builds it into `dist/index.html`.
- `src-tauri/src/core/` – the program, a Rust port of the C# code with the same `/api/...` endpoints:
  - **read-only guard** (`guard.rs`): every line sent to a switch must be a `show`/`get` command (Comware: `display`), paging-off or `enable`; anything else is refused and logged.
  - **collecting** (`collector.rs`, `session.rs`): the OpenSSH client (`ssh.exe`) in a Windows pseudo console (ConPTY), with login, enable, vendor detection (H3C / HPE Comware is recognised by its `<host>` prompt; it has no enable), the queue (“Parallel sessions”), legacy algorithms and the optional telnet fallback.
  - **scan** (`scanner.rs`): up to 254 addresses at once – ping, SSH (and telnet), banner, reverse DNS, ARP MAC vendor, SNMP v2c sysName/sysDescr.
  - **vault** (`vault.rs`, `creds.rs`, `dpapi.rs`, `store.rs`): AES-256-CBC + HMAC-SHA-512, the key wrapped by Windows DPAPI or by a passphrase (PBKDF2-HMAC-SHA-512). Same item format as 3.x. Every file NETCOLLECT writes is sealed with it (see **Data**).
  - **config history** (`revisions.rs`, `web/history.js`, `web/cfgdiff.js`): every collect keeps each switch's running- and startup-config as a revision when it changed since the previous collect (timestamp comments and other lines that change by themselves are ignored). The *Config history* page lists the changes per site; the diff viewer shows added / removed lines grouped by interface, VLAN or block, compares any two revisions, and can download a revision or a `.diff`. Revisions are never deleted by themselves: above 1 GB the app warns and offers *Free space…*, which deletes revisions replaced more than X days ago (90 by default), shows how much that frees first, and always keeps every switch's current configuration.
  - ping monitor, scheduler, clean-up and SSH console launch (SecureCRT or OpenSSH with askpass) work as in 3.x.
  - **Push VLANs** (`change.rs`, `web/push.js`) – the only feature that changes switches. The page plans the change (new VLANs on the uplink / downlink ports from LLDP, optionally AP ports; port-channels on the channel; only ports that already are trunks; never a replaced allowed list), shows every command, and needs the number of switches typed to approve. The program then refuses anything outside a narrow allowlist (`guard::check_change`) and runs each switch, edge first, through fixed steps: connect (the hostname must match) → read and compare with the plan → save → arm the rollback (IOS `reload in`, ProVision `reload after`, AOS-CX `checkpoint auto`, NX-OS checkpoint, Comware `scheduler reboot delay`) → apply → log in again → compare before / after (VLAN, ports, LLDP neighbours, STP root) → cancel the rollback and save. Every line is written to `<data>\changes\<date>_<site>\`.
  - **Access → trunk** (Devices → interfaces, *Mode* column): an access port can be made a trunk. The access VLAN stays untagged (native); the tagged VLANs are added in the *Tagged* column. Cisco IOS / NX-OS: `switchport trunk native vlan`, `switchport trunk allowed vlan` (native + tagged), `switchport mode trunk` (plus `switchport trunk encapsulation dot1q` on ISL-capable Catalyst 3560 / 3750 / 4500 / 6500); AOS-CX: `vlan trunk native` / `vlan trunk allowed`; Comware: `port link-type trunk`, `port trunk permit vlan`, `port trunk pvid vlan`; ProVision and FortiSwitch become trunks by carrying tagged VLANs. The post-check confirms mode, native VLAN and allowed list.
  - **Inline fix** (Devices): a *fix* button beside a clock deviation and beside *not saved* puts the same fix as the Suggestions page on the install wizard (set the clock / time zone; save the running-config, shown before it is saved).
  - **Update switch** (`firmware.rs`, `tftp.rs`, `web/fw.js`; ⬆ on the Devices page, the device menu and the bulk bar) – firmware for ArubaOS-Switch, AOS-CX, Cisco IOS / IOS-XE and H3C / HPE Comware 5 / 7 (never FortiSwitch or NX-OS). Pick the image (`.swi` / `.bin` / `.ipe`, original file name) and the switches; NETCOLLECT reads MD5 / SHA-256 and what the image is for. The image gets to the switch through NETCOLLECT's own read-only **TFTP server** (only this file, only to the selected switches, only while the update runs; it checks Windows Firewall for UDP 69 and can add the rule with one click, or shows the `netsh` / PowerShell line), by **SCP upload** from this PC (Cisco with `ip scp server enable`, ArubaOS-Switch with `ip ssh filetransfer`), or from **your own TFTP / FTP / SFTP / SCP server**. *Check switches* logs in read-only and only accepts the image for exactly that platform (ArubaOS-Switch / AOS-CX platform code and model series, Cisco image family and feature set, IOS-XE install vs bundle mode) and version (same version and downgrades are refused unless allowed; free flash, stack members, boot bank are checked). Every command is generated by the program and checked against fixed forms (`guard::check_firmware`). Per switch, one after the other: read again (must give the approved commands) → copy into the bank / file the switch is *not* running from → verify on the switch (Cisco `verify /md5`, AOS-CX SHA-256, ArubaOS-Switch version and size, Comware size and `md5sum`; Comware: `tftp … get` as a new file, `boot-loader file … slot all main` on every IRF member, external server TFTP only) → set the boot image → optional reboot (edge first; a "save configuration?" question aborts the reboot instead of saving) → wait until it is back and runs the new version (IOS-XE: `install commit`). Any failure stops the run. Audit log in `<data>\changes\<date>_<site>_firmware\`.
- **Back** (`web/back.js`): the *Back* button in the top bar, the mouse's back button and Alt+Left return to the page or device you came from, for example from the install wizard; Alt+Right goes forward again. It never undoes a change (that is Ctrl+Z).
- `src-tauri/src/main.rs` – window, tray icon, single instance and the `nc://` protocol.
- **Switch front panels** (`web/faceplate.js`, *Show > Switch front panels*) – every switch in the topology shows its real front with the ports where they are on the model: bright green = active, darker green = active and connected to another switch, router or firewall. The panel replaces the icon above the box; firewalls, routers and switches that are not collected get a generic panel too, only access points keep their icon. Click a switch for a larger panel with port numbers. `web/faceplates-data.js` (which ports a model has) is generated by `tools/gen_faceplates.py` from the [NetBox device type library](https://github.com/netbox-community/devicetype-library) (CC0-1.0) and refreshed on every build, so each version knows the newest models; the program itself never goes online for it. Unknown models get a generic panel from the ports the switch reports. FortiGate firewalls show their WAN, DMZ, HA, MGMT and LAN sockets; desktop models are drawn from the back, where the ports are. No vendor pictures are included.
- **Topology cables** – line width and a slight colour shift (green, teal, blue) follow the link speed from the collected interface status; the legend lists the speeds in use. A cable without a collected speed keeps the standard line. Blocking stays red and dashed. Zoom with the mouse wheel or a pinch on the touchpad.
- **draw.io export** (`web/drawio.js`, button *draw.io* on the Topology toolbar and on the Export page) – the topology as an editable `.drawio` file (one page per site if you like) with layers for site map, groups, cables, devices and legend. Cisco uses draw.io's built-in Cisco 19 shapes, FortiSwitch / FortiGate / FortiAP use Fortinet's own icons, HPE Aruba switches get the real front panel of their model from draw.io's HPE Aruba rack library. `web/drawio-stencils.js` is generated by `tools/gen_drawio_stencils.py` from draw.io's GitHub repositories (`jgraph/drawio`, `jgraph/drawio-libs`).
- **NetBox export** (`web/netbox.js`, *Export → NetBox import…* on the Topology toolbar and on the Export page) – CSV files for NetBox 4.x's Import pages, numbered in import order (sites, manufacturers, device roles, device types, devices, VLANs, interfaces, IP addresses, cables), as a zip with a README or copied one at a time. Nothing is sent to NetBox and no NetBox token is stored.

## Data

| | Folder |
|---|---|
| Project, collected output, config history, scans, backups, change logs, logs | `%USERPROFILE%\NETCOLLECT-Desktop` |
| Vault key, saved logins, known_hosts | `%LOCALAPPDATA%\NETCOLLECT-Desktop` |

Everything in these folders is encrypted by the vault: the project and its hourly backups, saved logins (the whole file, not only the passwords), stored configurations and their revisions, raw collect output and summaries, scan results, the schedule and scheduled-run results, change plans and audit logs. Logs are encrypted line by line (the first start-up lines before the vault is open stay readable; they hold no customer data). `known_hosts` has to stay a plain file for `ssh.exe`, so its host names and IP addresses are hashed (`HashKnownHosts`). Plain files of older versions and of 3.x are encrypted at the next start. Logs, change logs and scans are opened inside the app (*Logs* on the Collect page, *Change logs* on the Install wizard page); *Export* there, and every download, writes a normal unencrypted file where you choose.

With a vault passphrase the project itself is encrypted with it, so NETCOLLECT asks for the passphrase before it opens the project, and nothing is saved until it is entered.

**Backups:** the project is copied at the first change in each hour, and the last 96 copies are kept. *Export → Restore a backup…* lists and opens them. A project that cannot be read is never saved over: the program says so and offers the backups. A damaged vault key is taken from its copy (`vault.key.bak`); if both are unreadable the program stays locked instead of making a new key.

**Old files:** *Settings → Clean up old files…* deletes collected output, scans and program logs older than a number of days (at least 7) and shows first what goes. A daily clean-up can be switched on there; it is off by default. The newest collection of every site, results that are not read yet, configurations and their history, change audit logs and backups are always kept.

**Alerts:** after every scheduled collect, *Devices → Alerts* (`web/alerts.js`) lists what changed on each switch since the scheduled collect before: the configuration, the neighbouring network devices (LLDP / CDP) and the spanning tree (root bridge, path to it, blocked ports, mode). A button with the number of alerts stays in the menu row on every page until each one is marked as reviewed, and Windows shows a notification with only the number in it, never names.
A manual collect does not hide a change. A switch that could not be read is named on the page and compared the next time. Phones, PCs and neighbours that do not say what they are give no alert. A change pushed from NETCOLLECT is reported too, with a note that it may be your own. What to watch is chosen per site; the site needs a schedule (*Collect → Schedule*).

**Baseline:** *Devices → Baseline* holds what every switch of a site (customer) should have, such as NTP and syslog servers, spanning-tree mode, BPDU guard and VLANs, and shows which switches differ. A point that cannot be read is shown as "not checked". Fixes go to the install wizard like Suggestions do.

**Customer report:** *Report → Customer report* (the button at the top) makes a PDF of one site (`web/report.js`, written by `web/pdf.js` without a library). It holds no configurations, commands or logins, and addresses and serial numbers can be left out. The file itself is not encrypted.

**AI report:** *Report → AI report* lets an AI service write recommendations for one site, short or long, about security hardening, optimisation, best practice and lifecycle (`web/ai.js`, `src-tauri/src/core/ai.rs`). It does nothing until you paste your own key; the service is recognised from the key. Keys are sealed by the vault, and each key is sent to its own service only.

| Service | Key | Standard model | Data at the service |
|---|---|---|---|
| Claude | Anthropic API key (`sk-ant-…`) | `claude-opus-5-6` | kept 30 days |
| OpenAI | API key (`sk-…`) | `gpt-6.2-sol` | logs against abuse up to 30 days, no training by default |
| Grok | xAI API key | `grok-4.7` | kept 30 days, no training without permission |
| GitHub Copilot | fine-grained token with only the account permission *Copilot Requests* | `auto` | Free, Pro and Pro+ can be used for training unless switched off at github.com/settings/copilot |

- **Sent:** the type, model, software version and spanning-tree mode of each device under a made-up id (SW1, SW2…), the number of VLANs, which checks found something on which device, and your own note. The exact text is shown first, and only that text can be sent, to the service and model that were shown.
- **Never sent:** configurations, commands, logins, names, IP and MAC addresses, serial numbers. Known names and all addresses are also taken out of your note.
- **The answer** is shown as text, with real names put back on this PC. Advice without a measured finding is marked as general. Nothing from it can reach a switch or the install wizard.
- **Copilot** has no ordinary API, so its official program must be installed (`winget install GitHub.Copilot`). It is started for one answer, without tools, in an empty temporary folder, without your own Copilot settings. It adds its own instructions, the date, the type of operating system and the name of that folder. Microsoft 365 Copilot is a different product and is not supported.
- The model name can be changed under *Model*, because services replace their models. If Claude's safety filter declines a request by mistake, another Claude model answers in the same call.
- Building needs Rust 1.94.1 or newer.

**The page:** everything a switch reports (names, descriptions, LLDP texts) is treated as text. The page is also served with a policy that runs only its own two script blocks (a new code per start), so inline handlers do not work: buttons use `data-do="name"` (the list `DO` in `web/app2.js`).

On the very first start the project, vault key, saved logins, stored configs and collected output of NETCOLLECT 3.x are **copied** (not moved) from `%USERPROFILE%\NETCOLLECT` and `%LOCALAPPDATA%\NETCOLLECT`, so you start where 3.x is and both programs keep working on their own copy. Schedules are not copied, so a site is never collected twice by both programs.

## Install

Download `NETCOLLECT-Desktop-Setup-<version>.exe` (or the `.zip` with the same installer) from [Releases](../../releases) and run it. No administrator rights are needed. There is also an `.msi` and a portable zip.

If antivirus or SmartScreen blocks it, see **Code signing** below.

## Update (one click)

When a newer release exists, an **⬆ Update to x.y.z** button appears in the header (the program asks GitHub on start and every 6 hours; *Settings → Updates* has *Check now* and the switch to turn automatic checks off). One click downloads the Setup, checks it, installs it silently and NETCOLLECT opens again on the new version. It only asks first if a job is running or the layout has unsaved changes.

Before the installer runs, the program checks:

- it comes from the public repository `Andreas563/netcollect-desktop` through `api.github.com` over HTTPS (Windows certificate store, so company TLS inspection works);
- the release's `update-manifest.txt` names the same version as the release tag, that version is newer than the running one (no downgrades), and the installer's size and SHA-256 match it;
- when the program was built with an update key (`src-tauri/update-key.pub`), `update-manifest.sig` is a valid Ed25519 signature by that key, and unsigned or wrongly signed releases are refused.

**Releases are not signed yet:** no update key has been set up. The checks above catch a broken or swapped download, but not a release published by someone who has gained write access to this repository.

**No GitHub login on the PCs.** This repository is public, source code included, so the program reads its releases without a login. A read-only token in *Settings → Updates* is optional and only helps when many PCs behind one internet address hit GitHub's rate limit; it is stored encrypted with Windows DPAPI and only sent to `api.github.com` for this repository.

If this repository cannot be read, the program tries `Andreas563/netcollect-desktop-releases`. It is not in use while this repository is public.

A copy installed from the MSI or the portable zip cannot replace itself: the button downloads the verified Setup and opens its folder.

**Turn on signed updates (once):**

```powershell
python tools\update_sign.py keygen
```

It writes `src-tauri\update-key.pub` (commit it) and prints the private key: add it as the repository secret `UPDATE_SIGNING_KEY` and keep a copy offline. Every build from then on signs its manifest, the programs built with the key only accept signed updates, and a push to `main` without the secret fails instead of publishing a release nobody can install.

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

The installers end up in `src-tauri\target\release\bundle\nsis` and `...\msi`. `npx tauri dev` runs it without installing. Every push to `main` is built and tested by GitHub Actions (`.github/workflows/build.yml`); when `VERSION` is new, it is published as a release. A published version is never replaced: a fix needs a new version.

To release a new version, change it in `VERSION`, `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` (CI checks that they agree).

### Testing without Windows

`cargo test --manifest-path src-tauri/Cargo.toml --lib --no-default-features` runs the backend tests. `nc-devserver` serves the page and the API on `http://127.0.0.1:47900/` for browser tests:

```bash
(cd web && python3 build.py ../dist/index.html)
cargo run --manifest-path src-tauri/Cargo.toml --no-default-features --features devserver --bin nc-devserver -- dist/index.html 47900 /tmp/nc-test
```

On Linux the DPAPI part is replaced by an unprotected stand-in, so use it only with test data.
