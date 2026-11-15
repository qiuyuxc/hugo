export function mountPostReveal(signal: AbortSignal) {
  const list = document.querySelector<HTMLElement>('[data-scroll-posts]');
  if (!list || signal.aborted || !('IntersectionObserver' in window)) return;

  const rows = [...list.querySelectorAll<HTMLElement>('[data-post]:not([data-motion-from])')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const animations = new Map<HTMLElement, Animation>();

  function finish(row: HTMLElement) {
    observer.unobserve(row);
    const animation = animations.get(row);
    animations.delete(row);
    row.removeAttribute('data-post-reveal');
    animation?.cancel();
  }

  function reveal(row: HTMLElement, delay: number) {
    if (signal.aborted || row.hidden || reducedMotion.matches) {
      finish(row);
      return;
    }
    observer.unobserve(row);
    row.dataset.postReveal = 'revealing';
    const animation = row.animate([
      { opacity: 0, transform: 'translateY(24px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], {
      id: 'result-enter', duration: 420, delay,
      easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both'
    });
    animations.set(row, animation);
    void animation.finished.then(() => {
      if (animations.get(row) === animation) finish(row);
    }, () => {});
  }

  const observer = new IntersectionObserver(entries => {
    let index = 0;
    for (const entry of entries) {
      const row = entry.target as HTMLElement;
      if (entry.isIntersecting && row.dataset.postReveal === 'pending' && !row.hidden) {
        reveal(row, Math.min(index++, 3) * 45);
      }
    }
  }, { threshold: 0.1, rootMargin: '0px 0px -16px 0px' });

  function revealAll() {
    observer.disconnect();
    rows.forEach(finish);
  }

  function stage(animateVisible = false) {
    revealAll();
    if (signal.aborted || reducedMotion.matches) return;
    // Keep restored positions and the initially visible cards readable immediately.
    const visible = new Set(animateVisible ? [] : rows.filter(row => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < innerHeight;
    }));
    for (const row of rows) {
      if (row.hidden || visible.has(row) || row.contains(document.activeElement)) continue;
      row.dataset.postReveal = 'pending';
      observer.observe(row);
    }
  }

  list.addEventListener('kukie:posts-filtered', () => stage(true), { signal });
  list.addEventListener('focusin', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-post]');
    if (row) finish(row);
  }, { signal });
  reducedMotion.addEventListener('change', () => stage(), { signal });
  signal.addEventListener('abort', revealAll, { once: true });
  stage();
}
