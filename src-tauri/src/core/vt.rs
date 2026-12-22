//! Terminal output clean-up (VT escape codes, pager prompts), same rules as 3.21.1.
use once_cell::sync::Lazy;
use regex::Regex;

static OSC: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b\][^\x07\x1b]*(\x07|\x1b\\)").unwrap());
static CSI_C: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b\[(\d*)C").unwrap());
static CUP: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b\[\d*(;\d*)?[Hf]").unwrap());
static CSI: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]").unwrap());
static ESC2: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b[()][0-9A-Za-z]|\x1b[=>78DEHMNOZc]").unwrap());
static CRLF: Lazy<Regex> = Lazy::new(|| Regex::new(r"\r+\n").unwrap());
static PAGER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?im)^[ \t]*(-+ ?more ?-+.*|<-+ more -+>.*|press any key to continue.*|press <space> to continue.*)$").unwrap()
});

pub fn clean(s: &str) -> String {
    let s = OSC.replace_all(s, "");
    let s = CSI_C.replace_all(&s, |c: &regex::Captures| {
        let n = c[1].parse::<usize>().map(|n| n.min(2000)).unwrap_or(1);
        " ".repeat(n.max(if c[1].is_empty() { 1 } else { 0 }))
    });
    let s = CUP.replace_all(&s, "\n");
    let s = CSI.replace_all(&s, "");
    let s = ESC2.replace_all(&s, "");
    let s = CRLF.replace_all(&s, "\n").replace('\r', "\n");
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\u{8}' => {
                if !out.is_empty() && !out.ends_with('\n') {
                    out.pop();
                }
            }
            '\0' | '\u{7}' | '\u{1b}' => {}
            _ => out.push(c),
        }
    }
    out
}

pub fn strip_pager(s: &str) -> String {
    PAGER.replace_all(s, "").into_owned()
}

pub fn last_line(s: &str) -> String {
    s.split('\n').rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cleans() {
        assert_eq!(clean("a\x1b[3Cb"), "a   b");
        assert_eq!(clean("a\x1b[Cb"), "a b");
        assert_eq!(clean("ab\x08c\r\nd"), "ac\nd");
        assert_eq!(clean("\x1b]0;title\x07sw1#"), "sw1#");
        assert_eq!(last_line("x\n sw1# \n\n"), "sw1#");
        assert_eq!(strip_pager("a\n-- MORE --, next page: Space\nb"), "a\n\nb");
    }
}
