"""Run the installer against the native archive without a network request."""

import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Install(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.tmp = Path(directory.name)
        asset = f"bloodsift-{os.environ['PLATFORM']}.tar.gz"
        self.archive = self.tmp / asset
        self.archive.write_bytes((ROOT / "dist" / asset).read_bytes())
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        (self.tmp / "SHA256SUMS").write_text(f"{digest}  {asset}\n")
        curl = self.tmp / "curl"
        curl.write_text(
            '#!/bin/sh\nset -eu\nwhile [ "$2" != -o ]; do shift; done\n'
            'cp "$HOME/${1##*/}" "$3"\n'
        )
        curl.chmod(0o755)
        self.env = dict(
            os.environ, HOME=str(self.tmp), PATH=f"{self.tmp}:{os.environ['PATH']}"
        )
        self.binary = self.tmp / ".local/bin/bloodsift"

    def install(self):
        return subprocess.run(
            ["sh", ROOT / "install.sh"],
            env=self.env,
            check=False,
            text=True,
            capture_output=True,
        )

    def test_install_and_failed_upgrade(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.binary.read_bytes(), (ROOT / "bloodsift").read_bytes())
        subprocess.run([self.binary, "--version"], check=True)
        self.archive.write_bytes(b"bad download")
        result = self.install()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("checksum mismatch", result.stderr)
        self.assertEqual(self.binary.read_bytes(), (ROOT / "bloodsift").read_bytes())

    def test_missing_checksum(self):
        (self.tmp / "SHA256SUMS").write_text("")
        self.assertNotEqual(self.install().returncode, 0)
        self.assertFalse(self.binary.exists())


if __name__ == "__main__":
    unittest.main()
