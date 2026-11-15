interface SceneTarget {
  element: HTMLElement;
  visible: boolean;
  animation?: { finish: () => void };
}

interface SceneMotion {
  enter: () => void;
  exit: () => Promise<void>;
  reset: () => void;
  dispose: () => void;
}

let activeScene: SceneMotion | undefined;

export function beginSceneExit() {
  return activeScene?.exit() ?? Promise.resolve();
}

export function beginSceneEnter() {
  activeScene?.enter();
}

export function resetSceneMotion() {
  activeScene?.reset();
}

export function mountSceneMotion(signal: AbortSignal) {
  activeScene?.dispose();
  activeScene = undefined;
  if (signal.aborted || !Element.prototype.animate || !CSS.supports('translate', '1px')) return;

  const targets: SceneTarget[] = [...document.querySelectorAll<HTMLElement>('[data-motion-from]')]
    .map(element => ({ element, visible: true }));
  if (!targets.length) return;

  const controller = new AbortController();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let leaving = false;
  let disposed = false;
  let frame: number | undefined;
  const disabled = () => reducedMotion.matches || document.hidden;
  const inRoute = () => leaving || document.documentElement.hasAttribute('data-page-transition');
  const heroWaiting = (target: SceneTarget) => document.documentElement.hasAttribute('data-opening') && Boolean(target.element.closest('.hero'));

  function offset(target: SceneTarget) {
    const distance = Math.max(36, Math.min(innerWidth * .095, 140));
    return `${target.element.dataset.motionFrom === 'right' ? distance : -distance}px 0px`;
  }

  // Horizontal animation must not change whether an element is vertically on screen.
  function onScreen(target: SceneTarget) {
    const rect = target.element.getBoundingClientRect();
    const height = Math.min(rect.height, innerHeight);
    const shown = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
    return !target.element.hidden && height > 0 && shown >= Math.min(height * .12, 48);
  }

  function focused(target: SceneTarget) {
    return target.element.contains(document.activeElement);
  }

  function cancel(target: SceneTarget) {
    target.animation?.finish();
  }

  function show(target: SceneTarget) {
    cancel(target);
    target.visible = true;
    target.element.dataset.motionState = 'visible';
  }

  function play(target: SceneTarget, visible: boolean, delay: number, forceEntry = false, routeExit = false): Promise<void> {
    if (disposed || signal.aborted || disabled()) {
      show(target);
      return Promise.resolve();
    }
    const style = getComputedStyle(target.element);
    const from = forceEntry
      ? { opacity: 0, translate: offset(target) }
      : { opacity: style.opacity, translate: style.translate };
    cancel(target);
    target.visible = visible;
    target.element.dataset.motionState = visible ? 'entering' : 'leaving';
    const duration = visible ? target.element.closest('.site-header') ? 500 : 950 : routeExit ? 300 : 320;
    const animation = target.element.animate([
      from,
      { opacity: visible ? 1 : 0, translate: visible ? '0px 0px' : offset(target) }
    ], {
      id: visible ? target.element.hasAttribute('data-post') ? 'result-enter' : 'scene-enter' : 'scene-exit',
      duration,
      delay,
      easing: visible ? 'cubic-bezier(.18,1.05,.25,1)' : 'cubic-bezier(.4,0,.8,1)',
      fill: 'both'
    });
    return new Promise(resolve => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        if (target.animation?.finish === finish) {
          target.animation = undefined;
          target.element.dataset.motionState = visible ? 'visible' : 'offscreen';
        }
        animation.cancel();
        resolve();
      };
      // A suspended compositor must never hold navigation or leave an invisible page.
      const timeout = window.setTimeout(finish, duration + delay + 240);
      target.animation = { finish };
      void animation.finished.then(finish, finish);
    });
  }

  function enterDelay(target: SceneTarget) {
    const delay = Number(target.element.dataset.motionDelay);
    return Number.isFinite(delay) ? Math.max(0, Math.min(delay, 480)) : 0;
  }

  function sync() {
    frame = undefined;
    if (disposed || signal.aborted || inRoute()) return;
    for (const target of targets) {
      if (disabled() || focused(target) || target.element.hidden) {
        show(target);
        continue;
      }
      if (heroWaiting(target)) continue;
      const visible = onScreen(target);
      if (visible !== target.visible) void play(target, visible, visible ? enterDelay(target) : 0);
    }
  }

  function schedule() {
    if (frame !== undefined || disposed || inRoute()) return;
    frame = requestAnimationFrame(sync);
  }

  function stage(waitForRouteEnter = false) {
    leaving = false;
    for (const target of targets) {
      show(target);
      if (!disabled() && !focused(target) && !target.element.hidden &&
        (!onScreen(target) || (waitForRouteEnter && document.documentElement.hasAttribute('data-page-transition')))) {
        target.visible = false;
        target.element.dataset.motionState = 'offscreen';
      }
    }
  }

  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(schedule, { threshold: [0, .12] }) : undefined;
  const resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(schedule) : undefined;
  targets.forEach(target => observer?.observe(target.element));
  const main = document.querySelector('main');
  if (main) resizeObserver?.observe(main);

  const scene: SceneMotion = {
    enter() {
      if (disposed || signal.aborted) return;
      leaving = false;
      for (const target of targets) {
        if (disabled() || focused(target)) show(target);
        else if (onScreen(target)) void play(target, true, enterDelay(target), true);
      }
    },
    async exit() {
      if (disposed || signal.aborted || disabled()) return;
      leaving = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      const visible = targets.filter(target => onScreen(target) && getComputedStyle(target.element).opacity !== '0');
      const outerTargets = visible.filter(target => !visible.some(other => other !== target && other.element.contains(target.element)));
      await Promise.all(outerTargets.map((target, index) => play(target, false, Math.min(index, 4) * 24, false, true)));
    },
    reset: () => stage(),
    dispose() {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener('abort', scene.dispose);
      controller.abort();
      observer?.disconnect();
      resizeObserver?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      targets.forEach(target => {
        cancel(target);
        delete target.element.dataset.motionState;
      });
      if (activeScene === scene) activeScene = undefined;
    }
  };
  activeScene = scene;
  signal.addEventListener('abort', scene.dispose, { once: true });

  // Coalesced scroll checks also cover small edge elements whose horizontal offset
  // puts them outside an IntersectionObserver's rectangle before they enter.
  window.addEventListener('scroll', schedule, { passive: true, signal: controller.signal });
  window.addEventListener('resize', schedule, { passive: true, signal: controller.signal });
  document.addEventListener('focusin', event => {
    const focusedElement = event.target as Node;
    targets.filter(target => target.element.contains(focusedElement)).forEach(show);
  }, { signal: controller.signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      leaving = false;
      targets.forEach(show);
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    } else stage();
  }, { signal: controller.signal });
  reducedMotion.addEventListener('change', () => stage(), { signal: controller.signal });
  document.addEventListener('kukie:opening-finished', event => {
    if ((event as CustomEvent<{ skipped?: boolean }>).detail?.skipped || disabled()) {
      targets.filter(target => target.element.closest('.hero')).forEach(show);
      return;
    }
    if (inRoute()) return;
    for (const target of targets) {
      if (target.element.closest('.hero') && onScreen(target) && !focused(target)) {
        void play(target, true, enterDelay(target), true);
      }
    }
  }, { signal: controller.signal });
  document.addEventListener('kukie:posts-filtered', () => {
    if (leaving) return;
    for (const target of targets.filter(target => target.element.hasAttribute('data-post'))) {
      if (!target.element.hidden && onScreen(target) && !focused(target)) {
        void play(target, true, enterDelay(target), true);
      } else {
        show(target);
        if (!target.element.hidden && !disabled()) {
          target.visible = false;
          target.element.dataset.motionState = 'offscreen';
        }
      }
    }
  }, { signal: controller.signal });
  stage(true);
}
