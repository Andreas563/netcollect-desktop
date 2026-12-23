//! READ-ONLY guard: every command line sent to a switch passes [`check`]. Same rules as NETCOLLECT 3.21.1.
use once_cell::sync::Lazy;
use regex::Regex;

static ALLOW: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"(?i)^show(\s+[A-Za-z0-9_\-./:,]+)*$",
        // H3C / HPE Comware: "display <words>" is its "show"
        r"(?i)^display(\s+[A-Za-z0-9_\-./:,]+)+$",
        r"(?i)^screen-length\s+disable$",
        // file listing (free flash, does a file exist) - read-only on every vendor
        r"(?i)^dir(\s+[a-z0-9]{2,12}:/?[A-Za-z0-9._\-/]{0,200})?$",
        r"(?i)^get\s+(system\s+(status|global|interface|performance\s+status|flan-cloud-mgr\s+connection-info)|switch(\s+[a-z0-9\-]+){1,3}|switch-controller\s+global|router\s+info\s+routing-table\s+all)$",
        r"(?i)^diagnose\s+(stp\s+instance\s+list|switch\s+physical-ports\s+summary|sys\s+ntp\s+status)$",
        r"(?i)^terminal\s+(length|width)\s+\d{1,3}$",
        // paging off for this session: Cisco Small Business / Extreme Fabric Engine (VOSS)
        r"(?i)^terminal\s+(datadump|more\s+disable)$",
        r"(?i)^no\s+page$",
        r"(?i)^enable$",
    ]
    .iter()
    .map(|r| Regex::new(r).unwrap())
    .collect()
});
static DENY: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[|;<>&`$\r\n\t]|\b(redirect|append|tee|write|copy|erase|delete|reload|configure|conf|set|unset|execute|clear|boot|format|debug|reset|shutdown|save)\b").unwrap()
});

pub const DESCRIPTION: &[&str] = &[
    "Only these command forms can ever be sent to a switch:",
    "  show <words>                 (no pipes, no redirects)",
    "  get system status|global|interface|performance status|flan-cloud-mgr connection-info   (FortiSwitch)",
    "  get switch <words> | get switch-controller global | get router info routing-table all   (FortiSwitch)",
    "  diagnose stp instance list | diagnose switch physical-ports summary | diagnose sys ntp status   (FortiSwitch)",
    "  display <words>              (H3C / HPE Comware; no pipes, no redirects)",
    "  dir [flash:/<file>]          (file listing)",
    "  terminal length|width <n>, no page, screen-length disable   (paging off for this session only)",
    "  enable                       (privileged EXEC, not configuration mode)",
    "  terminal datadump (Cisco Small Business), terminal more disable (Extreme Fabric Engine)   (paging off for this session only)",
    "  set cli screen-length 0, set cli screen-width 0   (Juniper, exactly these - this CLI session only, not the configuration)",
    "  show boot, display boot-loader   (exactly these - the boot image setting)",
    "Blocked anywhere in a command: | ; < > & ` $ and the words redirect, append, tee, write, copy, erase, delete, reload, configure, conf, set, unset, execute, clear, boot, format, debug, reset, shutdown, save.",
    "Sessions are ended by closing the SSH connection - no logout or save prompts are answered.",
    "Push changes: lines that change logins or management access (AAA login/enable/exec, users, passwords, TACACS+, VTY/console, SSH server, management ACLs) are refused unless 'Allow login and management access changes' is ticked, and then only with the rollback timer on.",
    "Exception: the Push VLANs page. It sends only commands you reviewed and approved there (create a VLAN, name it, add it to trunk ports), plus save / rollback commands, each step checked - see change.rs.",
    "Exception: Update switch (firmware). It sends only the copy / verify / boot / reload commands NETCOLLECT generated for the switch and you approved, each checked against fixed forms - see firmware.rs.",
];

/// commands that contain a blocked word ("boot", "set") but change nothing on the switch: allowed exactly as written.
/// Junos "set cli ..." is an operational-mode command for the current CLI session; the configuration can only be
/// changed after "configure", which is never sent.
pub const READ_EXACT: &[&str] = &["show boot", "display boot-loader", "set cli screen-length 0", "set cli screen-width 0"];

pub fn is_allowed(cmd: &str) -> bool {
    let c = cmd.trim();
    if READ_EXACT.contains(&cmd) { return true; }
    !c.is_empty() && !DENY.is_match(cmd) && ALLOW.iter().any(|r| r.is_match(c))
}

pub fn check(cmd: &str) -> Result<(), String> {
    if is_allowed(cmd) {
        Ok(())
    } else {
        crate::log::warn(&format!("BLOCKED non-read-only command: {cmd}"));
        Err(format!("Blocked by read-only guard: {cmd}"))
    }
}

pub fn paging(vendor: &str) -> &'static [&'static str] {
    match vendor {
        "cisco" => &["terminal length 0", "terminal width 511"],
        "aruba" | "arubacx" => &["no page"],
        // Comware 5 and 7: paging off for this session only (user view)
        "comware" => &["screen-length disable"],
        "ciscosb" => &["terminal datadump", "terminal width 511"],
        "juniper" => &["set cli screen-length 0", "set cli screen-width 0"],
        "voss" => &["terminal more disable"],
        // Extreme EXOS: "disable clipaging" is not a show command, so the pager is answered with Space (like FortiSwitch)
        _ => &[],
    }
}

pub const VENDORS: &[&str] = &["cisco", "aruba", "arubacx", "fortinet", "comware", "ciscosb", "juniper", "extreme", "voss"];

/// Cisco Nexus (NX-OS) runs under the vendor "cisco", but names several commands differently ("show interface", not
/// "show interfaces"). The collector uses this list when "show version" says NX-OS.
pub const NXOS_COMMANDS: &[&str] = &[
    "show version", "show running-config", "show startup-config", "show spanning-tree", "show spanning-tree detail", "show spanning-tree summary",
    "show spanning-tree mst configuration", "show lldp neighbors detail", "show cdp neighbors detail", "show port-channel summary", "show interface status",
    "show ip interface brief", "show ip route", "show interface", "show interface transceiver details", "show clock", "show ntp peer-status", "show vpc",
    "show ip ospf neighbors", "show ip bgp summary", "show hsrp brief", "show vrrp", "show vlan brief", "show vtp status",
];

pub fn commands(vendor: &str) -> Option<&'static [&'static str]> {
    Some(match vendor {
        "cisco" => &[
            "show version", "show running-config", "show startup-config", "show spanning-tree", "show spanning-tree detail", "show spanning-tree summary",
            "show lldp neighbors detail", "show cdp neighbors detail", "show etherchannel summary", "show interfaces status",
            "show ip interface brief", "show ip route", "show interfaces", "show interfaces transceiver", "show clock", "show ntp status", "show switch",
            "show ip ospf neighbor", "show ip bgp summary", "show standby brief", "show hsrp brief", "show vrrp brief", "show vlan brief", "show vtp status",
        ],
        "aruba" => &[
            "show system", "show running-config", "show config", "show spanning-tree", "show spanning-tree detail", "show spanning-tree mst-config",
            "show lldp info remote-device", "show trunks", "show interfaces brief", "show interfaces transceivers detail", "show ip route", "show time", "show ntp status", "show sntp", "show vsf", "show stacking",
            "show ip ospf neighbor", "show vrrp",
        ],
        "arubacx" => &[
            "show system", "show running-config", "show startup-config", "show spanning-tree", "show spanning-tree detail", "show spanning-tree summary root",
            "show spanning-tree mst-config", "show spanning-tree mst", "show spanning-tree inconsistent-ports", "show lldp neighbor-info",
            "show lldp neighbor-info detail", "show lacp aggregates", "show interface brief", "show interface", "show interface transceiver detail",
            "show ip interface brief", "show ip route", "show ip route all-vrfs", "show clock", "show ntp status", "show vsf", "show vsx status",
            "show ip ospf neighbors all-vrfs", "show bgp all summary", "show vrrp brief",
        ],
        // FortiSwitchOS has no read-only "paging off" command (it is "config system console"), so the pager is answered with Space.
        // "get system global" / "get switch-controller global" / "get system flan-cloud-mgr connection-info" tell whether a
        // FortiGate manages the switch (FortiLink) - the page then blocks changes to it. Commands a release does not know only
        // print "command parse error" and collection goes on.
        "fortinet" => &[
            "get system status", "get system performance status", "get system global", "get switch-controller global", "get system flan-cloud-mgr connection-info",
            "show", "get system interface", "get switch interface", "show full-configuration switch interface", "get switch physical-port", "diagnose switch physical-ports summary",
            "get switch vlan", "get switch stp settings", "get switch stp instance", "diagnose stp instance list",
            "get switch lldp neighbors-summary", "get switch lldp neighbors-detail", "get switch lldp auto-isl-status", "get switch trunk",
            "get switch modules summary", "get switch modules detail", "get router info routing-table all", "diagnose sys ntp status",
        ],
        // H3C / HPE Comware 5 and 7 (H3C S5xxx/S6xxx, HPE FlexFabric 5700/5900/5920/5940/5945, HPE 5130/5510/5800/5820).
        // Where Comware 5 and 7 differ, both forms are listed: the one a release does not know only prints
        // "% Unrecognized command found at '^' position." and collection goes on.
        "comware" => &[
            "display version", "display device manuinfo", "display current-configuration", "display saved-configuration",
            "display stp", "display stp brief", "display stp root", "display stp region-configuration",
            "display lldp neighbor-information verbose", "display lldp neighbor-information", "display link-aggregation summary",
            "display interface brief", "display ip interface brief", "display ip routing-table", "display interface",
            "display transceiver diagnosis interface", "display transceiver interface", "display clock", "display ntp-service status",
            "display irf", "display ospf peer", "display bgp peer ipv4", "display bgp peer", "display vrrp", "display vlan brief",
        ],
        // Cisco Small Business / Cisco Business (SG, SF, SX 200-550, CBS 220-350, Catalyst 1200/1300)
        "ciscosb" => &[
            "show version", "show system", "show running-config", "show startup-config", "show spanning-tree", "show lldp neighbors",
            "show cdp neighbors detail", "show interfaces status", "show interfaces counters", "show vlan", "show ip interface", "show ip route", "show clock", "show sntp status",
        ],
        // Juniper Junos (EX, QFX). Older and newer (ELS) releases differ; an unknown form only prints "syntax error".
        // "show lldp neighbors interface <port>" is added per port with a neighbour (management address, description).
        "juniper" => &[
            "show version", "show configuration", "show chassis hardware", "show virtual-chassis", "show spanning-tree bridge", "show spanning-tree interface",
            "show spanning-tree mstp configuration", "show lldp neighbors", "show vlans", "show lacp interfaces", "show interfaces extensive",
            "show interfaces diagnostics optics", "show route", "show system uptime", "show ntp associations", "show ospf neighbor", "show bgp summary",
        ],
        // Extreme EXOS / Switch Engine (Summit X4xx-X8xx, 5320-5720). "no-refresh": without it "show ports" keeps the screen.
        // "show stpd <domain>" and "show stpd <domain> ports" are added for each spanning-tree domain.
        "extreme" => &[
            "show switch", "show version", "show configuration", "show stpd", "show lldp neighbors detailed", "show edp ports all", "show sharing",
            "show vlan", "show ports no-refresh", "show ports statistics no-refresh", "show ports rxerrors no-refresh", "show ports txerrors no-refresh",
            "show ports transceiver information", "show iproute", "show stacking", "show sntp-client", "show ospf neighbor", "show bgp neighbor",
        ],
        // Extreme Fabric Engine / VOSS (VSP 4000-8600, 5320-5720 with Fabric Engine)
        "voss" => &[
            "show sys-info", "show software", "show running-config", "show spanning-tree mstp status", "show spanning-tree mstp port role", "show spanning-tree mstp config",
            "show spanning-tree rstp status", "show spanning-tree rstp port role", "show lldp neighbor", "show mlt", "show vlan basic",
            "show interfaces gigabitEthernet name", "show interfaces gigabitEthernet error", "show interfaces gigabitEthernet statistics", "show ip route", "show clock",
            "show ntp statistics", "show ip ospf neighbor", "show isis adjacencies",
        ],
        _ => return None,
    })
}

/// Vendors NETCOLLECT may change (VLAN push, install wizard). All others are read-only: refused here as well as on the page.
pub const CHANGE_VENDORS: &[&str] = &["cisco", "aruba", "arubacx", "fortinet", "comware"];

// ------------------------------------------------------------------ change commands (VLAN push)
// A separate, much narrower list than "everything a CLI can do": only what adds a VLAN and tags it on ports
// that already are trunks. These lines come from the page (the plan the user approved) and are checked again
// here before each one is sent. Save / rollback commands are generated by the program itself (see change.rs).
static CHANGE_COMMON: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"^(configure terminal|configure|end|exit)$",
        r"^vlan (\d{1,4})$",
        r"^name [A-Za-z0-9_.\-]{1,32}$",
        r"^interface [A-Za-z0-9/.:\-]{1,32}( \d{1,4})?$",
    ]
    .iter().map(|r| Regex::new(r).unwrap()).collect()
});
static CHANGE_VENDOR: Lazy<Vec<(&'static str, Regex)>> = Lazy::new(|| {
    vec![
        // "add" only: without it IOS / NX-OS REPLACE the allowed list
        ("cisco", Regex::new(r"^switchport trunk allowed vlan add \d{1,4}(,\d{1,4}){0,31}$").unwrap()),
        // AOS-CX adds to the allowed list (the planner only uses it on ports that already are trunks)
        ("arubacx", Regex::new(r"^vlan trunk allowed \d{1,4}(,\d{1,4}){0,31}$").unwrap()),
        // ProVision: inside "vlan N" - tag ports / trunks (Trk)
        ("aruba", Regex::new(r"^tagged [A-Za-z0-9/,\-]{1,240}$").unwrap()),
    ]
});

// FortiSwitch (standalone): create a VLAN with a description (FortiSwitchOS has no VLAN name) and set a trunk's
// allowed-vlans. "set allowed-vlans" REPLACES the list: the page builds it from the list read in the pre-check plus
// the new VLANs, and the run stops when the switch differs from the approved plan.
static CHANGE_FORTI: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"^config switch (vlan|interface)$",
        r"^edit (\d{1,4})$",
        r#"^edit "?[A-Za-z0-9_./\-]{1,32}"?$"#,
        r"^set description [A-Za-z0-9_.\-]{1,32}$",
        r"^set allowed-vlans \d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?){0,127}$",
        r"^(next|end)$",
    ]
    .iter().map(|r| Regex::new(r).unwrap()).collect()
});

/// One line of an approved VLAN change. Everything else (no, default, shutdown, access, mode, erase, …) is refused.
pub fn check_change(vendor: &str, cmd: &str) -> Result<(), String> {
    let c = cmd.trim();
    if !CHANGE_VENDORS.contains(&vendor) { return Err(format!("'{vendor}' switches are read-only in NETCOLLECT: '{c}'")); }
    if c.is_empty() || c.len() > 600 || c.chars().any(|ch| ch.is_control()) { return Err(format!("not allowed in a VLAN change: '{c}'")); }
    if vendor == "fortinet" {
        if c.contains(['|', ';', '<', '>', '&', '`', '$', '\\']) || !CHANGE_FORTI.iter().any(|r| r.is_match(c)) { return Err(format!("not allowed in a VLAN change: '{c}'")); }
        if let Some(m) = Regex::new(r"^edit (\d{1,4})$").unwrap().captures(c) {
            let v: u32 = m[1].parse().unwrap_or(0);
            if !(1..=4094).contains(&v) { return Err(format!("VLAN {v} cannot be used")); }
        }
        if c.starts_with("set allowed-vlans") {
            for n in Regex::new(r"\d{1,4}").unwrap().find_iter(c) { let v: u32 = n.as_str().parse().unwrap_or(0); if !(1..=4094).contains(&v) { return Err(format!("VLAN {v} cannot be used")); } }
        }
        return Ok(());
    }
    if vendor == "comware" { return check_change_comware(c); }
    if c.len() > 300 { return Err(format!("not allowed in a VLAN change: '{c}'")); }
    // a VLAN name is free text within [A-Za-z0-9_.-] (it may contain words like "no" or "access")
    if Regex::new(r"^name [A-Za-z0-9_.\-]{1,32}$").unwrap().is_match(c) { return Ok(()); }
    if DENY_CHANGE.is_match(c) {
        return Err(format!("not allowed in a VLAN change: '{c}'"));
    }
    if let Some(m) = Regex::new(r"^vlan (\d{1,4})$").unwrap().captures(c) {
        let v: u32 = m[1].parse().unwrap_or(0);
        if !(2..=4094).contains(&v) || (vendor == "cisco" && (1002..=1005).contains(&v)) { return Err(format!("VLAN {v} cannot be used")); }
    }
    for n in Regex::new(r"\d{1,4}").unwrap().find_iter(c) {
        if c.starts_with("switchport trunk") || c.starts_with("vlan trunk") {
            let v: u32 = n.as_str().parse().unwrap_or(0);
            if !(2..=4094).contains(&v) { return Err(format!("VLAN {v} cannot be used")); }
        }
    }
    if CHANGE_COMMON.iter().any(|r| r.is_match(c)) { return Ok(()); }
    if CHANGE_VENDOR.iter().any(|(v, r)| *v == vendor && r.is_match(c)) { return Ok(()); }
    Err(format!("not allowed in a VLAN change: '{c}'"))
}
// H3C / HPE Comware: enter system view, create / name a VLAN, and add it to a trunk ("port trunk permit vlan" ADDS to
// the permitted list) or as tagged to a hybrid port. "quit" leaves a view, "return" goes back to user view.
static CHANGE_COMWARE: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"^(system-view|quit|return)$",
        r"^vlan (\d{1,4})$",
        r"^interface [A-Za-z0-9/.:\-]{1,40}$",
        r"^port trunk permit vlan \d{1,4}( \d{1,4}){0,31}$",
        r"^port hybrid vlan \d{1,4}( \d{1,4}){0,31} tagged$",
    ]
    .iter().map(|r| Regex::new(r).unwrap()).collect()
});
static DENY_COMWARE_CHANGE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[|;<>&`$\\]|\b(undo|all|to|untagged|pvid|link-type|access|reboot|save|reset|delete|format|shutdown|startup|boot-loader|scheduler|rollback|configuration)\b").unwrap()
});
fn check_change_comware(c: &str) -> Result<(), String> {
    if c.len() > 300 { return Err(format!("not allowed in a VLAN change: '{c}'")); }
    if Regex::new(r"^name [A-Za-z0-9_.\-]{1,32}$").unwrap().is_match(c) { return Ok(()); }
    if DENY_COMWARE_CHANGE.is_match(c) || !CHANGE_COMWARE.iter().any(|r| r.is_match(c)) { return Err(format!("not allowed in a VLAN change: '{c}'")); }
    if c.starts_with("vlan ") || c.starts_with("port ") {
        for n in Regex::new(r"\d{1,4}").unwrap().find_iter(c) {
            let v: u32 = n.as_str().parse().unwrap_or(0);
            if !(2..=4094).contains(&v) { return Err(format!("VLAN {v} cannot be used")); }
        }
    }
    Ok(())
}
static DENY_CHANGE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[|;<>&`$\\]|\b(no|default|remove|erase|delete|reload|boot|format|debug|reset|shutdown|clear|copy|write|mode|access|native|untagged|none|all|except|replace|rollback|checkpoint)\b").unwrap()
});

// ------------------------------------------------------------------ config changes (Push changes page)
// Lines the user reviewed on the Push changes page: interface edits, hostname, management IP, scripts and
// running-config edits. They are sent inside configuration mode only (the engine enters it, the page cannot
// leave it: a line that would end in exec mode stops the run). Refused anywhere in a line: shell / pipe
// characters and everything that can take a switch down beyond what the rollback restores, or that the
// engine itself owns (save, reload, rollback, checkpoints).
static DENY_CONFIG: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[|;<>`$\\]|^\s*do\s|^\s*(end|configure|conf)\b|\b(erase|format|delete|boot|reload|write|copy|rollback|checkpoint|zeroize|factory|factory-default|debug|undebug|startup-config|repeat|kill|archive|squeeze|fsck|upgrade|install)\b").unwrap()
});
/// free text (descriptions, names): only length / control characters matter
static FREE_TEXT: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)^(description|name|alias|banner motd|snmp-server (location|contact))\s+["A-Za-z0-9 _.,:/()&@#'+=*!?\-]{0,240}$"#).unwrap());

/// Lines that change who can log in to the switch or how: AAA login / enable / exec authorization, local users and
/// passwords, TACACS+, VTY / console lines, SSH server settings, management ACLs. A mistake here locks everybody out,
/// so they are refused unless the user ticked "allow login and management access changes" for this push.
/// Port access (802.1X / MAC auth: "aaa authentication dot1x", "aaa port-access", "aaa authentication port-access",
/// "aaa authorization network") and "crypto key generate rsa" stay allowed - they do not change management logins.
static ACCESS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?ix)^\s*(no\s+)?(
        aaa\s+new-model
      | aaa\s+authentication\s+(login|enable|ssh|telnet|console|web|web-browser|minus|allow-vlan|mgmt|local-user|num-attempts|lockout|password|rest|https-server)\b
      | aaa\s+authorization\s+(exec|commands|console|config-commands|configuration|group|login|reverse-access)\b
      | aaa\s+accounting\s+(exec|commands|connection|system|all-mgmt)\b
      | aaa\s+(server-group|group\s+server)\b.*\b(tacacs|tacacs\+)\b
      | username\b | user\s+\S+ | user-group\b | enable\s+(secret|password|algorithm-type)\b
      | password\s+(manager|operator|all|minimum-length|complexity|configuration)\b | password\b
      | tacacs(-server)?\b | tacacs\s+server\b
      | line\s+(vty|con|console|aux)\b | transport\s+(input|output)\b | access-class\b | login(\s|$) | exec-timeout\b | privilege\b
      | ip\s+ssh\b | ssh\s+server\b | ip\s+authorized-managers\b | ipv6\s+authorized-managers\b | management-access\b
      | crypto\s+key\s+(zeroize|import)\b | console\s+(local-terminal|inactivity-timer)\b
      | config\s+system\s+(admin|accprofile|api-user|password-policy|console)\b | config\s+user\b
      | set\s+(allowaccess|trusthost\d*|ip6-trusthost\d*|admin-\S+|accprofile|password|passwd|admintimeout)\b
      | append\s+allowaccess\b | unselect\s+allowaccess\b | unset\s+(allowaccess|trusthost\d*|password|accprofile)\b
      | undo\s+(local-user|user-interface|line|authentication-mode|user-role|ssh|telnet|hwtacacs|super|password|ip\s+https?)\b
      | local-user\b | user-interface\b | line\s+(class|vty|con|aux)\b | authentication-mode\b | user-role\b | ssh\s+(user|server)\b
      | telnet\s+server\b | hwtacacs\b | super\s+(password|authentication-mode|default)\b | (authentication|authorization|accounting)\s+login\b
      | password-control\b | ip\s+https?\s+(enable|acl)\b | stelnet\s+server\b | sftp\s+server\b
    )").unwrap()
});

/// FortiSwitchOS: lines the engine owns or that go beyond what the revert restores
static DENY_FORTI: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[|;<>`$\\]|^\s*(execute|exec|diagnose|diag|get|show|purge|delete|clone|rename|move|sudo)\b|\b(cfg-save|cfg-revert-timeout|switch-mgmt-mode|factoryreset|factory-reset|reboot|shutdown|restore|backup|upgrade|format)\b").unwrap()
});
static FREE_TEXT_FORTI: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)^set\s+(description|alias|hostname)\s+"?[A-Za-z0-9 _.,:/()&@#'+=*!?\-]{0,240}"?$"#).unwrap());

/// Comware (inside system view): lines the engine owns or that go beyond what the rollback restores. "quit" is allowed
/// (it leaves an interface / VLAN view); a "quit" too many lands in user view and stops the run.
static DENY_COMWARE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[|;<>`$\\]|^\s*(return|system-view|save|reboot|startup|boot-loader|delete|undelete|format|reset|scheduler|tftp|ftp|sftp|scp|copy|move|rename|mkdir|rmdir|fixdisk|install|issu|patch|archive|backup|restore|configuration|debugging|terminal|display|super|irf-port-configuration)\b|\b(factory|zeroize)\b").unwrap()
});
static FREE_TEXT_COMWARE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)^(description|name|sysname|snmp-agent sys-info (location|contact))\s+["A-Za-z0-9 _.,:/()&@#'+=*!?\-]{0,240}$"#).unwrap());

/// A switch also takes shortened words ("usern x", "lin vty 0 4", "relo"), which the lists above do not name. These are the
/// words that must be recognised when shortened: at the start of a line, and the second and third word after them.
/// Left out are words whose short form is an ordinary command: "authentication" (802.1X), "log" (logging), "inst" (instance).
const SHORT_ACCESS: [&[&str]; 3] = [
    &["aaa", "username", "enable", "line", "transport", "exec-timeout", "privilege", "tacacs", "tacacs-server", "password", "crypto", "ip", "ssh",
      "local-user", "user-interface", "user-role", "hwtacacs", "super", "telnet", "stelnet", "sftp", "config", "set"],
    &["new-model", "authentication", "authorization", "accounting", "group", "server-group", "server", "secret", "password", "vty", "console", "aux", "input", "output",
      "ssh", "authorized-managers", "key", "system", "allowaccess", "accprofile", "passwd", "trusthost"],
    &["login", "enable", "exec", "commands", "console", "config-commands", "connection", "zeroize", "import", "admin", "accprofile", "api-user", "password-policy"],
];
const SHORT_DENY: &[&str] = &["erase", "format", "delete", "reload", "write", "copy", "rollback", "checkpoint", "configure"];
const SHORT_DENY_COMWARE: &[&str] = &["save", "reboot", "startup", "boot-loader", "delete", "undelete", "format", "reset", "scheduler", "tftp", "copy", "return"];

/// every way the first words of a line can be written out in full (the line itself first)
fn written_out(cmd: &str, words: &[&[&str]]) -> Vec<String> {
    let toks: Vec<&str> = cmd.split_whitespace().collect();
    let neg = toks.first().is_some_and(|t| ["no", "undo"].contains(&t.to_lowercase().as_str())) as usize;
    let mut out = vec![toks[..neg].join(" ")];
    for (i, t) in toks[neg..].iter().enumerate() {
        let (low, min) = (t.to_lowercase(), if i == 0 { 3 } else { 1 });
        let mut opts = vec![t.to_string()];
        if let Some(w) = words.get(i) { opts.extend(w.iter().filter(|w| low.len() >= min && w.len() > low.len() && w.starts_with(&low)).map(|w| w.to_string())); }
        out = out.iter().flat_map(|p| opts.iter().map(move |o| if p.is_empty() { o.clone() } else { format!("{p} {o}") })).collect();
    }
    out
}
fn short_deny(cmd: &str, words: &[&str], deny: &Regex) -> bool {
    cmd.eq_ignore_ascii_case("wr") || cmd.to_lowercase().starts_with("wr ") || written_out(cmd, &[words]).iter().skip(1).any(|l| deny.is_match(l))
}

/// true when a line changes logins or management access, also when its words are shortened
pub fn access_line(cmd: &str) -> bool {
    let c = cmd.trim();
    if ACCESS.is_match(c) { return true; }
    // descriptions and names are free text
    if [&FREE_TEXT, &FREE_TEXT_FORTI, &FREE_TEXT_COMWARE].iter().any(|r| r.is_match(c)) { return false; }
    written_out(c, &SHORT_ACCESS).iter().any(|l| ACCESS.is_match(l))
}

/// One line of an approved configuration change. `vendor` is kept for vendor specific rules later.
/// `allow_access`: the user explicitly allowed changes to logins and management access for this push.
pub fn check_config(vendor: &str, cmd: &str, allow_access: bool) -> Result<(), String> {
    let c = cmd.trim();
    if !CHANGE_VENDORS.contains(&vendor) { return Err(format!("'{vendor}' switches are read-only in NETCOLLECT: '{c}'")); }
    if c.is_empty() || c.len() > 400 || c.chars().any(|ch| ch.is_control()) { return Err(format!("not allowed in a configuration change: '{c}'")); }
    if c.starts_with('!') { return Err("comment lines ('!') are not sent - remove them".into()); }
    if !allow_access && access_line(c) {
        return Err(format!("'{c}' changes logins or management access (AAA, users, passwords, VTY/console, SSH) - tick 'Allow login and management access changes' to push it"));
    }
    if vendor == "fortinet" {
        if c.starts_with('#') { return Err("comment lines ('#') are not sent - remove them".into()); }
        if FREE_TEXT_FORTI.is_match(c) { return Ok(()); }
        if DENY_FORTI.is_match(c) { return Err(format!("not allowed in a configuration change: '{c}' (saving, the revert timer, execute / diagnose commands and deleting entries are done by NETCOLLECT itself or not at all)")); }
        return Ok(());
    }
    if vendor == "comware" {
        if c.starts_with('#') { return Err("comment lines ('#') are not sent - remove them".into()); }
        if FREE_TEXT_COMWARE.is_match(c) { return Ok(()); }
        if DENY_COMWARE.is_match(c) || short_deny(c, SHORT_DENY_COMWARE, &DENY_COMWARE) { return Err(format!("not allowed in a configuration change: '{c}' (save, reboot, the rollback timer, file commands and leaving system view are done by NETCOLLECT itself or not at all)")); }
        return Ok(());
    }
    if FREE_TEXT.is_match(c) { return Ok(()); }
    if DENY_CONFIG.is_match(c) || short_deny(c, SHORT_DENY, &DENY_CONFIG) { return Err(format!("not allowed in a configuration change: '{c}' (save, reload, erase, copy, boot, rollback and leaving configuration mode are done by NETCOLLECT itself or not at all)")); }
    Ok(())
}

// ------------------------------------------------------------------ reset statistics (counters only)
// A tiny allowlist for the "Reset statistics" button. These commands ONLY zero counters - interface
// statistics and spanning-tree BPDU / topology-change counters. They do not change the configuration,
// do not touch forwarding and are not persisted. Cisco only; the exact command depends on the OS, so it
// is generated here; the page sends the list the user reviewed and it must be exactly this one.
// `clear spanning-tree detected-protocols` is deliberately NOT included - that forces a protocol
// re-negotiation and can disrupt traffic.
//   ArubaOS-Switch: "clear statistics global" (all port counters), "spanning-tree clear-debug-counters"
//   AOS-CX: "clear interface statistics global" (the plain form only clears the current CLI session's view),
//           "clear spanning-tree statistics" (BPDU statistics)
pub fn reset_stats_cmds(os: &str) -> &'static [&'static str] {
    match os {
        "ios" => &["clear counters", "clear spanning-tree counters"],
        "nxos" => &["clear counters interface all", "clear spanning-tree counters"],
        "aruba" => &["clear statistics global", "spanning-tree clear-debug-counters"],
        "arubacx" => &["clear interface statistics global", "clear spanning-tree statistics"],
        // Comware (user view): all interface counters, spanning-tree statistics
        "comware" => &["reset counters interface", "reset stp"],
        _ => &[],
    }
}

/// Some Aruba releases only accept a counter-clear inside configuration mode. Entering and leaving it changes
/// nothing; this is the command to enter it (the switch is left again with "end").
pub fn reset_stats_cfg_mode(os: &str) -> Option<&'static str> {
    match os { "aruba" => Some("configure"), "arubacx" => Some("configure terminal"), _ => None }
}

/// the operating systems a vendor's switch can turn out to run
pub fn reset_stats_oses(vendor: &str) -> &'static [&'static str] {
    match vendor { "cisco" => &["ios", "nxos"], "aruba" => &["aruba"], "arubacx" => &["arubacx"], "comware" => &["comware"], _ => &[] }
}

/// A line may only be sent as a reset-statistics command if it is exactly one of the counter-clearing
/// commands generated for this OS. Anything else (pipe, redirect, another verb, a config line) is refused.
pub fn check_reset_stats(os: &str, cmd: &str) -> Result<(), String> {
    let c = cmd.trim();
    if c.is_empty() || c.len() > 60 || c.chars().any(|ch| ch.is_control()) || c.contains(['|', ';', '<', '>', '&', '`', '$', '\\']) {
        return Err(format!("not allowed as a reset-statistics command: '{c}'"));
    }
    if reset_stats_cmds(os).contains(&c) { Ok(()) } else { Err(format!("not a reset-statistics command: '{c}'")) }
}

// ------------------------------------------------------------------ firmware updates (Update switch)
// The commands of a firmware update are generated by the program (firmware.rs), never typed on the page, and each
// one must match one of these exact forms for the switch's OS before it is sent. File names, user names, server
// addresses and VRF names are restricted to plain characters, so nothing can be appended to a command.
const FW_NAME: &str = r"[A-Za-z0-9._\-]{1,120}";
const FW_PATH: &str = r"[A-Za-z0-9._\-/]{1,200}";
const FW_USER: &str = r"[A-Za-z0-9._\-]{1,64}";
const FW_IP: &str = r"(?:\d{1,3}\.){3}\d{1,3}";
static FW_RULES: Lazy<Vec<(&'static str, Regex)>> = Lazy::new(|| {
    let r = |p: String| Regex::new(&format!("^(?:{p})$")).unwrap();
    let (n, pa, u, ip) = (FW_NAME, FW_PATH, FW_USER, FW_IP);
    let mut v: Vec<(&'static str, Regex)> = vec![];
    for os in ["ios", "iosxe"] {
        v.push((os, r(format!(r"copy tftp://{ip}/{n} flash:{n}"))));
        v.push((os, r(format!(r"copy ftp://{u}:[A-Za-z0-9!#%^*()_+=.,~\-]{{1,64}}@{ip}/{pa} flash:{n}"))));
        v.push((os, r(format!(r"copy scp://{u}@{ip}/{pa} flash:{n}"))));
        v.push((os, r(format!(r"copy flash:{n} flash\d{{1,2}}:{n}"))));
        v.push((os, r(format!(r"verify /md5 flash\d{{0,2}}:{n}"))));
        v.push((os, r("configure terminal|end|no boot system|write memory|reload".into())));
        v.push((os, r(format!(r"boot system (switch all )?flash:{n}"))));
    }
    v.push(("iosxe", r(format!(r"install add file flash:{n}"))));
    v.push(("iosxe", r("install activate|install commit|install remove inactive".into())));
    v.push(("aruba", r(format!(r"copy tftp flash {ip} {n} (primary|secondary)"))));
    v.push(("aruba", r(format!(r"copy sftp flash {u}@{ip} {pa} (primary|secondary)"))));
    v.push(("aruba", r("boot set-default flash (primary|secondary)|reload".into())));
    v.push(("arubacx", r(format!(r"copy tftp://{ip}/{n} (primary|secondary) vrf [A-Za-z0-9_\-]{{1,32}}"))));
    v.push(("arubacx", r(format!(r"copy sftp://{u}@{ip}/{pa} (primary|secondary) vrf [A-Za-z0-9_\-]{{1,32}}"))));
    v.push(("arubacx", r("boot set-default (primary|secondary)|boot system (primary|secondary)".into())));
    // Comware 5 / 7 (user view): TFTP download into flash, MD5 (Comware 7), set the main startup image on every IRF member
    v.push(("comware", r(format!(r"tftp {ip} get {pa} flash:/{n}"))));
    v.push(("comware", r(format!(r"md5sum flash:/{n}"))));
    v.push(("comware", r(format!(r"boot-loader file flash:/{n} slot all main"))));
    v.push(("comware", r("reboot".into())));
    v
});

/// One line of a firmware update for a switch running `os` (ios, iosxe, aruba, arubacx, comware). Anything else is refused.
pub fn check_firmware(os: &str, cmd: &str) -> Result<(), String> {
    let c = cmd.trim();
    if c.is_empty() || c.len() > 400 || c.chars().any(|ch| ch.is_control()) || c.contains(['|', ';', '<', '>', '&', '`', '$', '\\', '"', '\'']) || c.contains("..") {
        return Err(format!("not allowed in a firmware update: '{c}'"));
    }
    if FW_RULES.iter().any(|(o, r)| *o == os && r.is_match(c)) { Ok(()) } else { Err(format!("not allowed in a firmware update on {os}: '{c}'")) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profiles_are_read_only() {
        for v in VENDORS {
            for c in paging(v) { assert!(is_allowed(c), "{c}"); }
            for c in commands(v).unwrap() { assert!(is_allowed(c), "{c}"); }
        }
    }
    #[test]
    fn read_only_vendors() {
        for c in NXOS_COMMANDS { assert!(is_allowed(c), "{c}"); }
        for v in VENDORS.iter().filter(|v| !CHANGE_VENDORS.contains(v)) {
            for c in ["configure terminal", "vlan 10", "name USERS", "interface ge-0/0/1", "exit", "description x"] {
                assert!(check_change(v, c).is_err() && check_config(v, c, true).is_err(), "{v} {c}");
            }
            assert!(check_firmware(v, "reload").is_err() && reset_stats_oses(v).is_empty());
        }
        for c in ["set cli screen-length 0 ", "set cli screen-length 0; configure", "set cli idle-timeout 0", "set system host-name x", "SET CLI SCREEN-LENGTH 0", "request system reboot",
                  "commit", "disable clipaging", "disable port 1", "save configuration", "unconfigure switch", "terminal more enable", "terminal datadump x", "start shell", "show configuration | save x"] {
            assert!(!is_allowed(c), "{c}");
        }
    }
    #[test]
    fn forti_rules() {
        for c in ["config switch vlan", "edit 30", "set description GUEST", "next", "end", "config switch interface", "edit port49", "edit \"port49\"", "set allowed-vlans 10,20-30,40"] {
            assert!(check_change("fortinet", c).is_ok(), "{c}");
        }
        for c in ["delete 30", "set native-vlan 30", "set allowed-vlans 0", "execute reboot", "unset allowed-vlans", "set description a;b", "config system global", "set cfg-save automatic"] {
            assert!(check_change("fortinet", c).is_err(), "{c}");
        }
        for c in ["config switch interface", "edit port5", "set description \"install closet\"", "set native-vlan 20", "set allowed-vlans 10,20", "set edge-port disabled",
                  "config port-security", "set port-security-mode 802.1X", "end", "next", "config system global", "set hostname FS-2", "unset description", "config switch physical-port", "set status down"] {
            assert!(check_config("fortinet", c, false).is_ok(), "{c}");
        }
        for c in ["execute reboot", "execute factoryreset", "set cfg-save automatic", "set cfg-revert-timeout 60", "delete 10", "diagnose sys kill 11 1", "set switch-mgmt-mode fortilink", "show", "set description a|b"] {
            assert!(check_config("fortinet", c, true).is_err(), "{c}");
        }
        for c in ["config system admin", "set allowaccess ping https", "set trusthost1 10.0.0.0 255.0.0.0", "set password x", "config user local"] {
            assert!(check_config("fortinet", c, false).is_err(), "{c}");
            assert!(check_config("fortinet", c, true).is_ok(), "{c}");
        }
    }
    #[test]
    fn comware_rules() {
        for c in ["display version", "display current-configuration", "display saved-configuration", "display stp brief", "display boot-loader", "screen-length disable", "dir", "dir flash:/", "dir flash:/5940-CMW710-R2612P07.ipe"] {
            assert!(is_allowed(c), "{c}");
        }
        for c in ["display current-configuration | include x", "display diagnostic-information > flash:/x", "save force", "reboot", "reset saved-configuration", "dir flash:/x;reboot", "system-view"] {
            assert!(!is_allowed(c), "{c}");
        }
        for c in ["system-view", "vlan 120", "name GUEST-WIFI", "quit", "interface Ten-GigabitEthernet1/0/49", "port trunk permit vlan 120 130", "interface Bridge-Aggregation1",
                  "port hybrid vlan 120 tagged", "return"] {
            assert!(check_change("comware", c).is_ok(), "{c}");
        }
        for c in ["port trunk permit vlan all", "port trunk permit vlan 10 to 20", "undo port trunk permit vlan 10", "port trunk permit vlan 1", "port hybrid vlan 120 untagged",
                  "port link-type trunk", "port access vlan 120", "port trunk pvid vlan 120", "save force", "reboot", "vlan 4095", "undo vlan 10", "name a;b", "switchport trunk allowed vlan add 120"] {
            assert!(check_change("comware", c).is_err(), "{c}");
        }
        for c in ["interface GigabitEthernet1/0/5", "port access vlan 20", "undo shutdown", "stp edged-port", "description Printer & scanner", "sysname SW-NEW", "quit",
                  "dot1x", "undo port trunk permit vlan 30", "ip address 10.1.2.3 255.255.255.0", "ip route-static 0.0.0.0 0 10.1.2.1", "vlan 20", "name USERS",
                  "port hybrid vlan 21 to 23 tagged", "undo port hybrid vlan 20", "port hybrid pvid vlan 30", "port link-type trunk", "port trunk permit vlan 10 20", "port trunk pvid vlan 10", "undo port trunk permit vlan 1", "stp port bpdu-protection enable", "undo stp edged-port",
                  "undo description", "undo ip address 10.1.2.3 255.255.255.0", "interface Vlan-interface99", "undo ip route-static 0.0.0.0 0 10.1.2.1", "stp root-protection",
                  "stp tc-restriction", "dhcp snooping enable", "dhcp snooping trust", "info-center loghost 10.0.0.9", "ntp-service enable", "ntp-service unicast-server 10.0.0.5",
                  "clock timezone CET add 01:00:00", "stp mode mstp", "lldp global enable", "header motd %Authorised access only. Activity is logged.%", "undo snmp-agent community public"] {
            assert!(check_config("comware", c, false).is_ok(), "{c}");
        }
        for c in ["save force", "return", "system-view", "reboot", "boot-loader file flash:/x.bin slot all main", "reset saved-configuration", "scheduler reboot delay 5",
                  "delete flash:/x.bin", "display current-configuration", "tftp 10.0.0.1 get x.bin", "# comment"] {
            assert!(check_config("comware", c, true).is_err(), "{c}");
        }
        for c in ["local-user admin class manage", "user-interface vty 0 63", "line vty 0 63", "authentication-mode scheme", "ssh server enable", "undo telnet server enable", "telnet server enable", "password simple x", "user-role network-admin"] {
            assert!(check_config("comware", c, false).is_err(), "{c}");
            assert!(check_config("comware", c, true).is_ok(), "{c}");
        }
        for c in ["reset counters interface", "reset stp"] { assert!(check_reset_stats("comware", c).is_ok(), "{c}"); }
        assert!(check_reset_stats("comware", "reset saved-configuration").is_err());
        for c in ["tftp 10.0.0.5 get 5940-CMW710-R2612P07.ipe flash:/5940-CMW710-R2612P07.ipe", "md5sum flash:/5940-CMW710-R2612P07.ipe", "boot-loader file flash:/5940-CMW710-R2612P07.ipe slot all main", "reboot"] {
            assert!(check_firmware("comware", c).is_ok(), "{c}");
        }
        for c in ["boot-loader file flash:/x.ipe slot all backup", "delete /unreserved flash:/old.bin", "reset saved-configuration", "tftp 10.0.0.5 put flash:/startup.cfg x", "reboot force"] {
            assert!(check_firmware("comware", c).is_err(), "{c}");
        }
    }
    #[test]
    fn change_allowlist() {
        for (v, c) in [("cisco", "configure terminal"), ("cisco", "vlan 120"), ("cisco", "name GUEST-WIFI"), ("cisco", "interface Port-channel1"),
                       ("cisco", "switchport trunk allowed vlan add 120,130"), ("cisco", "exit"), ("cisco", "end"), ("arubacx", "interface lag 1"),
                       ("arubacx", "vlan trunk allowed 120"), ("arubacx", "interface 1/1/49"), ("aruba", "configure"), ("aruba", "tagged 49-50,Trk1"),
                       ("cisco", "interface GigabitEthernet1/0/48"), ("cisco", "interface Ethernet1/49"), ("cisco", "name NO-ACCESS_all")] {
            assert!(check_change(v, c).is_ok(), "{v} {c}");
        }
        for (v, c) in [("cisco", "switchport trunk allowed vlan 120"), ("cisco", "switchport trunk allowed vlan remove 10"), ("cisco", "no vlan 10"),
                       ("cisco", "switchport mode trunk"), ("cisco", "switchport access vlan 120"), ("cisco", "vlan 1"), ("cisco", "vlan 1002"), ("cisco", "vlan 4095"),
                       ("arubacx", "vlan trunk allowed all"), ("arubacx", "vlan access 120"), ("arubacx", "vlan trunk native 120"), ("aruba", "untagged 1-10"),
                       ("aruba", "no tagged 1"), ("cisco", "shutdown"), ("cisco", "write memory"), ("cisco", "reload in 5"), ("cisco", "name a;b"),
                       ("cisco", "do show run"), ("cisco", "switchport trunk allowed vlan add 120\nreload"), ("aruba", "tagged all"), ("cisco", "interface range gi1/0/1 - 48"),
                       ("arubacx", "switchport trunk allowed vlan add 120"), ("aruba", "vlan trunk allowed 120"), ("cisco", "switchport trunk allowed vlan add 1")] {
            assert!(check_change(v, c).is_err(), "{v} {c}");
        }
    }
    #[test]
    fn config_lines() {
        for c in ["interface GigabitEthernet1/0/5", "switchport access vlan 20", "no switchport trunk allowed vlan 30", "hostname SW-NEW",
                  "description Printer & scanner - room 2", "name GUEST-WIFI", "ip address 10.1.2.3 255.255.255.0", "spanning-tree portfast",
                  "aaa port-access authenticator 1-10", "untagged 5", "exit", "shutdown", "no shutdown", "vlan 20", "interface 1/1/5",
                  "switchport mode trunk", "switchport trunk native vlan 10", "switchport trunk allowed vlan 10,20-30", "switchport trunk encapsulation dot1q",
                  "vlan trunk native 20", "vlan trunk allowed 20,30",
                  "description reset button panel"] {
            assert!(check_config("cisco", c, false).is_ok(), "{c}");
        }
        for c in ["write memory", "reload", "copy running-config startup-config", "erase startup-config", "do show run", "end", "configure terminal",
                  "boot system flash:x.bin", "delete flash:x", "show run | include x", "checkpoint auto 5", "! comment", "", "interface x\nreload",
                  "crypto key zeroize rsa"] {
            assert!(check_config("cisco", c, false).is_err(), "{c:?}");
        }
    }
    #[test]
    fn shortened_words() {
        for c in ["usern admin priv 15 sec 0 x", "ena sec 0 x", "lin vty 0 15", "line v 0 4", "lin con 0", "tran in none", "aaa new", "no aaa new-m", "aaa authen login default local",
                  "aaa authoriz ex default local", "tacac server T", "ip ss version 2", "ip auth 10.0.0.0 255.0.0.0", "privi exec level 1 show", "exec-t 0 0"] {
            assert!(check_config("cisco", c, false).is_err() && check_config("cisco", c, true).is_ok(), "{c}");
        }
        for c in ["conf sys admin", "set allowa ping https", "set pass x"] { assert!(check_config("fortinet", c, false).is_err(), "{c}"); }
        for c in ["loc admin", "user-int vty 0 4"] { assert!(check_config("comware", c, false).is_err(), "{c}"); }
        // what the rollback cannot undo stays refused, also with the box ticked
        for c in ["wr", "wr mem", "wri", "relo", "rel in 5", "cop run start", "era startup", "del flash:x", "roll running-config checkpoint x"] { assert!(check_config("cisco", c, true).is_err(), "{c}"); }
        for c in ["sav force", "reb", "undel flash:/x"] { assert!(check_config("comware", c, true).is_err(), "{c}"); }
        // ordinary lines that begin the same way
        for c in ["int gi1/0/5", "ip address 10.1.2.3 255.255.255.0", "ip add 10.1.2.3 255.255.255.0", "ip route 0.0.0.0 0.0.0.0 10.1.2.1", "ip access-group X in", "ip arp inspection vlan 10",
                  "authentication port-control auto", "aaa authentication dot1x default group radius", "aaa group server radius NAC", "logging host 10.0.0.9", "instance 1 vlan 10", "inst 1 vlan 10",
                  "tagged 5", "track 1 interface vlan 10", "default interface gi1/0/5", "crypto key generate rsa modulus 2048", "spanning-tree portfast", "service password-encryption", "ip dhcp snooping",
                  "ip helper-address 10.0.0.9", "vlan 20", "no shut", "ip default-gateway 10.1.2.1", "ip igmp snooping"] {
            assert!(check_config("cisco", c, false).is_ok(), "{c}");
        }
        for c in ["set allowed-vlans 10,20", "set status up", "config switch interface", "set native-vlan 5", "set stp-state enabled", "config system interface", "config system ntp"] { assert!(check_config("fortinet", c, false).is_ok(), "{c}"); }
        for c in ["stp mode mstp", "sysname SW1", "ip address 10.1.2.3 24", "interface Vlan-interface99", "undo shutdown", "undo stp edged-port", "dis"] { assert!(check_config("comware", c, false).is_ok(), "{c}"); }
    }
    #[test]
    fn access_lines_need_opt_in() {
        let access = ["aaa new-model", "no aaa new-model", "aaa authentication login default group tacacs+ local", "aaa authentication enable default enable",
            "aaa authorization exec default group tacacs+", "aaa authorization commands 15 default local", "username admin privilege 15 secret 0 x",
            "no username backup", "enable secret 0 x", "line vty 0 15", " transport input ssh", "access-class MGMT in", "login local",
            "tacacs server TAC1", "tacacs-server host 10.0.0.5", "ip ssh version 2", "no ip ssh server", "privilege exec level 1 show",
            "password manager user-name admin plaintext x", "aaa authentication ssh login radius local", "aaa authentication console login tacacs",
            "ip authorized-managers 10.0.0.0 255.0.0.0", "user admin group administrators password plaintext x", "ssh server vrf mgmt",
            "aaa authentication login default group tacacs local", "crypto key zeroize rsa", "line con 0", "exec-timeout 0 0"];
        for c in access {
            assert!(access_line(c), "{c}");
            assert!(check_config("cisco", c, false).is_err(), "{c}");
        }
        // allowed once the user ticked the box (crypto key zeroize stays refused by the deny list)
        for c in access.iter().filter(|c| !c.contains("zeroize")) { assert!(check_config("cisco", c, true).is_ok(), "{c}"); }
        // port access control and ordinary lines are not management access
        for c in ["aaa authentication dot1x default group radius", "aaa authorization network default group radius", "aaa accounting dot1x default start-stop group radius",
                  "aaa port-access authenticator 1-10", "aaa port-access authenticator active", "aaa authentication port-access eap-radius",
                  "aaa authentication port-access dot1x authenticator", "aaa authentication port-access mac-auth", "dot1x system-auth-control",
                  "radius server NAC1", "crypto key generate rsa modulus 2048", "service password-encryption", "logging host 10.0.0.9",
                  "description login server", "name USERS", "interface GigabitEthernet1/0/5", "switchport access vlan 20", "spanning-tree portfast"] {
            assert!(!access_line(c), "{c}");
            assert!(check_config("cisco", c, false).is_ok(), "{c}");
        }
    }
    #[test]
    fn reset_stats_only_counters() {
        // the generated commands are accepted for their OS
        for (os, c) in [("ios", "clear counters"), ("ios", "clear spanning-tree counters"),
                        ("nxos", "clear counters interface all"), ("nxos", "clear spanning-tree counters")] {
            assert!(check_reset_stats(os, c).is_ok(), "{os} {c}");
        }
        // anything else is refused - including the traffic-affecting detected-protocols and any config / pipe
        for (os, c) in [("ios", "clear spanning-tree detected-protocols"), ("ios", "reload"), ("ios", "clear counters | x"),
                        ("ios", "clear ip route *"), ("ios", "write memory"), ("ios", "clear counters interface all"),
                        ("nxos", "clear counters"), ("other", "clear counters"), ("ios", "")] {
            assert!(check_reset_stats(os, c).is_err(), "{os} {c}");
        }
        for (os, c) in [("aruba", "clear statistics global"), ("aruba", "spanning-tree clear-debug-counters"),
                        ("arubacx", "clear interface statistics global"), ("arubacx", "clear spanning-tree statistics")] {
            assert!(check_reset_stats(os, c).is_ok(), "{os} {c}");
        }
        for (os, c) in [("aruba", "clear statistics 1-48"), ("aruba", "spanning-tree"), ("aruba", "no spanning-tree"),
                        ("arubacx", "clear interface statistics"), ("arubacx", "clear spanning-tree"), ("aruba", "clear counters")] {
            assert!(check_reset_stats(os, c).is_err(), "{os} {c}");
        }
        assert!(reset_stats_cmds("fortinet").is_empty());
    }
    #[test]
    fn firmware_lines() {
        for (os, c) in [("ios", "copy tftp://10.1.1.5/c2960x-universalk9-mz.152-7.E9.bin flash:c2960x-universalk9-mz.152-7.E9.bin"),
                        ("ios", "verify /md5 flash:c2960x-universalk9-mz.152-7.E9.bin"), ("ios", "verify /md5 flash2:x.bin"), ("ios", "copy flash:x.bin flash2:x.bin"),
                        ("ios", "boot system switch all flash:x.bin"), ("ios", "no boot system"), ("ios", "copy scp://admin@10.0.0.9/img/x.bin flash:x.bin"),
                        ("ios", "copy ftp://ftpuser:Secret.1@10.0.0.9/x.bin flash:x.bin"),
                        ("iosxe", "install add file flash:cat9k_iosxe.17.09.05.SPA.bin"), ("iosxe", "install activate"), ("iosxe", "install commit"),
                        ("aruba", "copy tftp flash 10.1.1.5 WC_16_11_0013.swi secondary"), ("aruba", "boot set-default flash secondary"), ("aruba", "copy sftp flash admin@10.0.0.9 fw/WC_16_11_0013.swi primary"),
                        ("arubacx", "copy tftp://10.1.1.5/ArubaOS-CX_6300_6400_10_13_1000.swi secondary vrf mgmt"), ("arubacx", "boot set-default secondary"), ("arubacx", "boot system secondary")] {
            assert!(check_firmware(os, c).is_ok(), "{os} {c}");
        }
        for (os, c) in [("ios", "copy tftp://10.1.1.5/x.bin flash:x.bin ; reload"), ("ios", "copy tftp://10.1.1.5/x.bin nvram:startup-config"), ("ios", "delete flash:x.bin"),
                        ("ios", "format flash:"), ("ios", "boot system tftp://x"), ("ios", "copy tftp://10.1.1.5/../x flash:x"), ("ios", "install add file flash:x.bin"),
                        ("aruba", "copy tftp flash 10.1.1.5 x.swi"), ("aruba", "erase flash secondary"), ("aruba", "boot system flash secondary"),
                        ("arubacx", "copy tftp://10.1.1.5/x.swi primary"), ("arubacx", "copy tftp://10.1.1.5/x.swi startup-config vrf mgmt"), ("arubacx", "erase startup-config"),
                        ("fortinet", "execute restore image tftp x.out 10.1.1.5"), ("ios", "reload in 5"), ("ios", "copy tftp://10.1.1.5/x.bin flash:x.bin\nreload")] {
            assert!(check_firmware(os, c).is_err(), "{os} {c}");
        }
    }
    #[test]
    fn blocks_writes() {
        for c in ["write memory", "copy running-config startup-config", "configure terminal", "conf t", "show run | include x", "show run > x",
                  "reload", "show; reload", "set system x", "erase startup-config", "show running-config\r\nreload", "debug all", ""] {
            assert!(!is_allowed(c), "{c:?}");
        }
        for c in ["get system global", "get switch-controller global", "diagnose switch physical-ports summary", "get system flan-cloud-mgr connection-info"] {
            assert!(is_allowed(c), "{c}");
        }
        for c in ["get system global | grep x", "diagnose switch physical-ports clear-stats", "diagnose sys ntp set", "execute reboot", "get system admin password"] {
            assert!(!is_allowed(c), "{c}");
        }
        assert!(is_allowed("show boot"));
        for c in ["show boot system flash:x", "show boot | x", " show boot\nreload", "boot"] { assert!(!is_allowed(c), "{c:?}"); }
        for c in ["show startup-config", "show config", "show spanning-tree instance 3", "show lldp info remote-device 1,2,3", "show interfaces 1,2,A1"] {
            assert!(is_allowed(c), "{c}");
        }
    }
}
