import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / 'tools' / 'package.py'

class PackagingSecurity(unittest.TestCase):
    def fixture(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = pathlib.Path(temp.name)
        (root / 'tools').mkdir()
        shutil.copyfile(SCRIPT, root / 'tools/package.py')
        for name in ['README.md', 'SOURCES.md', 'LICENSE', 'VERIFICATION.md', 'tracked.txt']:
            (root / name).write_text('approved fixture')
        (root / 'dist').mkdir()
        (root / 'dist/index.html').write_text('<p>fixture</p>')
        (root / 'release').mkdir()
        (root / 'release/app.apk').write_bytes(b'dummy apk')
        subprocess.run(['git', 'init', '-q', str(root)], check=True)
        subprocess.run(['git', '-C', str(root), 'add', '.'], check=True)
        return root

    def run_package(self, root):
        return subprocess.run([sys.executable, str(root / 'tools/package.py')], capture_output=True, text=True)

    def test_only_approved_tracked_source_and_safe_artifacts_are_packaged(self):
        root = self.fixture()
        (root / '.env').write_text('DUMMY_NOT_A_SECRET')
        (root / 'private-untracked.txt').write_text('DUMMY_NOT_A_SECRET')
        (root / '.wrangler').mkdir()
        (root / '.wrangler/state.json').write_text('DUMMY_NOT_A_SECRET')
        (root / '.env.tracked').write_text('DUMMY_NOT_A_SECRET')
        subprocess.run(['git', '-C', str(root), 'add', '.env.tracked'], check=True)
        result = self.run_package(root)
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(root / 'release/Repertoire-Forge-0.1.0.zip') as archive:
            names = archive.namelist()
            self.assertIn('source/tracked.txt', names)
            self.assertIn('web/index.html', names)
            self.assertIn('app.apk', names)
            self.assertFalse(any('.env' in name or '.wrangler' in name or 'private-untracked' in name for name in names))

if __name__ == '__main__':
    unittest.main()
