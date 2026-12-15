//! READ-ONLY guard: every command line sent to a switch passes [`check`]. Same rules as NETCOLLECT 3.21.1.
use once_cell::sync::Lazy;
use regex::Regex;

static ALLOW: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"(?i)^show(\s+[A-Za-z0-9_\-./:,]+)*$",
        r"(?i)^get\s+(system\s+(status|global|interface|performance\s+status|flan-cloud-mgr\s+connection-info)|switch(\s+[a-z0-9\-]+){1,3}|switch-controller\s+global|router\s+info\s+routing-table\s+all)$",
        r"(?i)^diagnose\s+(stp\s+instance\s+list|switch\s+physical-ports\s+summary|sys\s+ntp\s+status)$",
        r"(?i)^terminal\s+(length|width)\s+\d{1,3}$",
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
    "  terminal length|width <n>, no page   (paging off for this session only)",
    "  enable                       (privileged EXEC, not configuration mode)",
    "Blocked anywhere in a command: | ; < > & ` $ and the words redirect, append, tee, write, copy, erase, delete, reload, configure, conf, set, unset, execute, clear, boot, format, debug, reset, shutdown, save.",
    "Sessions are ended by closing the SSH connection - no logout or save prompts are answered.",
    "Exception: the Push VLANs page. It sends only commands you reviewed and approved there (create a VLAN, name it, add it to trunk ports), plus save / rollback commands, each step checked - see change.rs.",
];

pub fn is_allowed(cmd: &str) -> bool {
    let c = cmd.trim();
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
        _ => &[],
    }
}

pub const VENDORS: &[&str] = &["cisco", "aruba", "arubacx", "fortinet"];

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
            "show", "get system interface", "get switch interface", "get switch physical-port", "diagnose switch physical-ports summary",
            "get switch vlan", "get switch stp settings", "get switch stp instance", "diagnose stp instance list",
            "get switch lldp neighbors-summary", "get switch lldp neighbors-detail", "get switch lldp auto-isl-status", "get switch trunk",
            "get switch modules summary", "get switch modules detail", "get router info routing-table all", "diagnose sys ntp status",
        ],
        _ => return None,
    })
}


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

/// One line of an approved VLAN change. Everything else (no, default, shutdown, access, mode, erase, …) is refused.
pub fn check_change(vendor: &str, cmd: &str) -> Result<(), String> {
    let c = cmd.trim();
    if c.is_empty() || c.len() > 300 || c.chars().any(|ch| ch.is_control()) { return Err(format!("not allowed in a VLAN change: '{c}'")); }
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

/// One line of an approved configuration change. `vendor` is kept for vendor specific rules later.
pub fn check_config(_vendor: &str, cmd: &str) -> Result<(), String> {
    let c = cmd.trim();
    if c.is_empty() || c.len() > 400 || c.chars().any(|ch| ch.is_control()) { return Err(format!("not allowed in a configuration change: '{c}'")); }
    if c.starts_with('!') { return Err("comment lines ('!') are not sent - remove them".into()); }
    if FREE_TEXT.is_match(c) { return Ok(()); }
    if DENY_CONFIG.is_match(c) { return Err(format!("not allowed in a configuration change: '{c}' (save, reload, erase, copy, boot, rollback and leaving configuration mode are done by NETCOLLECT itself or not at all)")); }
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
    match vendor { "cisco" => &["ios", "nxos"], "aruba" => &["aruba"], "arubacx" => &["arubacx"], _ => &[] }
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
                  "description reset button panel"] {
            assert!(check_config("cisco", c).is_ok(), "{c}");
        }
        for c in ["write memory", "reload", "copy running-config startup-config", "erase startup-config", "do show run", "end", "configure terminal",
                  "boot system flash:x.bin", "delete flash:x", "show run | include x", "checkpoint auto 5", "! comment", "", "interface x\nreload",
                  "crypto key zeroize rsa"] {
            assert!(check_config("cisco", c).is_err(), "{c:?}");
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
        for c in ["show startup-config", "show config", "show spanning-tree instance 3", "show lldp info remote-device 1,2,3", "show interfaces 1,2,A1"] {
            assert!(is_allowed(c), "{c}");
        }
    }
}
