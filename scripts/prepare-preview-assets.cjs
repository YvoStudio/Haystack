// The webview serves src/ directly. Keep the browser distributions and their
// licenses local, including when building through tauri-action in CI.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'src/vendor');
const assets = {
  'pdfjs-dist/LICENSE': 'pdfjs/LICENSE.txt',
  'pdfjs-dist/legacy/build/pdf.min.mjs': 'pdfjs/pdf.js',
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs': 'pdfjs/pdf.worker.js',
  'pdfjs-dist/legacy/web/pdf_viewer.mjs': 'pdfjs/pdf_viewer.js',
  'pdfjs-dist/legacy/web/pdf_viewer.css': 'pdfjs/pdf_viewer.css',
  'xlsx/dist/xlsx.full.min.js': 'xlsx.full.min.js',
  'xlsx/LICENSE': 'xlsx.LICENSE.txt',
  '@aiden0z/pptx-renderer/LICENSE': 'pptx.LICENSE.txt',
  '@aiden0z/pptx-renderer/THIRD_PARTY_NOTICES.md': 'pptx.NOTICES.md',
  '@aiden0z/pptx-renderer/licenses/mtx-decompressor-MPL-2.0.txt': 'licenses/mtx-decompressor-MPL-2.0.txt',
  '@aiden0z/pptx-renderer/licenses/ECMA-text-copyright-notice.txt': 'licenses/ECMA-text-copyright-notice.txt',
  '@aiden0z/pptx-renderer/scripts/ooxml-geometry/source-manifest.json': 'scripts/ooxml-geometry/source-manifest.json',
  'echarts/LICENSE': 'echarts.LICENSE.txt',
  'echarts/NOTICE': 'echarts.NOTICE.txt',
  'zrender/LICENSE': 'zrender.LICENSE.txt',
  'docx-preview/dist/docx-preview.min.js': 'docx-preview.min.js',
  'docx-preview/LICENSE': 'docx-preview.LICENSE.txt',
  'jszip/dist/jszip.min.js': 'jszip.min.js',
  'jszip/LICENSE.markdown': 'jszip.LICENSE.txt',
  '@highlightjs/cdn-assets/highlight.min.js': 'highlight.min.js',
  '@highlightjs/cdn-assets/styles/github.min.css': 'github.min.css',
  '@highlightjs/cdn-assets/LICENSE': 'highlight.LICENSE.txt',
  'marked/marked.min.js': 'marked.min.js',
  'marked/LICENSE.md': 'marked.LICENSE.txt',
};
// PDF.js loads these resources on demand, including CJK character maps.
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'legacy/web/images']) {
  const source = 'pdfjs-dist/' + dir;
  for (const name of fs.readdirSync(path.join(root, 'node_modules', source))) {
    assets[source + '/' + name] = 'pdfjs/' + path.basename(dir) + '/' + name;
  }
}
function writeAsset(filename, data) {
  const file = path.join(out, filename);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(data)) fs.writeFileSync(file, data);
}
for (const [source, filename] of Object.entries(assets)) {
  writeAsset(filename, fs.readFileSync(path.join(root, 'node_modules', source)));
}

// The isolated frame has an opaque origin. A classic script avoids cross-origin
// module imports without granting it access to the parent WebView.
const pptx = fs.readFileSync(require.resolve('@aiden0z/pptx-renderer/browser'), 'utf8');
const result = require('esbuild').transformSync(pptx, {
  format: 'iife', globalName: 'Pptx', minify: true, target: 'es2020', legalComments: 'eof',
});
writeAsset('pptx.min.js', Buffer.from(result.code));
