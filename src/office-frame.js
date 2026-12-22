// 在展开图片和解析 XML 前，先检查 ZIP 目录里声明的大小。
async function withinPreviewLimits(bytes, ext) {
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files);
  if (entries.length > 4096) return false;
  let total = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    // JSZip 3.10.1 的 ZIP 目录信息，空文件没有压缩数据。
    const size = entry._data.uncompressedSize ?? 0;
    total += size;
    if (total > 128 * 1024 * 1024) return false;
    if (/\.(xml|rels)$/i.test(entry.name) && size > 16 * 1024 * 1024) return false;
  }
  if (ext === 'ods') return withinOdsLimits(await zip.file('content.xml').async('string'));
  return true;
}

// ODS 可以用短短一个节点表示成千上万次单元格复制。忽略空白占位行。
function withinOdsLimits(xml) {
  const table = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
  const office = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (!doc.getElementsByTagNameNS(office, 'spreadsheet').length) throw new Error('Invalid ODS');
  let cells = 0;
  for (const row of doc.getElementsByTagNameNS(table, 'table-row')) {
    const rows = Number(row.getAttributeNS(table, 'number-rows-repeated') || 1);
    if (!Number.isInteger(rows) || rows < 1 || rows > 1048576) return false;
    for (const cell of row.children) {
      if (cell.localName !== 'table-cell') continue;
      const cols = Number(cell.getAttributeNS(table, 'number-columns-repeated') || 1);
      if (!Number.isInteger(cols) || cols < 1 || cols > 16384) return false;
      if (cell.hasAttributeNS(office, 'value-type') || cell.textContent) cells += rows * cols;
      if (cells > 500000) return false;
    }
  }
  return true;
}

function loadAsset(path) {
  return new Promise((resolve, reject) => {
    const css = path.endsWith('.css');
    const el = document.createElement(css ? 'link' : 'script');
    if (css) {
      el.rel = 'stylesheet';
      el.href = path;
    } else {
      el.src = path;
    }
    el.onload = resolve;
    el.onerror = reject;
    document.head.appendChild(el);
  });
}

async function receiveDocument(event) {
  const [port] = event.ports;
  const { bytes, kind, ext } = event.data || {};
  if (event.source !== parent || !(bytes instanceof ArrayBuffer) || !port) return;
  // WebKit 可能先发来其他消息，只在收到文档后移除监听。
  window.removeEventListener('message', receiveDocument);
  try {
    if (!['xls', 'csv', 'tsv'].includes(ext) && !await withinPreviewLimits(bytes, ext)) {
      return port.postMessage('too-large');
    }
    const container = document.getElementById('document');
    if (kind === 'sheet') {
      await Promise.all(['vendor/xlsx.full.min.js', 'sheet-frame.js', 'sheet-frame.css'].map(loadAsset));
      await renderSheet(bytes, container, ext);
    } else if (kind === 'slides') {
      await Promise.all(['vendor/pptx.min.js', 'slides-frame.js', 'slides-frame.css'].map(loadAsset));
      await renderSlides(bytes, container);
    } else if (kind === 'docx') {
      await Promise.all(['vendor/docx-preview.min.js', 'docx-frame.js'].map(loadAsset));
      await renderWord(bytes, container, port);
    } else {
      return port.postMessage('invalid');
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') port.postMessage('escape');
    });
    port.postMessage('ready');
  } catch {
    port.postMessage('invalid');
  }
}
window.addEventListener('message', receiveDocument);
