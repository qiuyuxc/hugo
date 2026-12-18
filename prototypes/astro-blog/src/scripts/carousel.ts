const AUTOPLAY_INTERVAL_MS = 2400;

export function mountPostCarousel(signal: AbortSignal) {
  const carousel = document.querySelector<HTMLElement>('[data-post-carousel]');
  if (!carousel) return;

  const stage = carousel.querySelector<HTMLElement>('[data-carousel-stage]');
  const cards = [...carousel.querySelectorAll<HTMLElement>('[data-carousel-card]')];
  const dots = [...carousel.querySelectorAll<HTMLButtonElement>('[data-carousel-dot]')];
  const prevButton = carousel.querySelector<HTMLButtonElement>('[data-carousel-prev]');
  const nextButton = carousel.querySelector<HTMLButtonElement>('[data-carousel-next]');
  const counter = document.querySelector<HTMLElement>('[data-carousel-counter]');
  const total = cards.length;
  if (!stage || total === 0) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let activeIndex = 0;
  let dragging = false;
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let dragX = 0;
  let lockedAxis: 'x' | 'y' | null = null;
  let suppressClick = false;
  let wheelCooldown = 0;
  let hovered = false;
  let focused = false;
  let timer: number | undefined;

  function canAutoplay() {
    return total > 1 && !reducedMotion.matches && !document.hidden && !hovered && !focused && !dragging;
  }

  function stopAutoplay() {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    carousel!.dataset.autoplayState = 'paused';
  }

  function restartProgress() {
    for (const dot of dots) {
      dot.classList.remove('is-counting');
    }
    if (!canAutoplay()) return;
    const activeDot = dots[activeIndex];
    if (!activeDot) return;
    // Force reflow so the CSS progress bar restarts cleanly on each slide.
    void activeDot.offsetWidth;
    activeDot.classList.add('is-counting');
  }

  function scheduleAutoplay() {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    if (!canAutoplay()) {
      carousel!.dataset.autoplayState = 'paused';
      for (const dot of dots) dot.classList.remove('is-counting');
      return;
    }
    carousel!.dataset.autoplayState = 'running';
    restartProgress();
    timer = window.setTimeout(() => {
      timer = undefined;
      if (signal.aborted || !canAutoplay()) return;
      step(1);
    }, AUTOPLAY_INTERVAL_MS);
  }

  function relativeOffset(index: number) {
    let diff = index - activeIndex;
    const half = Math.floor(total / 2);
    if (diff > half) diff -= total;
    if (diff < -half) diff += total;
    return diff;
  }

  function render() {
    for (let index = 0; index < total; index++) {
      const card = cards[index]!;
      const offset = relativeOffset(index);
      const isCurrent = offset === 0;
      card.dataset.offset = String(offset);
      card.setAttribute('aria-hidden', String(!isCurrent));
      const link = card.querySelector<HTMLAnchorElement>('.carousel-card-link');
      if (link) link.tabIndex = isCurrent ? 0 : -1;
    }

    for (let index = 0; index < dots.length; index++) {
      const dot = dots[index]!;
      const isCurrent = index === activeIndex;
      dot.classList.toggle('active', isCurrent);
      dot.setAttribute('aria-selected', String(isCurrent));
    }

    if (counter) {
      counter.textContent = `${String(activeIndex + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    }

    scheduleAutoplay();
  }

  function goTo(index: number) {
    activeIndex = ((index % total) + total) % total;
    render();
  }

  function step(delta: number) {
    goTo(activeIndex + delta);
  }

  prevButton?.addEventListener('click', () => step(-1), { signal });
  nextButton?.addEventListener('click', () => step(1), { signal });

  for (const dot of dots) {
    dot.addEventListener('click', () => {
      const target = Number(dot.dataset.carouselDot);
      if (Number.isInteger(target)) goTo(target);
    }, { signal });
  }

  for (let index = 0; index < total; index++) {
    const card = cards[index]!;
    card.addEventListener('click', event => {
      if (suppressClick) {
        event.preventDefault();
        return;
      }
      const offset = relativeOffset(index);
      if (offset !== 0) {
        event.preventDefault();
        goTo(index);
      }
    }, { signal });
  }

  carousel.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') {
      hovered = true;
      stopAutoplay();
    }
  }, { signal });

  carousel.addEventListener('pointerleave', event => {
    if (event.pointerType === 'mouse') {
      hovered = false;
      scheduleAutoplay();
    }
  }, { signal });

  carousel.addEventListener('focusin', () => {
    focused = true;
    stopAutoplay();
  }, { signal });

  carousel.addEventListener('focusout', event => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && carousel.contains(nextTarget)) return;
    focused = false;
    scheduleAutoplay();
  }, { signal });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAutoplay();
    else scheduleAutoplay();
  }, { signal });

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) stopAutoplay();
    else scheduleAutoplay();
  }, { signal });

  carousel.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    }
  }, { signal });

  stage.addEventListener('wheel', event => {
    const absX = Math.abs(event.deltaX);
    const absY = Math.abs(event.deltaY);
    if (absX < 18 || absX <= absY) return;
    event.preventDefault();
    const now = performance.now();
    if (now - wheelCooldown < 280) return;
    wheelCooldown = now;
    step(event.deltaX > 0 ? 1 : -1);
  }, { passive: false, signal });

  function resetDrag() {
    dragging = false;
    pointerId = null;
    lockedAxis = null;
    dragX = 0;
    stage!.classList.remove('is-dragging');
    stage!.style.removeProperty('--drag-x');
  }

  stage.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    dragX = 0;
    lockedAxis = null;
    suppressClick = false;
    stopAutoplay();
  }, { signal });

  stage.addEventListener('pointermove', event => {
    if (!dragging || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;

    if (!lockedAxis) {
      if (Math.hypot(dx, dy) < 8) return;
      lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (lockedAxis === 'y') {
        resetDrag();
        scheduleAutoplay();
        return;
      }
      stage.classList.add('is-dragging');
      stage.setPointerCapture?.(event.pointerId);
    }

    dragX = Math.max(-180, Math.min(180, dx));
    stage.style.setProperty('--drag-x', `${dragX}px`);
  }, { signal });

  function finishDrag(event: PointerEvent) {
    if (!dragging || event.pointerId !== pointerId) return;
    const moved = dragX;
    const wasHorizontal = lockedAxis === 'x';
    if (stage!.hasPointerCapture?.(event.pointerId)) {
      stage!.releasePointerCapture(event.pointerId);
    }
    resetDrag();
    if (wasHorizontal && Math.abs(moved) >= 48) {
      suppressClick = true;
      step(moved < 0 ? 1 : -1);
      window.setTimeout(() => { suppressClick = false; }, 120);
    } else {
      if (wasHorizontal && Math.abs(moved) > 10) {
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 120);
      }
      scheduleAutoplay();
    }
  }

  stage.addEventListener('pointerup', finishDrag, { signal });
  stage.addEventListener('pointercancel', finishDrag, { signal });

  signal.addEventListener('abort', stopAutoplay, { once: true });

  carousel.style.setProperty('--carousel-duration', `${AUTOPLAY_INTERVAL_MS}ms`);
  render();
}
