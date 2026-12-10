//! READ-ONLY guard: every command line sent to a switch passes [`check`]. Same rules as NETCOLLECT 3.21.1.
use once_cell::sync::Lazy;
use regex::Regex;

static ALLOW: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"(?i)^show(\s+[A-Za-z0-9_\-./:,]+)*$",
        r"(?i)^get\s+(system\s+status|switch(\s+[a-z0-9\-]+){1,3}|router\s+info\s+routing-table\s+all)$",
        r"(?i)^diagnose\s+stp\s+instance\s+list$",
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
    "  get system status | get switch <words> | get router info routing-table all   (FortiSwitch)",
    "  diagnose stp instance list   (FortiSwitch)",
    "  terminal length|width <n>, no page   (paging off for this session only)",
    "  enable                       (privileged EXEC, not configuration mode)",
    "Blocked anywhere in a command: | ; < > & ` $ and the words redirect, append, tee, write, copy, erase, delete, reload, configure, conf, set, unset, execute, clear, boot, format, debug, reset, shutdown, save.",
    "Sessions are ended by closing the SSH connection - no logout or save prompts are answered.",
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
            "show ip ospf neighbor", "show ip bgp summary", "show standby brief", "show hsrp brief", "show vrrp brief",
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
        "fortinet" => &[
            "get system status", "show", "get switch stp settings", "diagnose stp instance list",
            "get switch lldp neighbors-summary", "get switch lldp neighbors-detail", "get switch trunk", "get switch modules detail", "get router info routing-table all",
        ],
        _ => return None,
    })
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
    fn blocks_writes() {
        for c in ["write memory", "copy running-config startup-config", "configure terminal", "conf t", "show run | include x", "show run > x",
                  "reload", "show; reload", "set system x", "erase startup-config", "show running-config\r\nreload", "debug all", ""] {
            assert!(!is_allowed(c), "{c:?}");
        }
        for c in ["show startup-config", "show config", "show spanning-tree instance 3", "show lldp info remote-device 1,2,3", "show interfaces 1,2,A1"] {
            assert!(is_allowed(c), "{c}");
        }
    }
}
