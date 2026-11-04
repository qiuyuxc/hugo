export function mountNavigation(signal: AbortSignal) {
  const menu = document.querySelector<HTMLDetailsElement>('#navigation-more');
  const trigger = menu?.querySelector('summary');
  const panel = menu?.querySelector<HTMLElement>('.navigation-panel');
  if (!menu || !trigger || !panel) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const collapsed = { opacity: '0', transform: 'translateY(-12px) scale(.92)' };
  const expanded = { opacity: '1', transform: 'translateY(0) scale(1)' };
  let desiredOpen = menu.open;
  let animation: Animation | undefined;

  function finish(open: boolean) {
    animation?.cancel();
    animation = undefined;
    desiredOpen = open;
    menu!.open = open;
    panel!.inert = !open;
    trigger!.setAttribute('aria-expanded', String(open));
    delete menu!.dataset.menuState;
  }

  function setOpen(open: boolean, animate = true) {
    if (desiredOpen === open && !animation) return;
    // Continue from the visible frame when a second click reverses the motion.
    const style = animation ? getComputedStyle(panel!) : undefined;
    const from = style ? { opacity: style.opacity, transform: style.transform } : open ? collapsed : expanded;
    animation?.cancel();
    animation = undefined;
    desiredOpen = open;
    trigger!.setAttribute('aria-expanded', String(open));
    panel!.inert = !open;
    if (!animate || reducedMotion.matches || !panel!.animate || (!open && !menu!.open)) {
      finish(open);
      return;
    }

    menu!.open = true;
    menu!.dataset.menuState = open ? 'opening' : 'closing';
    const current = panel!.animate([from, open ? expanded : collapsed], {
      id: open ? 'navigation-open' : 'navigation-close',
      duration: open ? 320 : 180,
      easing: open ? 'cubic-bezier(.22,1,.36,1)' : 'ease-in',
      fill: 'both'
    });
    animation = current;
    void current.finished.then(() => {
      if (animation === current) finish(open);
    }, () => {});
  }

  finish(desiredOpen);
  trigger.addEventListener('click', event => {
    event.preventDefault();
    setOpen(!desiredOpen);
  }, { signal });
  document.addEventListener('click', event => {
    if (!menu.contains(event.target as Node)) setOpen(false);
  }, { signal });
  document.addEventListener('focusin', event => {
    if (!menu.contains(event.target as Node)) setOpen(false);
  }, { signal });
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    setOpen(false);
    trigger.focus();
  }, { signal });
  panel.addEventListener('click', event => {
    if ((event.target as Element).closest('a')) setOpen(false);
  }, { signal });
  menu.addEventListener('toggle', () => {
    // Other features can close the native disclosure before opening a dialog.
    if (!menu.open) finish(false);
    else if (!desiredOpen && !animation) setOpen(true);
  }, { signal });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) finish(desiredOpen);
  }, { signal });
  document.addEventListener('astro:before-preparation', () => setOpen(false), { signal });
  window.addEventListener('pagehide', () => finish(false), { signal });
  signal.addEventListener('abort', () => finish(false), { once: true });
}
