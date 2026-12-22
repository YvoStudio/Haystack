// 每次只加载当前文档类型用到的解析器。
const OFFICE_FORMATS = new Map();
for (const [kind, label, extensions] of [
  ['docx', 'Word 文档', ['docx', 'docm', 'dotx']],
  ['sheet', '电子表格', ['xlsx', 'xls', 'xlsb', 'xlsm', 'xltx', 'ods', 'numbers', 'csv', 'tsv']],
  ['slides', '演示文稿', ['pptx', 'ppsx', 'pptm', 'potx']],
]) {
  for (const ext of extensions) OFFICE_FORMATS.set(ext, { kind, label });
}

// 只在主窗口读取有权限访问的本地文件。隔离的预览页只接收文档内容。
async function showOfficePreview(url, name, size, ext) {
  const { kind, label } = OFFICE_FORMATS.get(ext);
  const box = createModal(name, url);
  const signal = box.previewSignal;
  const limit = 32 * 1024 * 1024;
  const tooLarge = '文件超过 32 MiB，无法在此预览。';
  const view = document.createElement('div');
  view.style.cssText = 'position:relative;flex:1;min-height:0;';
  box.appendChild(view);
  const status = document.createElement('div');
  status.className = 'office-status';
  status.setAttribute('role', 'status');
  status.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;padding:24px;background:#f6f7f9;color:#585e68;font-size:14px;text-align:center;';
  status.textContent = '正在加载' + label + '…';
  view.appendChild(status);

  const frame = document.createElement('iframe');
  const channel = new MessageChannel();
  let timer;
  function dispose() {
    clearTimeout(timer);
    channel.port1.close();
    frame.remove();
  }
  function fail(message) {
    dispose();
    status.textContent = message + '可点击“打开”使用默认应用。';
  }
  signal.addEventListener('abort', dispose, { once: true });
  if (size > limit) return fail(tooLarge);
  try {
    const response = await fetch(url, { signal });
    if (response.status === 413) return fail(tooLarge);
    if (!response.ok) return fail('无法读取此文件，请检查文件是否存在及访问权限。');
    const bytes = await response.arrayBuffer();
    if (signal.aborted) return;
    if (bytes.byteLength > limit) return fail(tooLarge);

    frame.className = 'office-preview-frame ' + kind + '-preview-frame';
    frame.title = name;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0;visibility:hidden;';
    channel.port1.onmessage = ({ data }) => {
      if (data === 'ready') {
        clearTimeout(timer);
        status.remove();
        frame.style.visibility = 'visible';
        if (kind === 'slides') frame.focus();
        if (kind === 'docx') {
          frame.focus();
          channel.port1.postMessage({ type: 'focus' });
          // Wheel events on the title bar and backdrop don't enter the iframe.
          bindPreviewWheel(box.parentElement, view, (x, y) => {
            channel.port1.postMessage({ type: 'scroll', x, y });
          }, signal);
        }
      } else if (data === 'escape') {
        box.parentElement?.remove();
      } else if (data === 'too-large') {
        fail('文档解压后过大或包含过多内容，无法预览。');
      } else {
        fail('无法预览该文件，可能已损坏、加密或格式不符。');
      }
    };
    // 沙箱没有可指定的来源，只向本地预览页的窗口传递这一次数据。
    frame.addEventListener('load', () => {
      frame.contentWindow.postMessage({ bytes, kind, ext }, '*', [bytes, channel.port2]);
    }, { once: true });
    timer = setTimeout(() => fail('预览超时。'), 30000);
    frame.src = 'office-frame.html';
    view.appendChild(frame);
  } catch {
    if (!signal.aborted) fail('无法读取此文件，请检查文件是否存在及访问权限。');
  }
}
