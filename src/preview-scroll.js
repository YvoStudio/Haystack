// Handle mouse wheels (lines/pages) and trackpads (pixels) in the same viewport.
// Only cancel events we scroll ourselves, so WebKit never applies a delta twice.
function bindPreviewWheel(target, viewport, scroll, signal) {
  target.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey || event.defaultPrevented || !event.cancelable) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
    const x = event.deltaX * unit;
    const y = event.deltaY * unit;
    if (!x && !y) return;
    event.preventDefault();
    scroll(x, y);
  }, { capture: true, passive: false, signal });
}
