async function renderWordPages(bytes, container) {
  const options = { renderAltChunks: false };
  const file = await docx.parseAsync(bytes, options);
  const textStyles = (file.stylesPart?.styles ?? [])
    .filter(style => style.target === 'p' || style.target === 'span');

  // w:link pairs a paragraph style with its character counterpart in Word's
  // style picker. Only w:basedOn supplies inherited formatting. docx-preview
  // 0.4.1 otherwise appends the paired style even to runs that never use it.
  for (const style of textStyles) style.linked = null;
  const nodes = await docx.renderDocument(file, options);
  container.replaceChildren(...nodes);

  // Explicit paragraph and character styles must beat the default ".docx p"
  // and paragraph-wide "p.docx_* span" rules in any styles.xml order.
  // Scope only the named rules so inline formatting still takes precedence.
  const named = new Set(textStyles.map(style => style.target + '.' + style.cssName));
  for (const element of container.querySelectorAll('style')) {
    for (const rule of element.sheet?.cssRules ?? []) {
      if (named.has(rule.selectorText)) rule.selectorText = '.docx ' + rule.selectorText;
    }
  }
}

async function renderWord(bytes, container, port) {
  // Keep scrolling outside the zoomed paper. WebKit can otherwise route wheel
  // events to the non-scrolling root of the embedded document.
  const viewport = document.createElement('div');
  viewport.className = 'document-scroll';
  viewport.tabIndex = 0;
  container.replaceWith(viewport);
  viewport.appendChild(container);
  await renderWordPages(bytes, container);
  for (const link of container.querySelectorAll('a')) link.removeAttribute('href');

  const pages = container.querySelectorAll('section.docx');
  if (!pages.length) throw new Error('Empty document');
  function fitPages() {
    const width = viewport.clientWidth;
    if (!width) return;
    const pageWidth = Math.max(...Array.from(pages, page => page.offsetWidth));
    container.style.zoom = Math.min(1, (width - 32) / pageWidth);
  }
  fitPages();
  window.addEventListener('resize', fitPages);
  const scroll = (x, y) => viewport.scrollBy(x, y);
  bindPreviewWheel(document, viewport, scroll);
  port.onmessage = ({ data }) => {
    if (data.type === 'scroll') scroll(data.x, data.y);
    if (data.type === 'focus') viewport.focus({ preventScroll: true });
  };
}
