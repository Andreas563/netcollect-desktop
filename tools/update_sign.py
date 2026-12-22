#!/usr/bin/env python3
"""
Update manifest and signature for NETCOLLECT Desktop's one-click update. Standard library only.

  ssh-keygen -t ed25519 -C netcollect-update -f nc-update-key      (no passphrase; on your own PC, once)
      Makes the key pair. The private file goes into the secret UPDATE_SIGNING_KEY of the GitHub environment
      "release" (never a repository secret, never a file in the repository) and is kept offline.

  python tools/update_sign.py pubkey "ssh-ed25519 AAAA... netcollect-update"
      Writes the public half to src-tauri/update-key.pub (commit it). Programs built with it only install
      updates signed with that key.

  python tools/update_sign.py manifest <dist folder> <version>
      Writes update-manifest.txt (version, installer name, size, SHA-256) into the folder.

  python tools/update_sign.py sign <dist folder> <version>
      The same, and signs it with the environment variable UPDATE_SIGNING_KEY into update-manifest.sig.
      Refuses a missing key or one that does not belong to src-tauri/update-key.pub.

Ed25519 below is the reference algorithm of RFC 8032, section 5.1 (pure Python; fine for one signature).
"""
import base64
import hashlib
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB_FILE = os.path.join(ROOT, 'src-tauri', 'update-key.pub')
HEAD = 'NETCOLLECT-Desktop-update 1'

# ---------------- RFC 8032 Ed25519 ----------------
p = 2 ** 255 - 19
L = 2 ** 252 + 27742317777372353535851937790883648493
d = -121665 * pow(121666, p - 2, p) % p
G_y = 4 * pow(5, p - 2, p) % p


def _recover_x(y, sign):
    x2 = (y * y - 1) * pow(d * y * y + 1, p - 2, p) % p
    x = pow(x2, (p + 3) // 8, p)
    if (x * x - x2) % p != 0:
        x = x * pow(2, (p - 1) // 4, p) % p
    if x & 1 != sign:
        x = p - x
    return x


G = (_recover_x(G_y, 0), G_y, 1, _recover_x(G_y, 0) * G_y % p)


def _add(P, Q):
    A = (P[1] - P[0]) * (Q[1] - Q[0]) % p
    B = (P[1] + P[0]) * (Q[1] + Q[0]) % p
    C = 2 * P[3] * Q[3] * d % p
    D = 2 * P[2] * Q[2] % p
    E, F, G_, H = B - A, D - C, D + C, B + A
    return (E * F % p, G_ * H % p, F * G_ % p, E * H % p)


def _mul(s, P):
    Q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            Q = _add(Q, P)
        P = _add(P, P)
        s >>= 1
    return Q


def _compress(P):
    zinv = pow(P[2], p - 2, p)
    x, y = P[0] * zinv % p, P[1] * zinv % p
    return int.to_bytes(y | ((x & 1) << 255), 32, 'little')


def _h(m):
    return int.from_bytes(hashlib.sha512(m).digest(), 'little')


def _expand(seed):
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], 'little')
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def public_key(seed):
    a, _ = _expand(seed)
    return _compress(_mul(a, G))


def sign(seed, msg):
    a, prefix = _expand(seed)
    A = _compress(_mul(a, G))
    r = _h(prefix + msg) % L
    R = _compress(_mul(r, G))
    k = _h(R + A + msg) % L
    s = (r + k * a) % L
    return R + int.to_bytes(s, 32, 'little')


# ---------------- keys ----------------
def _fields(b):
    """SSH wire format: a run of length-prefixed strings"""
    while len(b) >= 4:
        n = struct.unpack('>I', b[:4])[0]
        if len(b) < 4 + n:
            return
        yield b[4:4 + n]
        b = b[4 + n:]


def ssh_public(line):
    """raw 32-byte key from an 'ssh-ed25519 AAAA... comment' line"""
    parts = line.split()
    if len(parts) < 2 or parts[0] != 'ssh-ed25519':
        sys.exit('Expected the content of nc-update-key.pub: one line that starts with "ssh-ed25519".')
    f = list(_fields(base64.b64decode(parts[1], validate=True)))
    if len(f) != 2 or f[0] != b'ssh-ed25519' or len(f[1]) != 32:
        sys.exit('That is not a complete ssh-ed25519 public key.')
    return f[1]


def ssh_seed(text):
    """32-byte seed from an unencrypted OpenSSH Ed25519 private key file. Messages never contain key material."""
    bad = 'UPDATE_SIGNING_KEY must be the whole private key file made by: ssh-keygen -t ed25519 (no passphrase).'
    lines = [x.strip() for x in text.strip().splitlines()]
    if len(lines) < 3 or lines[0] != '-----BEGIN OPENSSH PRIVATE KEY-----' or lines[-1] != '-----END OPENSSH PRIVATE KEY-----':
        sys.exit(bad)
    try:
        b = base64.b64decode(''.join(lines[1:-1]), validate=True)
    except ValueError:
        sys.exit(bad)
    magic = b'openssh-key-v1\0'
    if not b.startswith(magic):
        sys.exit(bad)
    b = b[len(magic):]
    head = list(_fields(b))[:3]  # cipher, kdf, kdf options
    if len(head) != 3:
        sys.exit(bad)
    if head[0] != b'none':
        sys.exit('UPDATE_SIGNING_KEY has a passphrase - make the key without one (press Enter twice).')
    body = list(_fields(b[sum(4 + len(x) for x in head) + 4:]))  # +4: number of keys; then public, private
    inner = list(_fields(body[1][8:]))[:3] if len(body) == 2 else []  # after two check numbers: type, public, seed + public
    if len(inner) != 3 or inner[0] != b'ssh-ed25519' or len(inner[2]) != 64:
        sys.exit(bad)
    return inner[2][:32]


def expected_public():
    """src-tauri/update-key.pub, or stop: a release without it would switch signature checks off"""
    if not os.path.exists(PUB_FILE):
        sys.exit('src-tauri/update-key.pub is missing - the program would accept unsigned updates. See README, "Update signing".')
    pub = open(PUB_FILE).read().strip()
    try:
        ok = len(base64.b64decode(pub, validate=True)) == 32
    except ValueError:
        ok = False
    if not ok:
        sys.exit('src-tauri/update-key.pub must be the base64 of 32 bytes (written by "pubkey").')
    return pub


# ---------------- commands ----------------
def pubkey(line):
    pub = base64.b64encode(ssh_public(line)).decode()
    if os.path.exists(PUB_FILE) and open(PUB_FILE).read().strip() != pub and '--force' not in sys.argv:
        sys.exit(f'{PUB_FILE} holds another key. Use --force to replace it (programs with the old key will then refuse updates signed with the new one).')
    with open(PUB_FILE, 'w', newline='\n') as f:
        f.write(pub + '\n')
    print(f'{PUB_FILE}: {pub}')


def manifest(folder, version):
    expected_public()
    name = f'NETCOLLECT-Desktop-Setup-{version}.exe'
    h, size = hashlib.sha256(), 0
    with open(os.path.join(folder, name), 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
            size += len(chunk)
    text = f'{HEAD}\nversion {version}\nfile {name}\nsize {size}\nsha256 {h.hexdigest()}\n'.encode()
    with open(os.path.join(folder, 'update-manifest.txt'), 'wb') as f:
        f.write(text)
    print(text.decode())
    return text


def sign_manifest(folder, version):
    expected = expected_public()
    key = os.environ.get('UPDATE_SIGNING_KEY', '')
    if not key.strip():
        sys.exit('The secret UPDATE_SIGNING_KEY is missing in the GitHub environment "release" - nothing is published.')
    seed = ssh_seed(key)
    pub = base64.b64encode(public_key(seed)).decode()
    if pub != expected:
        sys.exit(f'UPDATE_SIGNING_KEY does not belong to src-tauri/update-key.pub ({pub} != {expected}).')
    text = manifest(folder, version)
    with open(os.path.join(folder, 'update-manifest.sig'), 'w', newline='\n') as f:
        f.write(base64.b64encode(sign(seed, text)).decode() + '\n')
    print(f'update-manifest.sig written (key {pub}).')


if __name__ == '__main__':
    a = [x for x in sys.argv[1:] if x != '--force']
    if len(a) == 2 and a[0] == 'pubkey':
        pubkey(a[1])
    elif len(a) == 3 and a[0] == 'manifest':
        manifest(a[1], a[2])
    elif len(a) == 3 and a[0] == 'sign':
        sign_manifest(a[1], a[2])
    else:
        sys.exit(__doc__)
