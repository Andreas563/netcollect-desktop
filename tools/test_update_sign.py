#!/usr/bin/env python3
"""Tests for update_sign.py: real ssh-keygen keys in, signatures checked by OpenSSL (an independent implementation)."""
import base64
import os
import subprocess
import tempfile
import unittest

import update_sign as u

V = '9.9.9'


class UpdateSign(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = t.name
        u.PUB_FILE = self.path('update-key.pub')
        os.environ.pop('UPDATE_SIGNING_KEY', None)
        self.addCleanup(os.environ.pop, 'UPDATE_SIGNING_KEY', None)
        with open(self.path(f'NETCOLLECT-Desktop-Setup-{V}.exe'), 'wb') as f:
            f.write(os.urandom(5000))

    def path(self, n):
        return os.path.join(self.d, n)

    def key(self, name='k', passphrase=''):
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', passphrase, '-C', 'netcollect-update', '-f', self.path(name)], check=True)
        return open(self.path(name)).read(), open(self.path(name + '.pub')).read()

    def test_sign_and_verify(self):
        private, public = self.key()
        u.pubkey(public)
        os.environ['UPDATE_SIGNING_KEY'] = private.replace('\n', '\r\n')  # as pasted from Windows
        u.sign_manifest(self.d, V)
        raw = base64.b64decode(open(u.PUB_FILE).read())
        with open(self.path('pub.der'), 'wb') as f:
            f.write(bytes.fromhex('302a300506032b6570032100') + raw)
        with open(self.path('sig'), 'wb') as f:
            f.write(base64.b64decode(open(self.path('update-manifest.sig')).read()))
        cmd = ['openssl', 'pkeyutl', '-verify', '-pubin', '-keyform', 'DER', '-inkey', self.path('pub.der'), '-rawin',
               '-in', self.path('update-manifest.txt'), '-sigfile', self.path('sig')]
        self.assertEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
        with open(self.path('update-manifest.txt'), 'ab') as f:
            f.write(b'x')
        self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)

    def refused(self, *a):
        with self.assertRaises(SystemExit) as e:
            u.sign_manifest(self.d, V)
        self.assertFalse(os.path.exists(self.path('update-manifest.sig')))
        return str(e.exception)

    def test_refusals(self):
        private, public = self.key()
        os.environ['UPDATE_SIGNING_KEY'] = private
        self.assertIn('update-key.pub is missing', self.refused())
        u.pubkey(public)
        os.environ['UPDATE_SIGNING_KEY'] = ''
        self.assertIn('is missing', self.refused())
        os.environ['UPDATE_SIGNING_KEY'] = self.key('other')[0]
        self.assertIn('does not belong', self.refused())
        os.environ['UPDATE_SIGNING_KEY'] = self.key('locked', 'secret1')[0]
        self.assertIn('passphrase', self.refused())
        body = private.splitlines()
        os.environ['UPDATE_SIGNING_KEY'] = '\n'.join(body[:2] + body[-1:])  # cut off while pasting
        self.assertNotIn(body[1], self.refused())

    def test_key_is_not_replaced_by_accident(self):
        u.pubkey(self.key()[1])
        with self.assertRaises(SystemExit):
            u.pubkey(self.key('other')[1])
        with self.assertRaises(SystemExit):
            u.pubkey(self.key('third')[0])  # the private file by mistake


if __name__ == '__main__':
    unittest.main()
