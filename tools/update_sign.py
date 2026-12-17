#!/usr/bin/env python3
"""
Update manifest and signing key for NETCOLLECT Desktop's one-click update. Standard library only.

  python tools/update_sign.py keygen
      Makes a new Ed25519 key pair. Writes the public key to src-tauri/update-key.pub (commit it) and prints the
      private key once: put it in the repository secret UPDATE_SIGNING_KEY. From the next release on, the program
      only installs updates signed with this key.

  python tools/update_sign.py manifest <dist folder> <version>
      Writes update-manifest.txt (version, installer name, size, SHA-256) into the folder, and when the
      environment variable UPDATE_SIGNING_KEY is set also update-manifest.sig (Ed25519 over the manifest).
      Refuses to sign with a key that does not belong to src-tauri/update-key.pub.

Ed25519 below is the reference algorithm of RFC 8032, section 5.1 (pure Python; fine for one signature).
"""
import base64
import hashlib
import os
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


# ---------------- commands ----------------
def keygen():
    if os.path.exists(PUB_FILE) and '--force' not in sys.argv:
        sys.exit(f'{PUB_FILE} exists already. Use --force to replace it (programs with the old key will then refuse updates signed with the new one).')
    seed = os.urandom(32)
    pub = base64.b64encode(public_key(seed)).decode()
    with open(PUB_FILE, 'w', newline='\n') as f:
        f.write(pub + '\n')
    print(f'Public key written to {PUB_FILE}: {pub}')
    print('Commit that file.\n')
    print('Private key - add it as the GitHub repository secret UPDATE_SIGNING_KEY, keep a copy offline, then clear this window:\n')
    print(base64.b64encode(seed).decode())


def manifest(folder, version):
    name = f'NETCOLLECT-Desktop-Setup-{version}.exe'
    path = os.path.join(folder, name)
    h, size = hashlib.sha256(), 0
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
            size += len(chunk)
    text = f'{HEAD}\nversion {version}\nfile {name}\nsize {size}\nsha256 {h.hexdigest()}\n'.encode()
    with open(os.path.join(folder, 'update-manifest.txt'), 'wb') as f:
        f.write(text)
    print(text.decode())
    key = os.environ.get('UPDATE_SIGNING_KEY', '').strip()
    pub_expected = open(PUB_FILE).read().strip() if os.path.exists(PUB_FILE) else ''
    if not key:
        if pub_expected and os.environ.get('UPDATE_REQUIRE_SIGNATURE') == '1':
            sys.exit('src-tauri/update-key.pub is set but the secret UPDATE_SIGNING_KEY is missing - the installed programs would refuse this release.')
        print('UPDATE_SIGNING_KEY not set - manifest not signed.')
        return
    seed = base64.b64decode(key)
    if len(seed) != 32:
        sys.exit('UPDATE_SIGNING_KEY must be the base64 of 32 bytes (made by "keygen").')
    pub = base64.b64encode(public_key(seed)).decode()
    if pub != pub_expected:
        sys.exit(f'UPDATE_SIGNING_KEY does not belong to src-tauri/update-key.pub ({pub} != {pub_expected or "missing"}).')
    with open(os.path.join(folder, 'update-manifest.sig'), 'w', newline='\n') as f:
        f.write(base64.b64encode(sign(seed, text)).decode() + '\n')
    print(f'update-manifest.sig written (key {pub}).')


if __name__ == '__main__':
    if len(sys.argv) >= 2 and sys.argv[1] == 'keygen':
        keygen()
    elif len(sys.argv) == 4 and sys.argv[1] == 'manifest':
        manifest(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
