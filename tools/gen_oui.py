#!/usr/bin/env python3
"""Generate web/oui-data.js - MAC address vendor table for NETCOLLECT.

Input: the IEEE registries (public data, https://standards-oui.ieee.org):
         oui.csv  (MA-L, 24-bit prefixes)   mam.csv (MA-M, 28-bit)   oui36.csv (MA-S, 36-bit)
       or a Wireshark "manuf" file (same data, also has /28 and /36 ranges).
Only vendors that matter on a company LAN are kept (network, firewall, Wi-Fi, phones, cameras,
printers, servers, PCs, IoT/building, AV, UPS, storage), so the page stays small.

usage: gen_oui.py OUTPUT.js FILE [FILE ...]
"""
import csv, io, re, sys, datetime

# (regex on the registered organisation name, display name, type)
# type: network | firewall | wifi | phone | camera | printer | server | virtual | pc | mobile | iot | av | ups | storage
RULES = [
    # --- switches / routers / Wi-Fi infrastructure
    (r'aruba|hewlett packard enterprise', 'HPE Aruba', 'network'),
    (r'^hewlett[- ]packard|^hp inc|^hp$|^hpe$', 'HP / HPE', 'network'),
    (r'cisco meraki|^meraki', 'Cisco Meraki', 'network'),
    (r'\bcisco\b|linksys', 'Cisco', 'network'),
    (r'juniper|mist systems', 'Juniper', 'network'),
    (r'extreme networks|enterasys|aerohive', 'Extreme Networks', 'network'),
    (r'ruckus|commscope|brocade|foundry networks|arris', 'Ruckus / CommScope', 'network'),
    (r'\barista\b', 'Arista', 'network'),
    (r'huawei|honor device', 'Huawei', 'network'),
    (r'h3c|new h3c|hangzhou h3c', 'H3C', 'network'),
    (r'ubiquiti', 'Ubiquiti', 'network'),
    (r'mikrotik|routerboard', 'MikroTik', 'network'),
    (r'netgear', 'Netgear', 'network'),
    (r'tp-link|tp link|mercusys', 'TP-Link', 'network'),
    (r'zyxel', 'Zyxel', 'network'),
    (r'd-link', 'D-Link', 'network'),
    (r'allied telesis', 'Allied Telesis', 'network'),
    (r'alcatel-lucent enterprise|ale international|alcatel-lucent', 'Alcatel-Lucent Enterprise', 'network'),
    (r'\bnokia\b', 'Nokia', 'network'),
    (r'edgecore|edge-core|accton', 'Edgecore / Accton', 'network'),
    (r'lancom', 'LANCOM', 'network'),
    (r'draytek', 'DrayTek', 'network'),
    (r'moxa', 'Moxa', 'network'),
    (r'hirschmann|belden', 'Hirschmann / Belden', 'network'),
    (r'westermo', 'Westermo', 'network'),
    (r'phoenix contact', 'Phoenix Contact', 'network'),
    (r'cambium', 'Cambium Networks', 'network'),
    (r'cradlepoint', 'Cradlepoint', 'network'),
    (r'teltonika', 'Teltonika', 'network'),
    (r'peplink|pepwave', 'Peplink', 'network'),
    (r'zte corporation', 'ZTE', 'network'),
    (r'ericsson', 'Ericsson', 'network'),
    (r'ciena', 'Ciena', 'network'),
    (r'adtran', 'Adtran', 'network'),
    (r'ruijie', 'Ruijie', 'network'),
    (r'planet technology', 'PLANET', 'network'),
    (r'cumulus|nvidia|mellanox', 'NVIDIA / Mellanox', 'network'),
    (r'\bdell\b', 'Dell', 'pc'),
    (r'ingenico', 'Ingenico', 'iot'),
    (r'verifone', 'Verifone', 'iot'),
    # --- firewalls / security / load balancers
    (r'fortinet', 'Fortinet', 'network'),
    (r'palo alto', 'Palo Alto Networks', 'firewall'),
    (r'check point', 'Check Point', 'firewall'),
    (r'sonicwall|sonic wall', 'SonicWall', 'firewall'),
    (r'watchguard', 'WatchGuard', 'firewall'),
    (r'sophos|cyberoam', 'Sophos', 'firewall'),
    (r'barracuda', 'Barracuda', 'firewall'),
    (r'stormshield|netasq', 'Stormshield', 'firewall'),
    (r'forcepoint|stonesoft', 'Forcepoint', 'firewall'),
    (r'clavister', 'Clavister', 'firewall'),
    (r'netgate|rubicon communications', 'Netgate (pfSense)', 'firewall'),
    (r'^f5\b|f5 networks', 'F5', 'firewall'),
    (r'citrix', 'Citrix', 'firewall'),
    (r'zscaler', 'Zscaler', 'firewall'),
    (r'versa networks', 'Versa Networks', 'firewall'),
    (r'silver peak|velocloud|viptela', 'SD-WAN', 'firewall'),
    # --- IP phones / UC
    (r'polycom|^poly$|plantronics', 'Poly', 'phone'),
    (r'yealink', 'Yealink', 'phone'),
    (r'\bsnom\b', 'Snom', 'phone'),
    (r'grandstream', 'Grandstream', 'phone'),
    (r'avaya', 'Avaya', 'phone'),
    (r'mitel|aastra|shoretel', 'Mitel', 'phone'),
    (r'spectralink', 'Spectralink', 'phone'),
    (r'gigaset', 'Gigaset', 'phone'),
    (r'fanvil', 'Fanvil', 'phone'),
    (r'htek', 'Htek', 'phone'),
    (r'audiocodes', 'AudioCodes', 'phone'),
    (r'unify|siemens enterprise communications', 'Unify', 'phone'),
    (r'\bascom\b', 'Ascom', 'phone'),
    (r'algo communication', 'Algo', 'phone'),
    (r'jabra|gn audio|gn netcom', 'Jabra', 'av'),
    (r'2n telekomunikace', '2N', 'phone'),
    # --- cameras / access control
    (r'axis communications', 'Axis', 'camera'),
    (r'hikvision', 'Hikvision', 'camera'),
    (r'dahua', 'Dahua', 'camera'),
    (r'hanwha|samsung techwin', 'Hanwha Vision', 'camera'),
    (r'bosch security', 'Bosch Security', 'camera'),
    (r'mobotix', 'Mobotix', 'camera'),
    (r'vivotek', 'Vivotek', 'camera'),
    (r'uniview|zhejiang uniview', 'Uniview', 'camera'),
    (r'avigilon', 'Avigilon', 'camera'),
    (r'milestone systems', 'Milestone', 'camera'),
    (r'verkada', 'Verkada', 'camera'),
    (r'hid global', 'HID Global', 'iot'),
    # --- printers / scanners
    (r'\bcanon\b(?!ical)', 'Canon', 'printer'),
    (r'brother industries', 'Brother', 'printer'),
    (r'lexmark', 'Lexmark', 'printer'),
    (r'xerox', 'Xerox', 'printer'),
    (r'ricoh', 'Ricoh', 'printer'),
    (r'kyocera', 'Kyocera', 'printer'),
    (r'konica minolta', 'Konica Minolta', 'printer'),
    (r'seiko epson|epson', 'Epson', 'printer'),
    (r'zebra technologies', 'Zebra', 'printer'),
    (r'sharp corporation', 'Sharp', 'printer'),
    (r'toshiba tec', 'Toshiba TEC', 'printer'),
    (r'oki electric|oki data', 'OKI', 'printer'),
    # --- servers / virtualisation / storage / UPS
    (r'vmware', 'VMware', 'virtual'),
    (r'microsoft', 'Microsoft', 'pc'),
    (r'super micro|supermicro', 'Supermicro', 'server'),
    (r'nutanix', 'Nutanix', 'server'),
    (r'lenovo', 'Lenovo', 'pc'),
    (r'\bibm\b', 'IBM', 'server'),
    (r'fujitsu', 'Fujitsu', 'pc'),
    (r'netapp', 'NetApp', 'storage'),
    (r'synology', 'Synology', 'storage'),
    (r'qnap', 'QNAP', 'storage'),
    (r'pure storage', 'Pure Storage', 'storage'),
    (r'american power conversion|schneider electric|apc by schneider', 'APC / Schneider Electric', 'ups'),
    (r'\beaton\b', 'Eaton', 'ups'),
    (r'vertiv|liebert|avocent', 'Vertiv', 'ups'),
    (r'raritan', 'Raritan', 'ups'),
    # --- PCs, NICs, phones, tablets
    (r'intel corporate|intel corporation', 'Intel', 'pc'),
    (r'realtek', 'Realtek', 'pc'),
    (r'broadcom', 'Broadcom', 'pc'),
    (r'qualcomm|atheros', 'Qualcomm', 'pc'),
    (r'mediatek', 'MediaTek', 'pc'),
    (r'\bapple\b', 'Apple', 'mobile'),
    (r'samsung', 'Samsung', 'mobile'),
    (r'\bgoogle\b', 'Google', 'mobile'),
    (r'xiaomi', 'Xiaomi', 'mobile'),
    (r'oneplus|oppo|vivo mobile|guangdong oppo', 'Oppo / OnePlus', 'mobile'),
    (r'motorola mobility', 'Motorola', 'mobile'),
    (r'\bsony\b', 'Sony', 'mobile'),
    (r'asustek|asus', 'ASUS', 'pc'),
    (r'\bacer\b', 'Acer', 'pc'),
    (r'micro-star|\bmsi\b', 'MSI', 'pc'),
    (r'gigabyte|giga-byte', 'Gigabyte', 'pc'),
    (r'liteon|lite-on', 'Lite-On', 'pc'),
    (r'azurewave', 'AzureWave', 'pc'),
    (r'wistron', 'Wistron', 'pc'),
    (r'quanta', 'Quanta', 'pc'),
    (r'compal', 'Compal', 'pc'),
    (r'hon hai|foxconn', 'Foxconn', 'pc'),
    (r'pegatron', 'Pegatron', 'pc'),
    (r'lcfc|hefei bitland', 'Lenovo (LCFC)', 'pc'),
    (r'murata', 'Murata', 'iot'),
    (r'espressif', 'Espressif (IoT)', 'iot'),
    (r'raspberry pi', 'Raspberry Pi', 'iot'),
    (r'texas instruments', 'Texas Instruments', 'iot'),
    (r'silicon labs|silicon laboratories', 'Silicon Labs', 'iot'),
    (r'nordic semiconductor', 'Nordic Semiconductor', 'iot'),
    (r'tuya', 'Tuya', 'iot'),
    # --- building automation / industrial / AV
    (r'siemens', 'Siemens', 'iot'),
    (r'honeywell', 'Honeywell', 'iot'),
    (r'johnson controls', 'Johnson Controls', 'iot'),
    (r'rockwell automation|allen-bradley', 'Rockwell Automation', 'iot'),
    (r'beckhoff', 'Beckhoff', 'iot'),
    (r'\bwago\b', 'WAGO', 'iot'),
    (r'\babb\b', 'ABB', 'iot'),
    (r'danfoss', 'Danfoss', 'iot'),
    (r'trend control', 'Trend Controls', 'iot'),
    (r'crestron', 'Crestron', 'av'),
    (r'extron', 'Extron', 'av'),
    (r'barco', 'Barco', 'av'),
    (r'sonos', 'Sonos', 'av'),
    (r'philips|signify', 'Philips / Signify', 'av'),
    (r'lg electronics', 'LG', 'av'),
    (r'\bqsc\b', 'QSC', 'av'),
    (r'biamp', 'Biamp', 'av'),
    (r'shure', 'Shure', 'av'),
    (r'logitech', 'Logitech', 'av'),
    (r'^neat\b', 'Neat', 'av'),
    (r'audinate|dante', 'Audinate (Dante)', 'av'),
    (r'\broku\b|amazon technologies', 'Amazon / Roku', 'mobile'),
]
CRX = [(re.compile(r, re.I), n, k) for r, n, k in RULES]


def classify(org):
    o = org.strip()
    for rx, name, kind in CRX:
        if rx.search(o):
            return name, kind
    return None


def read(paths):
    """yield (hexprefix, organisation) from IEEE CSV or Wireshark manuf files"""
    for p in paths:
        raw = open(p, 'rb').read().decode('utf-8', 'replace')
        if raw.lstrip().lower().startswith('registry,'):
            for r in csv.DictReader(io.StringIO(raw)):
                a = (r.get('Assignment') or '').strip().upper()
                if re.fullmatch(r'[0-9A-F]{6}|[0-9A-F]{7}|[0-9A-F]{9}', a):
                    yield a, r.get('Organization Name') or ''
        else:   # Wireshark manuf: "00:00:0C<TAB>Cisco<TAB>Cisco Systems, Inc"   or  "00:1B:C5:00:00:00/36 ..."
            for line in raw.splitlines():
                if not line or line.startswith('#'):
                    continue
                f = line.split('\t')
                if len(f) < 2:
                    continue
                m = re.fullmatch(r'([0-9A-Fa-f:\-.]+?)(?:/(\d+))?', f[0].strip())
                if not m:
                    continue
                h = re.sub(r'[^0-9A-Fa-f]', '', m.group(1)).upper()
                bits = int(m.group(2) or 24)
                if bits not in (24, 28, 36):
                    continue
                yield h[:bits // 4], (f[2] if len(f) > 2 else f[1])


def main():
    out, paths = sys.argv[1], sys.argv[2:]
    groups = {}   # (name, kind) -> {6: [...], 7: [...], 9: [...]}
    total = kept = 0
    for pre, org in read(paths):
        total += 1
        c = classify(org)
        if not c:
            continue
        g = groups.setdefault(c, {6: set(), 7: set(), 9: set()})
        g[len(pre)].add(pre)
        kept += 1
    if kept < int(__import__('os').environ.get('OUI_MIN', '3000')):
        sys.exit(f'only {kept} relevant prefixes found in {total} entries - input incomplete?')
    lines = []
    for (name, kind), g in sorted(groups.items()):
        lines.append('\t'.join([name, kind] + [''.join(sorted(g[w])) for w in (6, 7, 9)]))
    data = '\n'.join(lines).replace('\\', '\\\\').replace('`', "'")
    with open(out, 'w', encoding='utf-8', newline='\n') as f:
        f.write('// MAC vendor table generated by tools/gen_oui.py from the IEEE registry on %s.\n' % datetime.date.today().isoformat())
        f.write('// %d prefixes of %d vendors (of %d registered). Format: name<TAB>type<TAB>24-bit<TAB>28-bit<TAB>36-bit prefixes, concatenated.\n' % (kept, len(groups), total))
        f.write('const OUI_DATA = `' + data + '`;\n')
    print(f'{out}: {kept} prefixes, {len(groups)} vendors (from {total})')


if __name__ == '__main__':
    main()
