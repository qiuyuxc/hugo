let finishOpening: (() => void) | undefined;

export function cancelOpening() {
  finishOpening?.();
}

export function mountOpening(signal: AbortSignal) {
  const root = document.documentElement;
  const opening = document.querySelector<HTMLElement>('#site-opening');
  const lines = [...(opening?.querySelectorAll<HTMLElement>('[data-opening-line]') ?? [])];
  const targets = [...document.querySelectorAll<HTMLElement>('[data-opening-target]')];
  if (!root.hasAttribute('data-opening')) return;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const controller = new AbortController();
  const animations = new Set<Animation>();
  const fallbackId = Number(root.dataset.openingFallback);
  let finished = false;
  let moving = false;
  let deadline = 0;
  clearTimeout(fallbackId);
  delete root.dataset.openingFallback;

  function finish(skipped = true, notify = true) {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    controller.abort();
    animations.forEach(animation => animation.cancel());
    animations.clear();
    lines.forEach(line => { line.style.cssText = ''; });
    root.removeAttribute('data-opening');
    if (opening) opening.hidden = true;
    signal.removeEventListener('abort', stop);
    if (finishOpening === stop) finishOpening = undefined;
    if (notify) document.dispatchEvent(new CustomEvent('kukie:opening-finished', { detail: { skipped } }));
  }
  const skip = () => finish();
  const stop = () => finish(true, false);
  finishOpening = stop;
  signal.addEventListener('abort', stop, { once: true });
  if (!opening || lines.length !== 2 || targets.length !== 2 || signal.aborted || reducedMotion.matches || document.hidden) {
    finish();
    return;
  }
  deadline = window.setTimeout(skip, 2600);
  root.dataset.opening = 'letters';
  opening.hidden = false;

  function animate(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = element.animate(frames, options);
    animations.add(animation);
    return animation.finished.catch(() => {});
  }
  async function play() {
    // The phrase is the same content as the destination title, so its measured
    // geometry can move into place without changing the document's layout.
    const chars = [...opening!.querySelectorAll<HTMLElement>('[data-opening-char]')];
    const captions = [...opening!.querySelectorAll<HTMLElement>('.opening-caption, .opening-wordmark, .opening-skip')];
    const jobs = chars.map((char, index) => animate(char, [
      { opacity: 0, transform: `translateY(${index % 2 ? 32 : -24}px) scale(.72) rotate(${index % 2 ? 6 : -6}deg)` },
      { opacity: 1, transform: 'none' }
    ], { id: 'opening-character', duration: 460, delay: index * 28, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both' }));
    captions.forEach((caption, index) => {
      void animate(caption, [{ opacity: 0 }, { opacity: 1 }], {
        id: 'opening-detail', duration: 300, delay: 100 + index * 60, fill: 'both'
      });
    });
    await Promise.all(jobs);
    if (finished) return;
    await document.fonts.ready;
    if (finished) return;
    moving = true;
    root.dataset.opening = 'settling';
    const duration = 780;
    const destinations = targets.map(target => target.getBoundingClientRect());
    const starts = lines.map(line => line.getBoundingClientRect());
    const flights = lines.map((line, index) => {
      const from = starts[index];
      const to = destinations[index];
      // Freeze each line at its original screen coordinates before the FLIP.
      Object.assign(line.style, { position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
      return animate(line, [
        { transform: 'translate(0, 0) scale(1)' },
        { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})` }
      ], { id: 'opening-title-flight', duration, easing: 'cubic-bezier(.65,0,.2,1)', fill: 'forwards' });
    });
    const panel = opening!.querySelector('[data-opening-panel]')!;
    void animate(panel, [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 0 100% 0)' }], {
      id: 'opening-curtain', duration: 640, delay: 80, easing: 'cubic-bezier(.65,0,.2,1)', fill: 'forwards'
    });
    captions.forEach(caption => {
      void animate(caption, [{ opacity: 1 }, { opacity: 0 }], { id: 'opening-detail-exit', duration: 180, fill: 'forwards' });
    });
    await Promise.all(flights);
    finish(false);
  }
  opening.querySelector('[data-skip-opening]')?.addEventListener('click', skip, { signal: controller.signal });
  window.addEventListener('keydown', event => {
    if (['Escape', 'Tab', 'PageDown', 'ArrowDown', ' '].includes(event.key)) finish();
  }, { capture: true, signal: controller.signal });
  window.addEventListener('wheel', stop, { passive: true, signal: controller.signal });
  window.addEventListener('touchstart', stop, { passive: true, signal: controller.signal });
  window.addEventListener('pointerdown', event => {
    const target = event.target as Element;
    if (target.closest('[data-skip-opening]')) return;
    if (target.closest('a, button, input, textarea, select')) stop();
    else finish();
  }, { capture: true, signal: controller.signal });
  window.addEventListener('resize', () => { if (moving) finish(); }, { signal: controller.signal });
  window.addEventListener('pagehide', stop, { signal: controller.signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); }, { signal: controller.signal });
  document.addEventListener('astro:before-preparation', stop, { signal: controller.signal });
  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) finish(); }, { signal: controller.signal });
  void play().catch(skip);
}
