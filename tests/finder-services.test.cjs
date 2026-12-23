const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

test('Finder only launches the windowed app for Open, never for Copy', {
  skip: process.platform !== 'darwin',
}, () => {
  const plist = file => JSON.parse(execFileSync('plutil', [
    '-convert', 'json', '-o', '-', path.join(__dirname, '../src-tauri', file),
  ]));
  const app = plist('Info.plist');
  const helper = plist('finder-service/Info.plist');
  assert.deepEqual(app.NSServices.map(s => s.NSMessage), ['openInHaystack']);
  assert.deepEqual(helper.NSServices.map(s => s.NSMessage), ['copyAbsolutePath']);
  assert.equal(helper.LSBackgroundOnly, true);
  const copy = helper.NSServices[0];
  assert.notEqual(copy.NSPortName, app.NSServices[0].NSPortName);
  assert.equal(copy.NSPortName, helper.CFBundleExecutable);
  assert.equal(copy.NSRequiredContext.NSApplicationIdentifier, 'com.apple.finder');
  assert.deepEqual(copy.NSSendFileTypes, ['public.item']);
  const { bundle } = require('../src-tauri/tauri.macos.conf.json');
  const source = bundle.macOS.files[`Helpers/${helper.CFBundleExecutable}.app`];
  assert.ok(source);
  assert.notEqual(path.extname(source), '.app');
});
