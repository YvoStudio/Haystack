// The native PDF plug-in owns its own scrolling and doesn't expose it to the
// WebView. Keep the pages in a regular scroll container, like the Word viewer.
const pdfAssets = new URL('vendor/pdfjs/', document.baseURI).href;
let pdfLibrary;
async function loadPdfLibrary() {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = pdfAssets + 'pdf_viewer.css';
  await new Promise((resolve, reject) => {
    css.onload = resolve;
    css.onerror = reject;
    document.head.appendChild(css);
  });
  // The viewer module reads globalThis.pdfjsLib during initialization.
  const pdf = await import('./vendor/pdfjs/pdf.js');
  pdf.GlobalWorkerOptions.workerSrc = pdfAssets + 'pdf.worker.js';
  const { PDFViewer, EventBus } = await import('./vendor/pdfjs/pdf_viewer.js');
  return { pdf, PDFViewer, EventBus };
}

async function showPdfPreview(url, name) {
  const box = createModal(name, url);
  const signal = box.previewSignal;
  const header = box.firstElementChild;
  const body = document.createElement('div');
  body.style.cssText = 'position:relative;flex:1;min-height:0;background:#edf0f4;';
  body.innerHTML = '<div class="pdf-scroll" tabindex="0"><div class="pdfViewer"></div></div>' +
    '<div class="pdf-status" role="status">正在加载 PDF…</div>';
  box.appendChild(body);
  const viewport = body.querySelector('.pdf-scroll');
  const status = body.querySelector('.pdf-status');
  viewport.setAttribute('aria-label', name);
  bindPreviewWheel(box.parentElement, viewport, (x, y) => viewport.scrollBy(x, y), signal);
  viewport.focus({ preventScroll: true });

  let task, viewer;
  signal.addEventListener('abort', () => {
    viewer?.setDocument(null);
    task?.destroy().catch(() => {});
  }, { once: true });
  function fail() {
    status.textContent = '无法预览此 PDF，文件可能已损坏或加密。可点击“打开”使用默认应用。';
  }
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      status.textContent = '无法读取此文件，请检查文件是否存在及访问权限。';
      return;
    }
    const data = await response.arrayBuffer();
    if (signal.aborted) return;
    const { pdf, PDFViewer, EventBus } = await (pdfLibrary ??= loadPdfLibrary());
    if (signal.aborted) return;
    task = pdf.getDocument({
      data, isEvalSupported: false, useWorkerFetch: false,
      cMapUrl: pdfAssets + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: pdfAssets + 'standard_fonts/',
      wasmUrl: pdfAssets + 'wasm/', iccUrl: pdfAssets + 'iccs/',
    });
    const file = await task.promise;
    if (signal.aborted) return;
    const eventBus = new EventBus();
    viewer = new PDFViewer({
      container: viewport, viewer: viewport.firstElementChild, eventBus,
      abortSignal: signal, imageResourcesPath: pdfAssets + 'images/',
      annotationMode: pdf.AnnotationMode.DISABLE, enableAutoLinking: false,
      removePageBorders: true, maxCanvasPixels: 16 * 1024 * 1024,
    });
    const tools = document.createElement('div');
    tools.className = 'pdf-tools';
    const counter = document.createElement('span');
    const updatePage = page => { counter.textContent = page + ' / ' + file.numPages; };
    updatePage(1);
    tools.appendChild(counter);
    const fitWidth = () => { viewer.currentScaleValue = 'page-width'; };
    for (const [label, title, action] of [
      ['−', '缩小', () => viewer.decreaseScale()],
      ['+', '放大', () => viewer.increaseScale()],
      ['适宽', '适应宽度', fitWidth],
    ]) {
      const button = document.createElement('button');
      button.title = title;
      button.setAttribute('aria-label', title);
      button.textContent = label;
      button.addEventListener('click', action);
      tools.appendChild(button);
    }
    header.insertBefore(tools, header.querySelector('button'));
    eventBus.on('pagechanging', ({ pageNumber }) => updatePage(pageNumber));
    eventBus.on('pagesinit', fitWidth);
    eventBus.on('pagerendered', ({ error }) => {
      if (error) fail();
      else status.remove();
    });
    window.addEventListener('resize', () => {
      if (viewer.currentScaleValue === 'page-width') fitWidth();
    }, { signal });
    viewer.setDocument(file);
    await viewer.pagesPromise;
  } catch {
    if (!signal.aborted) fail();
  }
}
