const AUTOPLAY_INTERVAL_MS = 3000;

export function mountPostCarousel(signal: AbortSignal) {
  const carousel = document.querySelector<HTMLElement>('[data-post-carousel]');
  if (!carousel) return;

  const track = carousel.querySelector<HTMLElement>('[data-carousel-stage]');
  const slides = [...carousel.querySelectorAll<HTMLElement>('[data-carousel-card]')];
  const dots = [...carousel.querySelectorAll<HTMLButtonElement>('[data-carousel-dot]')];
  const prevButton = carousel.querySelector<HTMLButtonElement>('[data-carousel-prev]');
  const nextButton = carousel.querySelector<HTMLButtonElement>('[data-carousel-next]');
  const counter = document.querySelector<HTMLElement>('[data-carousel-counter]');
  const total = slides.length;
  if (!track || total === 0) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let activeIndex = 0;
  let scrollFrame: number | undefined;
  let scrollEndTimer: number | undefined;
  let autoplayTimer: number | undefined;
  let hovered = false;
  let focused = false;
  let interacting = false;

  function canAutoplay() {
    return total > 1 && !reducedMotion.matches && !document.hidden && !hovered && !focused && !interacting;
  }

  function stopAutoplay() {
    if (autoplayTimer !== undefined) {
      window.clearTimeout(autoplayTimer);
      autoplayTimer = undefined;
    }
    carousel!.dataset.autoplayState = 'paused';
    for (const dot of dots) dot.classList.remove('is-counting');
  }

  function restartProgress() {
    for (const dot of dots) dot.classList.remove('is-counting');
    if (!canAutoplay()) return;
    const activeDot = dots[activeIndex];
    if (!activeDot) return;
    void activeDot.offsetWidth;
    activeDot.classList.add('is-counting');
  }

  function scheduleAutoplay() {
    if (autoplayTimer !== undefined) {
      window.clearTimeout(autoplayTimer);
      autoplayTimer = undefined;
    }
    if (!canAutoplay()) {
      carousel!.dataset.autoplayState = 'paused';
      for (const dot of dots) dot.classList.remove('is-counting');
      return;
    }
    carousel!.dataset.autoplayState = 'running';
    restartProgress();
    autoplayTimer = window.setTimeout(() => {
      autoplayTimer = undefined;
      if (signal.aborted || !canAutoplay()) return;
      scrollToIndex(activeIndex + 1);
    }, AUTOPLAY_INTERVAL_MS);
  }

  function updateUI(index: number) {
    activeIndex = index;
    for (let i = 0; i < dots.length; i++) {
      const dot = dots[i]!;
      const isCurrent = i === activeIndex;
      dot.classList.toggle('active', isCurrent);
      dot.setAttribute('aria-selected', String(isCurrent));
    }
    if (counter) {
      counter.textContent = `${String(activeIndex + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    }
    if (prevButton) prevButton.disabled = total <= 1;
    if (nextButton) nextButton.disabled = total <= 1;
    scheduleAutoplay();
  }

  function nearestIndex() {
    const left = track!.scrollLeft;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < total; i++) {
      const distance = Math.abs(slides[i]!.offsetLeft - left);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    return best;
  }

  function scrollToIndex(index: number) {
    const targetIndex = ((index % total) + total) % total;
    const targetSlide = slides[targetIndex];
    if (!targetSlide) return;
    track!.scrollTo({
      left: targetSlide.offsetLeft,
      behavior: reducedMotion.matches ? 'instant' : 'smooth'
    });
    updateUI(targetIndex);
  }

  track.addEventListener('scroll', () => {
    if (scrollEndTimer !== undefined) window.clearTimeout(scrollEndTimer);
    scrollEndTimer = window.setTimeout(() => {
      scrollEndTimer = undefined;
      if (!interacting) scheduleAutoplay();
    }, 180);

    if (scrollFrame !== undefined) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = undefined;
      const index = nearestIndex();
      if (index !== activeIndex) updateUI(index);
    });
  }, { passive: true, signal });

  track.addEventListener('pointerdown', () => {
    interacting = true;
    stopAutoplay();
  }, { passive: true, signal });

  const endInteraction = () => {
    if (!interacting) return;
    interacting = false;
    scheduleAutoplay();
  };
  track.addEventListener('pointerup', endInteraction, { passive: true, signal });
  track.addEventListener('pointercancel', endInteraction, { passive: true, signal });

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

  prevButton?.addEventListener('click', () => scrollToIndex(activeIndex - 1), { signal });
  nextButton?.addEventListener('click', () => scrollToIndex(activeIndex + 1), { signal });

  for (const dot of dots) {
    dot.addEventListener('click', () => {
      const target = Number(dot.dataset.carouselDot);
      if (Number.isInteger(target)) scrollToIndex(target);
    }, { signal });
  }

  carousel.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      scrollToIndex(activeIndex - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      scrollToIndex(activeIndex + 1);
    }
  }, { signal });

  signal.addEventListener('abort', () => {
    stopAutoplay();
    if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
    if (scrollEndTimer !== undefined) window.clearTimeout(scrollEndTimer);
  }, { once: true });

  carousel.style.setProperty('--carousel-duration', `${AUTOPLAY_INTERVAL_MS}ms`);
  updateUI(nearestIndex());
}
