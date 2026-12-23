#!/usr/bin/env python3
"""Generate web/faceplates-data.js - which ports each switch model has on its front (used by web/faceplate.js).

Source: github.com/netbox-community/devicetype-library (CC0-1.0, public domain): one YAML file per model with the name
and connector of every port. Only that port list is used. The library's front photos are NOT copied: they are the vendors'
product pictures. NETCOLLECT draws its own panels; where the ports sit on the panel is described in web/faceplate.js.

CI runs this on every build, so each NETCOLLECT version ships with the models known on the day it was built. The program itself
never contacts the library. The downloaded files are data from outside: nothing in them is executed, every name must match a
strict pattern, and the result is refused if the licence changed or models went missing (CI then uses the committed file).

usage: gen_faceplates.py OUTPUT.js [LIBRARY_DIR]      without LIBRARY_DIR the library is fetched with git into a temp folder
"""
import datetime, glob, json, os, re, subprocess, sys, tempfile

VENDORS = {   # folder -> which models are switches
    'HPE': r'^(Aruba (1[48-9]|2\d|3[58]|4100|5[14]|6[0-4]|8[1-4]|10000)|ProCurve|OfficeConnect|HPE? \d|A\d{4}|Flex(Fabric|Network) \d|Comware|\d{4}-)',
    'Cisco': r'^(WS-C\d|C1[023]00|C9[2-6]\d\d|W?CBS|S[GFX]\d|IE-\d|N[2-9]K-|Catalyst (?!WLC|IR|IW)|Nexus )',
    'Juniper': r'^(EX|QFX)\d',
    'Extreme Networks': r'^(?!AP|Extreme ?(Wireless|Cloud)|BR-MLX|NX|WiNG)',
    'Fortinet': r'^(FortiSwitch|FS-)',
}
FIREWALL = re.compile(r'^(FortiGate(?! Module)|FortiWiFi|FG-\d)')   # drawn with their WAN, DMZ, HA and MGMT ports
NAME = re.compile(r'^[\w .,+/()&-]{2,70}$', re.A)
PREFIX = re.compile(r'^[A-Za-z0-9 ./:()-]{0,32}$')
MAX_PORTS, MIN_MODELS, MAX_BYTES = 260, 700, 400_000


def fetch(tmp):
    d = os.path.join(tmp, 'lib')
    subprocess.run(['git', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/netbox-community/devicetype-library.git', d], check=True, timeout=300)
    subprocess.run(['git', '-C', d, 'sparse-checkout', 'set', '--no-cone', '/LICENSE.txt', *[f'/device-types/{v}/' for v in VENDORS]], check=True, timeout=300)
    return d


def scalar(s):
    s = s.strip()
    if s[:1] in '\'"' and s[:1]:
        return s[1:].split(s[0], 1)[0]
    return re.sub(r'\s+#.*$', '', s)


def read_type(path):
    """the few fields needed from a device type; the library's YAML is flat and lint-checked, so no YAML package is needed"""
    top, ifs, section, cur = {}, [], '', None
    for line in open(path, encoding='utf-8-sig'):
        line = line.rstrip()
        if not line or line.lstrip().startswith('#') or line == '---':
            continue
        m = re.match(r'^([\w-]+):(.*)$', line)
        if m:
            section = m[1]; top.setdefault(section, scalar(m[2])); continue
        if section != 'interfaces':
            continue
        m = re.match(r'^\s*(- +)?([\w-]+):(.*)$', line)
        if not m:
            continue
        if m[1]:
            cur = {}; ifs.append(cur)
        if cur is not None:
            cur[m[2]] = scalar(m[3])
    return top, ifs


def connector(t):
    """c = RJ45, s = SFP / SFP+ / SFP28 ..., q = QSFP / OSFP and other wide cages; None = not a port on the front"""
    if re.search(r'stack|virtual|lag|bridge|ieee802\.11|gsm|cdma|lte|other|fc-|kr$|kx|usb|docsis|pon', t):
        return None
    if re.search(r'qsfp|osfp|cfp|x2$|xenpak|cxp', t):
        return 'q'
    if re.search(r'sfp|gbic|xfp|100base-fx|100base-lfx', t):
        return 's'
    return 'c' if re.search(r'base-tx?$|base-t1$', t) else None


def ports(ifs):
    out, t = [], ''
    for i in ifs:
        k = connector(i.get('type', ''))
        name = re.sub(r'\{vc_position:(\d)\}', r'\1', i.get('name', '')).strip()
        if not k or i.get('mgmt_only', '').lower() == 'true' or re.search(r'mgmt|management|console|oob|^me0|^vme|^ma\d', name, re.I):
            continue
        m = re.match(r'^(.*?)(\d+)(?: ?\((?:SFP\+?|mGig|RJ-?45)\))?$', name)
        if not m or not PREFIX.match(m[1]) or len(m[2]) > 3:
            continue
        p, n = m[1], int(m[2])
        g = out[-1] if out else None   # 24 x SFP+ followed by 4 x SFP56 stay two groups: the uplinks sit apart
        if g and g[0] == p and g[3] == k and g[1] + g[2] == n and (k == 'c' or t == i['type']):
            g[2] += 1
        else:
            out.append([p, n, 1, k])
        t = i['type']
    return out


def fw_ports(ifs):
    """firewalls: every socket counts, also the ones without a number (dmz, mgmt, wan, a); count 0 = no number"""
    out = []
    for i in ifs:
        k, name = connector(i.get('type', '')), i.get('name', '').strip()
        m = re.match(r'^(.*?)(\d{0,3})$', name)
        if not k or not name or not PREFIX.match(m[1]) or re.search(r'console|serial|usb|modem', name, re.I):
            continue
        g = out[-1] if out else None
        if not m[2]:
            out.append([m[1], 0, 0, k])
        elif g and g[2] and g[0] == m[1] and g[3] == k and g[1] + g[2] == int(m[2]):
            g[2] += 1
        else:
            out.append([m[1], int(m[2]), 1, k])
    return out


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    dst = sys.argv[1]
    old = {}
    if os.path.exists(dst):
        m = re.search(r'^const FACEPLATE_DATA = (.*);$', open(dst, encoding='utf-8').read().replace('\n"', '"').replace('\n[', '['), re.M)
        old = {x[0] for x in json.loads(m[1])['models']} if m else {}
    with tempfile.TemporaryDirectory() as tmp:
        lib = sys.argv[2] if len(sys.argv) == 3 else fetch(tmp)
        assert 'CC0 1.0 Universal' in open(os.path.join(lib, 'LICENSE.txt'), encoding='utf-8').read(200), 'the library is no longer CC0 - do not use it'
        specs, models, seen = {}, [], set()
        for v, rx in VENDORS.items():
            for f in sorted(glob.glob(os.path.join(glob.escape(os.path.join(lib, 'device-types', v)), '*.y*ml'))):
                top, ifs = read_type(f)
                name, part = top.get('model', ''), top.get('part_number', '')
                fw = v == 'Fortinet' and FIREWALL.match(name)
                if not NAME.match(name) or not (fw or re.search(rx, name) or re.search(rx, part)):
                    continue
                part = part if NAME.match(part) else ''
                g = fw_ports(ifs) if fw else ports(ifs)
                if not (4 if fw else 5) <= sum(x[2] or 1 for x in g) <= MAX_PORTS or len(g) > 24:
                    continue
                u = top.get('u_height', '1'); u = 2 if re.match(r'^2(\.0)?$', u) else 1
                spec = f'{u}|' + ';'.join(f'{p},{n},{c},{k}' for p, n, c, k in g)
                key = (name, part)
                if key in seen:
                    continue
                seen.add(key)
                models.append([f'{v.split()[0]} {name}', part, specs.setdefault(spec, len(specs))])
    assert len(models) >= max(MIN_MODELS, int(len(old) * 0.9)), f'only {len(models)} models (before: {len(old)}) - did the library change its format?'
    body = json.dumps({'date': datetime.date.today().isoformat(), 'specs': list(specs), 'models': models}, separators=(',', ':'))
    assert '<' not in body and len(body) < MAX_BYTES, 'unexpected content or size'
    js = ('/* Generated by tools/gen_faceplates.py - do not edit. Ports per switch model from the NetBox community device type library\n'
          '   (github.com/netbox-community/devicetype-library, CC0-1.0). spec = "rack units|name prefix,first number,count,connector;..." */\n'
          'const FACEPLATE_DATA = ' + body.replace('],["', '],\n["').replace('","1|', '",\n"1|') + ';\n'
          "if (typeof module !== 'undefined') module.exports = FACEPLATE_DATA;\n")
    open(dst, 'w', encoding='utf-8', newline='\n').write(js)
    new = sorted({m[0] for m in models} - set(old)) if old else []
    print(f'{dst}: {len(models)} switch models, {len(specs)} port layouts, {len(js)} bytes; new since the committed file: {len(new)}')
    for n in new[:100]:
        print('  + ' + n)


if __name__ == '__main__':
    main()
