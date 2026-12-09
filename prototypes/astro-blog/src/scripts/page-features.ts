import { navigate } from 'astro:transitions/client';

export function mountPageFeatures(signal: AbortSignal) {
  const memoCount = document.querySelector<HTMLElement>('[data-profile-memo-count]');
  if (memoCount) {
    void import('../lib/memos').then(({ countPublicMemos }) => countPublicMemos(signal)).then(count => {
      if (signal.aborted) return;
      memoCount.textContent = String(count);
      memoCount.closest('a')?.setAttribute('aria-label', `博客空间，${count} 条公开动态`);
    }).catch(() => { /* Keep the link available when the count cannot be read. */ });
  }

  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-category]')];
  const rows = [...document.querySelectorAll<HTMLElement>('[data-post]')];
  const scrollList = document.querySelector<HTMLElement>('[data-scroll-posts]');
  const sponsor = document.querySelector<HTMLElement>('[data-home-sponsor]');
  const sponsorSlot = document.querySelector<HTMLElement>('[data-home-sponsor-slot]');
  const singleColumn = matchMedia('(max-width: 960px)');
  function positionSponsor() {
    if (!sponsor || !sponsorSlot || !scrollList) return;
    const visibleRows = rows.filter(row => !row.hidden);
    const after = visibleRows[Math.min(2, visibleRows.length - 1)];
    if (singleColumn.matches && after) {
      if (after.nextElementSibling !== sponsor) after.after(sponsor);
    } else if (sponsor.parentElement !== sponsorSlot) {
      sponsorSlot.append(sponsor);
    }
  }
  if (sponsor) singleColumn.addEventListener('change', positionSponsor, { signal });
  let resultAnimations: Animation[] = [];
  function animateResults() {
    resultAnimations.forEach(animation => animation.cancel());
    resultAnimations = [];
    const sceneList = scrollList || document.querySelector<HTMLElement>('.search-results');
    if (sceneList && rows.some(row => row.hasAttribute('data-motion-from'))) {
      sceneList.dispatchEvent(new Event('kukie:posts-filtered', { bubbles: true }));
      return;
    }
    if (scrollList) {
      scrollList.dispatchEvent(new Event('kukie:posts-filtered'));
      return;
    }
    if (signal.aborted || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    resultAnimations = rows.filter(row => !row.hidden).map((row, index) => row.animate([
      { opacity: 0, transform: 'translateY(12px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { id: 'result-enter', duration: 260, delay: Math.min(index, 4) * 35, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }));
  }
  signal.addEventListener('abort', () => resultAnimations.forEach(animation => animation.cancel()), { once: true });
  function filter() {
    const category = new URL(location.href).searchParams.get('category') || 'all';
    const selected = buttons.some(button => button.dataset.category === category) ? category : 'all';
    for (const button of buttons) {
      const active = button.dataset.category === selected;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    let count = 0;
    for (const row of rows) {
      row.hidden = selected !== 'all' && !JSON.parse(row.dataset.categories || '[]').includes(selected);
      if (!row.hidden) count++;
    }
    const label = document.querySelector('#post-count');
    if (label) label.textContent = `共 ${count} 篇文章`;
    positionSponsor();
  }
  if (buttons.length) {
    filter();
    for (const button of buttons) button.addEventListener('click', () => {
      const url = new URL(location.href);
      const category = button.dataset.category || 'all';
      if ((url.searchParams.get('category') || 'all') === category) return;
      if (category === 'all') url.searchParams.delete('category');
      else url.searchParams.set('category', category);
      history.replaceState(history.state, '', url);
      filter();
      animateResults();
    }, { signal });
    window.addEventListener('popstate', filter, { signal });
  }
  document.querySelector('#random-post')?.addEventListener('click', event => {
    const links = rows.map(row => row.querySelector<HTMLAnchorElement>('h3 a')?.href).filter(Boolean);
    if (!links.length) return;
    event.preventDefault();
    void navigate(links[Math.floor(Math.random() * links.length)]!);
  }, { signal });

  const input = document.querySelector<HTMLInputElement>('#search-input');
  if (input) {
    function search(updateUrl = true) {
      const query = input!.value.trim().toLowerCase();
      const terms = query.split(/\s+/).filter(Boolean);
      let count = 0;
      let changed = false;
      for (const row of rows) {
        const hidden = !terms.every(term => row.dataset.search?.includes(term));
        changed ||= row.hidden !== hidden;
        row.hidden = hidden;
        if (!row.hidden) count++;
      }
      document.querySelector('#search-status')!.textContent = query ? `找到 ${count} 篇相关笔记` : `全部 ${count} 篇文章`;
      document.querySelector<HTMLElement>('#search-empty')!.hidden = count !== 0;
      if (updateUrl) {
        const url = new URL(location.href);
        if (query) url.searchParams.set('q', input!.value.trim());
        else url.searchParams.delete('q');
        history.replaceState(history.state, '', url);
        if (changed) animateResults();
      }
    }
    input.value = new URL(location.href).searchParams.get('q') || '';
    search(false);
    input.addEventListener('input', () => search(), { signal });
    document.querySelector('.search-form')?.addEventListener('submit', event => { event.preventDefault(); search(); }, { signal });
    document.querySelector('#clear-search')?.addEventListener('click', () => { input.value = ''; search(); input.focus(); }, { signal });
  }

  const body = document.querySelector<HTMLElement>('#article-body');
  if (body) {
    const toc = document.querySelector<HTMLDetailsElement>('.article-toc');
    if (toc) {
      const compactReading = matchMedia('(max-width: 1024px)');
      toc.open = !compactReading.matches;
      compactReading.addEventListener('change', () => { toc.open = !compactReading.matches; }, { signal });
    }
    document.querySelector('#back-top')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }), { signal });
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.toc-list a')];
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        for (const link of links) {
          const active = decodeURIComponent(link.hash.slice(1)) === entry.target.id;
          link.classList.toggle('active', active);
          if (active) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        }
      }
    }, { rootMargin: '-5% 0px -65% 0px' });
    body.querySelectorAll('h2, h3').forEach(heading => observer.observe(heading));
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
}
