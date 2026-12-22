# $language = "Python3"
# $interface = "1.0"
# =============================================================================
#  STP / LLDP collector for SecureCRT  --  %%TITLE%%
#
#  Connects to switches one by one, runs the commands in PROFILES below and
#  saves one text file per switch.  Drag those files into the
#  "NETCOLLECT" page (Collect tab) to build the topology.
#
#  Run: SecureCRT > Script > Run... > pick this file.
#
#  Target modes (asked when the script starts):
#    1  Saved sessions  - every saved session under a session folder you name
#                         (e.g. "Customer/Site A"); blank = all saved sessions
#    2  Host list (CSV) - site,hostname,ip,vendor  (exported from the web page)
#    3  Embedded list   - the HOSTS list below (filled in by the web page export)
#
#  Output: <output folder>\<site>\<hostname>.txt  +  _collect-summary.csv
#  Read-only: the script only sends paging-off and show/get/diagnose commands.
# =============================================================================

VENDOR = "%%VENDOR%%"        # cisco | ciscosb | aruba | arubacx | fortinet | comware | juniper | voss | auto
SITE_NAME = "%%SITE%%"       # used for the embedded list / output sub-folder

# Embedded hosts: (site, hostname, ip, vendor).  vendor "" -> uses VENDOR.
HOSTS = [
%%HOSTS%%
]

CMD_TIMEOUT = 90          # seconds to wait for one command's output
LOGIN_TIMEOUT = 30        # seconds to wait for the first prompt

PROFILES = {
    "cisco": {
        "paging": ["terminal length 0", "terminal width 511"],
        "commands": [
            "show version",
            "show running-config",
            "show spanning-tree",
            "show spanning-tree detail",
            "show spanning-tree summary",
            "show lldp neighbors detail",
            "show cdp neighbors detail",
            "show etherchannel summary",
            "show interfaces status",
        ],
    },
    "aruba": {   # ArubaOS-Switch / ProVision (2530, 2930F/M, 3810, 5400R)
        "paging": ["no page"],
        "commands": [
            "show system",
            "show running-config",
            "show spanning-tree",
            "show spanning-tree detail",
            "show spanning-tree mst-config",
            "show lldp info remote-device",
            "show trunks",
            "show interfaces brief",
        ],
    },
    "arubacx": {  # AOS-CX (4100i, 6000, 6100, 6200, 6300, 8xxx)
        "paging": ["no page"],
        "commands": [
            "show system",
            "show running-config",
            "show spanning-tree",
            "show spanning-tree detail",
            "show spanning-tree summary root",
            "show spanning-tree mst-config",
            "show spanning-tree inconsistent-ports",
            "show lldp neighbor-info",
            "show lldp neighbor-info detail",
            "show lacp aggregates",
            "show interface brief",
        ],
    },
    "fortinet": {  # FortiSwitch OS standalone CLI (paging handled by --More--)
        "paging": [],
        "commands": [
            "get system status",
            "show",
            "get switch stp settings",
            "diagnose stp instance list",
            "get switch lldp neighbors-summary",
            "get switch lldp neighbors-detail",
            "get switch trunk",
        ],
    },
}
PROFILES["comware"] = {  # H3C / HPE Comware 5 and 7 (5130, 5510, 5800, 5900, 5920, 5940, 5945 ...)
    "paging": ["screen-length disable"],
    "commands": [
        "display version",
        "display device manuinfo",
        "display current-configuration",
        "display stp",
        "display stp brief",
        "display stp region-configuration",
        "display lldp neighbor-information verbose",
        "display lldp neighbor-information",
        "display link-aggregation summary",
        "display interface brief",
        "display vlan brief",
        "display irf",
    ],
}
PROFILES["juniper"] = {  # Junos EX / QFX. "set cli" only changes this CLI session
    "paging": ["set cli screen-length 0", "set cli screen-width 0"],
    "commands": ["show version", "show configuration", "show chassis hardware", "show virtual-chassis", "show spanning-tree bridge",
                 "show spanning-tree interface", "show lldp neighbors", "show interfaces extensive", "show route", "show system uptime"],
}
PROFILES["ciscosb"] = {  # Cisco Small Business: SG / SF / SX, CBS, Catalyst 1200 / 1300
    "paging": ["terminal datadump", "terminal width 511"],
    "commands": ["show version", "show system", "show running-config", "show startup-config", "show spanning-tree", "show lldp neighbors",
                 "show cdp neighbors detail", "show interfaces status", "show vlan", "show ip route", "show clock"],
}
PROFILES["voss"] = {  # Extreme Fabric Engine / VOSS
    "paging": ["terminal more disable"],
    "commands": ["show sys-info", "show software", "show running-config", "show spanning-tree mstp status", "show spanning-tree mstp port role",
                 "show lldp neighbor", "show vlan basic", "show interfaces gigabitEthernet name", "show ip route", "show clock"],
}
# FortiGate-managed (FortiLink) switches: run on the FortiGate instead, e.g.
#   diagnose switch-controller switch-info stp <switch-SN> 0
#   diagnose switch-controller switch-info lldp neighbors-summary <switch-SN>

MORE_PROMPTS = ["--More--", "-- MORE --", "--MORE--", "-- More --",
                "Press any key to continue", "<--- More --->"]

import os, re, csv, datetime, time

BUTTON_YESNO, IDYES = 4, 6
ICON_INFO, ICON_WARN = 64, 48
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b[=>EM]|\x1b\[\d*;\d*[Hf]")


def sanitize(name):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name or "").strip(" .")
    return name or "unknown"


def config_path():
    try:
        import winreg
        for root in ("Software\\VanDyke\\SecureCRT",):
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, root) as k:
                v, _ = winreg.QueryValueEx(k, "Config Path")
                if v and os.path.isdir(v):
                    return v
    except Exception:
        pass
    return os.path.join(os.environ.get("APPDATA", ""), "VanDyke", "Config")


def list_sessions(folder_filter, name_regex):
    base = os.path.join(config_path(), "Sessions")
    out = []
    rx = re.compile(name_regex, re.I) if name_regex else None
    flt = folder_filter.strip().strip("/\\").replace("\\", "/").lower()
    for dirpath, _, files in os.walk(base):
        for f in files:
            if not f.lower().endswith(".ini") or f in ("__FolderData__.ini", "Default.ini"):
                continue
            rel = os.path.relpath(os.path.join(dirpath, f[:-4]), base).replace("\\", "/")
            if flt and not rel.lower().startswith(flt + "/") and rel.lower() != flt:
                continue
            if rx and not rx.search(rel):
                continue
            out.append(rel)
    return sorted(out)


def read_hosts_csv(path):
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as fh:
        for r in csv.DictReader(fh):
            r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
            if r.get("ip"):
                rows.append((r.get("site", ""), r.get("hostname", ""), r["ip"], r.get("vendor", "").lower()))
    return rows


class Collector:
    def __init__(self, outdir, user, pw, enable_pw):
        self.outdir, self.user, self.pw, self.enable_pw = outdir, user, pw, enable_pw
        self.summary = []

    # ---------------------------------------------------------------- helpers
    def wait_prompt(self, scr):
        for _ in range(6):
            idx = scr.WaitForStrings(["#", ">", "any key", "assword:", "(y/n)"], LOGIN_TIMEOUT)
            if idx == 0:
                return None
            if idx == 3:
                scr.Send(" ")
                continue
            if idx == 4 and self.pw:
                scr.Send(self.pw + "\r")
                continue
            if idx == 5:
                scr.Send("n\r")
                continue
            # banners/MOTD can contain '#': poke the CLI and read the prompt off the screen
            for _ in range(4):
                time.sleep(0.8)
                scr.Send("\r")
                scr.WaitForStrings(["#", ">"], 5)
                time.sleep(0.5)
                row = scr.CurrentRow
                line = ANSI.sub("", scr.Get(row, 1, row, max(1, scr.CurrentColumn - 1))).strip()
                if line and line[-1] in "#>" and len(line) < 80:
                    return line
            return None
        return None

    def run(self, scr, prompt, cmd):
        scr.Send(cmd + "\r")
        scr.WaitForString(cmd, 15)   # skip stale prompts and the echo of the command
        chunks = []
        waits = [prompt] + MORE_PROMPTS
        while True:
            data = scr.ReadString(waits, CMD_TIMEOUT)
            chunks.append(data)
            m = scr.MatchIndex
            if m == 0:
                chunks.append("\n[collector: timeout waiting for prompt]\n")
                break
            if m == 1:
                break
            scr.Send(" ")
        text = ANSI.sub("", "".join(chunks)).replace("\r\n", "\n").replace("\r", "\n")
        text = re.sub(r"\x08+", "", text)
        lines = text.split("\n")
        if lines and not lines[0].strip():
            lines = lines[1:]   # rest of the echo line
        return "\n".join(l.rstrip() for l in lines).rstrip() + "\n"

    def detect_vendor(self, scr, prompt):
        if prompt.startswith("<") and prompt.endswith(">"):
            return "comware"   # <hostname> is the Comware user-view prompt
        out = self.run(scr, prompt, "show version")
        low = out.lower()
        if "arubaos-cx" in low or "aos-cx" in low or re.search(r"\b(pl|fl|ll|gl|xl|tl|dl)\.10\.", low):
            return "arubacx"
        if "junos" in low:
            return "juniper"
        if "extremexos" in low or "switch engine" in low:
            return "extreme"
        if "sw version" in low or "active-image" in low:
            return "ciscosb"
        if "cisco" in low:
            return "cisco"
        if "image stamp" in low or re.search(r"\b(wc|kb|ya|yb|wb|kb|ra)\.1\d\.", low):
            return "aruba"
        if "comware" in low or "h3c" in low or "unrecognized command found at" in low:
            return "comware"
        if "fortiswitch" in low or "unknown action" in low or "command parse error" in low:
            return "fortinet"
        st = self.run(scr, prompt, "get system status")
        if "forti" in st.lower():
            return "fortinet"
        return "cisco"

    # ------------------------------------------------------------- one switch
    def collect(self, connect_args, label, site, vendor):
        started = datetime.datetime.now()
        status, hostname, fname = "ok", "", ""
        tab = None
        try:
            tab = crt.Session.ConnectInTab(connect_args, True, True)
            if not tab or not tab.Session.Connected:
                raise RuntimeError("connect failed")
            scr = tab.Screen
            scr.Synchronous = True
            scr.IgnoreEscape = True
            prompt = self.wait_prompt(scr)
            if not prompt:
                raise RuntimeError("no CLI prompt")
            if prompt.endswith(">") and not prompt.startswith("<") and vendor in ("cisco", "aruba", "auto"):
                scr.Send("enable\r")
                idx = scr.WaitForStrings(["#", "assword:", ">"], 10)
                if idx == 2 and self.enable_pw:
                    scr.Send(self.enable_pw + "\r")
                    scr.WaitForStrings(["#", ">"], 10)
                prompt = self.wait_prompt(scr) or prompt
            hostname = re.sub(r"\s*(\(.*\))?\s*[#>]\s*$", "", prompt).strip().lstrip("<").strip() or label
            if vendor == "auto":
                vendor = self.detect_vendor(scr, prompt)
            if vendor == "extreme":
                raise RuntimeError("Extreme EXOS changes its prompt after every command - collect it with NETCOLLECT")
            prof = PROFILES.get(vendor, PROFILES["cisco"])
            for c in prof["paging"]:
                self.run(scr, prompt, c)
            site_dir = os.path.join(self.outdir, sanitize(site or "default"))
            os.makedirs(site_dir, exist_ok=True)
            fname = os.path.join(site_dir, sanitize(hostname) + ".txt")
            with open(fname, "w", encoding="utf-8") as fh:
                fh.write("#STPCOLLECT vendor=%s\n#STPCOLLECT hostname=%s\n#STPCOLLECT target=%s\n"
                         "#STPCOLLECT site=%s\n#STPCOLLECT collected=%s\n\n"
                         % (vendor, hostname, label, site, started.isoformat(timespec="seconds")))
                for c in prof["commands"]:
                    crt.Session.SetStatusText("%s: %s" % (hostname, c))
                    out = self.run(scr, prompt, c)
                    fh.write("%s %s\n%s\n" % (prompt, c, out))
        except Exception as e:
            status = "error: %s" % e
        finally:
            try:
                if tab:
                    tab.Session.Disconnect()
                    tab.Close()
            except Exception:
                pass
        self.summary.append([started.strftime("%Y-%m-%d %H:%M:%S"), site, label, hostname, vendor, status, fname])

    def write_summary(self):
        p = os.path.join(self.outdir, "_collect-summary.csv")
        new = not os.path.exists(p)
        with open(p, "a", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            if new:
                w.writerow(["time", "site", "target", "hostname", "vendor", "status", "file"])
            w.writerows(self.summary)
        return p


def main():
    crt.Screen.Synchronous = True
    default_mode = "3" if HOSTS else "1"
    mode = crt.Dialog.Prompt(
        "Targets:\n 1 = saved sessions in a session folder\n 2 = host list CSV (site,hostname,ip,vendor)\n"
        " 3 = embedded HOSTS list (%d hosts)\n\nVendor profile: %s" % (len(HOSTS), VENDOR),
        "STP collector", default_mode)
    if mode == "":
        return
    targets = []   # (connect_args, label, site, vendor)
    user = pw = enable_pw = ""
    if mode.strip() == "1":
        folder = crt.Dialog.Prompt("Saved-session folder to collect (as shown in Session Manager,\n"
                                   "e.g. Customer/Site A).  Blank = ALL saved sessions.", "Session folder", SITE_NAME if HOSTS else "")
        rx = crt.Dialog.Prompt("Optional: only sessions whose path matches this regex\n(e.g. -ACC-|-CORE-). Blank = all.", "Name filter", "")
        sess = list_sessions(folder, rx)
        if not sess:
            crt.Dialog.MessageBox("No saved sessions found under '%s'." % folder, "STP collector", ICON_WARN)
            return
        for s in sess:
            parts = s.split("/")
            site = parts[-2] if len(parts) > 1 else (folder or "default")
            targets.append(('/S "%s"' % s, s, site, VENDOR))
    else:
        rows = HOSTS
        if mode.strip() == "2":
            path = crt.Dialog.FileOpenDialog("Host list CSV", "Open", "", "CSV Files (*.csv)|*.csv||")
            if not path:
                return
            rows = read_hosts_csv(path)
        user = crt.Dialog.Prompt("SSH username:", "Credentials", os.environ.get("USERNAME", ""))
        if user == "":
            return
        pw = crt.Dialog.Prompt("SSH password for %s:" % user, "Credentials", "", True)
        for site, name, ip, v in rows:
            v = (v or VENDOR).lower()
            if VENDOR not in ("auto", "") and v and v != VENDOR:
                continue   # vendor-specific script skips other vendors in the list
            args = '/SSH2 /ACCEPTHOSTKEYS /L "%s" /PASSWORD "%s" %s' % (user, pw.replace('"', '\\"'), ip)
            targets.append((args, "%s (%s)" % (name or ip, ip), site or SITE_NAME or "default", v or "auto"))
    if VENDOR in ("cisco", "aruba", "auto"):
        enable_pw = crt.Dialog.Prompt("Enable password (only used if a switch lands at '>' ). Blank = none.",
                                      "Enable", "", True)
    if not targets:
        crt.Dialog.MessageBox("Nothing to do for vendor '%s'." % VENDOR, "STP collector", ICON_WARN)
        return
    preview = "\n".join(t[1] for t in targets[:25]) + ("\n... (%d more)" % (len(targets) - 25) if len(targets) > 25 else "")
    if crt.Dialog.MessageBox("Collect from %d switch(es)?\n\n%s" % (len(targets), preview),
                             "STP collector", BUTTON_YESNO) != IDYES:
        return
    outdir = crt.Dialog.Prompt("Output folder:", "Output",
                               os.path.join(os.environ.get("USERPROFILE", ""), "Documents", "STP-Collect",
                                            datetime.datetime.now().strftime("%Y-%m-%d")))
    if not outdir:
        return
    os.makedirs(outdir, exist_ok=True)
    col = Collector(outdir, user, pw, enable_pw)
    for i, t in enumerate(targets, 1):
        crt.Session.SetStatusText("STP collector %d/%d: %s" % (i, len(targets), t[1]))
        col.collect(*t)
    p = col.write_summary()
    bad = [s for s in col.summary if s[5] != "ok"]
    crt.Dialog.MessageBox("Done: %d ok, %d failed.\n\nFiles: %s\nSummary: %s%s" % (
        len(col.summary) - len(bad), len(bad), outdir, p,
        ("\n\nFailed:\n" + "\n".join("%s - %s" % (b[2], b[5]) for b in bad[:20])) if bad else ""),
        "STP collector", ICON_INFO)


main()
