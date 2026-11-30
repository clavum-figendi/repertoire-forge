#!/usr/bin/env python3
"""Package tracked public source and explicitly approved web/APK artifacts."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile

root = Path(__file__).resolve().parents[1]
release = root / 'release'
release.mkdir(exist_ok=True)
target = release / 'Repertoire-Forge-0.1.0.zip'
partial = target.with_suffix('.zip.partial')
excluded = {'node_modules', 'dist', 'release', '.git', 'build', 'browser-artifacts',
            '__pycache__', '.wrangler', '.cache', '.config', '.hermes'}
private_names = {'local.properties', '.dev.vars', 'credentials.json', 'auth.json', 'secrets.json'}
private_suffixes = {'.keystore', '.jks', '.pyc', '.pem', '.key', '.p12', '.pfx'}
manifest = {}

def forbidden(relative):
    return (any(part in excluded or part.startswith('.env') or part.startswith('.dev.vars') for part in relative.parts)
            or relative.name in private_names or relative.suffix.lower() in private_suffixes)

def checked_file(file):
    relative = file.relative_to(root)
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f'Symlink is not an approved release input: {relative}')
    file.resolve(strict=True).relative_to(root)
    if not file.is_file():
        raise ValueError(f'Release input is not a regular file: {relative}')
    return file

def put(archive, file, name):
    data = checked_file(file).read_bytes()
    archive.writestr(name, data)
    manifest[name] = hashlib.sha256(data).hexdigest()

try:
    # .gitignore is not a confidentiality filter for recursive filesystem reads.
    # The Git index is the source allowlist; explicit sensitive paths still deny.
    tracked = subprocess.check_output(['git', 'ls-files', '--cached', '-z'], cwd=root)
    with zipfile.ZipFile(partial, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for raw in sorted(set(tracked.split(b'\0')) - {b''}):
            relative = Path(raw.decode('utf-8', 'surrogateescape'))
            if not forbidden(relative):
                put(archive, root / relative, 'source/' + relative.as_posix())
        for file in sorted((root / 'dist').rglob('*')):
            relative = file.relative_to(root / 'dist')
            if file.is_symlink():
                checked_file(file)  # Reject directory links as well as file links.
            if file.is_file() and not forbidden(relative):
                put(archive, file, 'web/' + relative.as_posix())
        for file in sorted(release.glob('*.apk')):
            put(archive, file, file.name)
        for name in ['README.md', 'SOURCES.md', 'LICENSE', 'VERIFICATION.md']:
            file = root / name
            if name == 'VERIFICATION.md' and not file.exists():
                continue  # Optional independently supplied verification receipt.
            put(archive, file, name)
        archive.writestr('SHA256SUMS', ''.join(h + '  ' + n + '\n' for n, h in sorted(manifest.items())))
    with zipfile.ZipFile(partial) as archive:
        assert archive.testzip() is None
        for name, digest in manifest.items():
            assert hashlib.sha256(archive.read(name)).hexdigest() == digest, name
    partial.replace(target)
finally:
    partial.unlink(missing_ok=True)
receipt = {'archive': target.name, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest(),
           'bytes': target.stat().st_size, 'verifiedEntries': len(manifest)}
(release / 'archive-receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
print(json.dumps(receipt, indent=2))
