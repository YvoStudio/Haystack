// Tauri copies macOS.files into Contents before signing the outer app. Build
// and sign the nested, background-only Finder service first.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../src-tauri');
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' });
const name = 'HaystackCopyPath';
const out = path.join(root, 'target/copy-service');
// Only the installed helper should be discoverable by Launch Services.
// Tauri gives this directory its .app suffix inside Haystack.app.
const bundle = path.join(out, name);
const contents = path.join(bundle, 'Contents');
const executable = path.join(contents, 'MacOS', name);
const arch = process.env.TAURI_ENV_ARCH || process.arch;
const targets = {
  arm64: ['aarch64'],
  aarch64: ['aarch64'],
  x64: ['x86_64'],
  x86_64: ['x86_64'],
  universal: ['aarch64', 'x86_64'],
}[arch];
if (!targets) throw new Error('Unsupported macOS architecture: ' + arch);

const binaries = targets.map(cpu => {
  const target = cpu + '-apple-darwin';
  run('cargo', 'build', '--locked', '--release', '--target', target, '--target-dir', out,
    '--package', 'haystack-finder', '--bin', 'haystack-finder');
  return path.join(out, target, 'release/haystack-finder');
});
fs.rmSync(bundle, { recursive: true, force: true });
fs.mkdirSync(path.dirname(executable), { recursive: true });
fs.copyFileSync(path.join(root, 'finder-service/Info.plist'), path.join(contents, 'Info.plist'));
if (binaries.length === 1) fs.copyFileSync(binaries[0], executable);
else run('lipo', '-create', ...binaries, '-output', executable);

const identity = process.env.APPLE_SIGNING_IDENTITY || '-';
run('codesign', '--force', '--sign', identity, '--options', 'runtime',
  ...(identity === '-' ? [] : ['--timestamp']), bundle);
run('codesign', '--verify', '--strict', bundle);
