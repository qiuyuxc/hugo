const morphDistance = 144;
const responseTime = 55;

function scrollProgress() {
  return Math.min(1, Math.max(0, scrollY / morphDistance));
}

function render(dock: HTMLElement, progress: number) {
  const value = progress.toFixed(5);
  if (dock.style.getPropertyValue('--header-progress') !== value) {
    dock.style.setProperty('--header-progress', value);
  }
  dock.toggleAttribute('data-compact', progress === 1);
}

// Astro restores history positions before after-swap, so apply the matching
// header size before the incoming page is painted.
export function syncHeaderState() {
  const dock = document.querySelector<HTMLElement>('.header-dock');
  if (dock) render(dock, scrollProgress());
}

export function mountHeader(signal: AbortSignal) {
  const dock = document.querySelector<HTMLElement>('.header-dock');
  if (!dock) return;

  const root = document.documentElement;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let progress = scrollProgress();
  let target = progress;
  let previousTime = 0;
  let frame: number | undefined;
  let anchorFrame: number | undefined;
  function update(time: number) {
    frame = undefined;
    const elapsed = previousTime ? Math.min(time - previousTime, 64) : 1000 / 60;
    previousTime = time;
    progress += (target - progress) * (1 - Math.exp(-elapsed / responseTime));
    if (Math.abs(target - progress) < .0005 || reducedMotion.matches) progress = target;
    render(dock!, progress);
    if (progress !== target) frame = requestAnimationFrame(update);
    else {
      previousTime = 0;
      // Keep anchoring disabled through the final layout, including the
      // single-frame update used for reduced motion.
      anchorFrame = requestAnimationFrame(() => {
        anchorFrame = undefined;
        root.removeAttribute('data-header-morphing');
      });
    }
  }
  function schedule() {
    target = scrollProgress();
    if (progress === target && frame === undefined) return;
    // Resizing a sticky header must not feed scroll anchoring corrections back
    // into the progress. Restore normal anchoring as soon as the morph settles.
    root.dataset.headerMorphing = '';
    if (anchorFrame !== undefined) cancelAnimationFrame(anchorFrame);
    anchorFrame = undefined;
    if (frame === undefined) frame = requestAnimationFrame(update);
  }

  render(dock, progress);
  window.addEventListener('scroll', schedule, { passive: true, signal });
  window.addEventListener('pageshow', schedule, { signal });
  reducedMotion.addEventListener('change', schedule, { signal });
  signal.addEventListener('abort', () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (anchorFrame !== undefined) cancelAnimationFrame(anchorFrame);
    root.removeAttribute('data-header-morphing');
  }, { once: true });
}
