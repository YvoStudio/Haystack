async function renderSlides(bytes, container) {
  const files = await Pptx.parseZipLazyMedia(bytes, {
    ...Pptx.RECOMMENDED_ZIP_LIMITS,
    maxTotalUncompressedBytes: 128 * 1024 * 1024,
  });
  const deck = Pptx.buildPresentation(files, { lazySlides: true });
  if (!deck.slides.length || !(deck.width > 0 && deck.height > 0)) throw new Error('Invalid presentation');

  container.className = 'slides-preview';
  container.innerHTML = `
    <div class="slide-stage"><div class="slide-paper"></div></div>
    <nav aria-label="幻灯片导航">
      <input type="range" aria-label="跳转到幻灯片" min="1" value="1">
      <button aria-label="上一页" title="上一页 (←)"><svg viewBox="0 0 20 20"><path d="M12 4l-6 6 6 6"/></svg></button>
      <span class="slide-counter" aria-live="polite"></span>
      <button aria-label="下一页" title="下一页 (→)"><svg viewBox="0 0 20 20"><path d="M8 4l6 6-6 6"/></svg></button>
      <span class="slide-hint">← → 翻页</span>
    </nav>`;
  const stage = container.querySelector('.slide-stage');
  const paper = container.querySelector('.slide-paper');
  const counter = container.querySelector('.slide-counter');
  const range = container.querySelector('input');
  const [prev, next] = container.querySelectorAll('button');
  const count = deck.slides.length;
  range.max = count;
  range.disabled = count === 1;

  // The viewer scales to its container width. Constrain it by height as well
  // so that portrait slides and wide windows keep the entire page visible.
  function fit() {
    const width = Math.min(stage.clientWidth, stage.clientHeight * deck.width / deck.height);
    paper.style.width = Math.max(1, Math.floor(width)) + 'px';
  }
  fit();
  const resize = new ResizeObserver(fit);
  resize.observe(stage);
  const viewer = new Pptx.PptxViewer(paper, {
    fitMode: 'contain',
    externalMedia: 'block',
    pdfjs: false,
    onSlideRendered(index, element) {
      for (const link of element.querySelectorAll('a')) link.removeAttribute('href');
    },
    onSlideChange(index) {
      counter.textContent = (index + 1) + ' / ' + count;
      range.value = index + 1;
      prev.disabled = index === 0;
      next.disabled = index === count - 1;
    },
    onSlideError() {
      // The next slide is still usable when one page fails to render.
      queueMicrotask(() => {
        const message = document.createElement('div');
        message.className = 'slide-error';
        message.textContent = '此页无法预览，可切换到其他页或点击“打开”。';
        paper.replaceChildren(message);
      });
    },
  });
  // Shapes can also have click actions. This is a static, read-only preview.
  paper.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
  }, true);
  viewer.load(deck);
  await viewer.renderSlide(0);

  function go(index) {
    if (index >= 0 && index < count && index !== viewer.currentSlideIndex) viewer.goToSlide(index);
  }
  prev.onclick = () => go(viewer.currentSlideIndex - 1);
  next.onclick = () => go(viewer.currentSlideIndex + 1);
  range.oninput = () => go(range.valueAsNumber - 1);
  document.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const index = viewer.currentSlideIndex;
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': go(index - 1); break;
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': go(index + 1); break;
      case 'Home': go(0); break;
      case 'End': go(count - 1); break;
      default: return;
    }
    event.preventDefault();
  });
  window.addEventListener('pagehide', () => {
    resize.disconnect();
    viewer.destroy();
  }, { once: true });
}
