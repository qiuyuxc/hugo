import assert from 'node:assert/strict';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:8085';
const browser = process.env.CDP_URL || 'http://127.0.0.1:9227';
const target = await (await fetch(`${browser}/json/new?about:blank`, { method: 'PUT' })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
const pending = new Map();
const errors = [];
const evidence = [];
const heldRequests = [];
let sequence = 0;
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const handler = pending.get(message.id);
    if (!handler) return;
    clearTimeout(handler.timer);
    pending.delete(message.id);
    if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
    else handler.resolve(message.result);
  }
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
  if (message.method === 'Fetch.requestPaused') heldRequests.push(message.params.requestId);
});
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function waitFor(expression, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw new Error(`Timeout: ${label}`);
}
async function go(path) {
  const previous = await evaluate('window.__headerDocument');
  await command('Page.navigate', { url: origin + path });
  await waitFor(`window.__headerDocument !== ${JSON.stringify(previous)} && window.__headerLoaded && document.readyState === 'complete'`, path);
  await waitFor('!document.documentElement.hasAttribute("data-header-morphing")', 'header settles');
}
async function scroll(top) {
  await evaluate(`scrollTo({ top: ${top}, behavior: 'instant' })`);
  await waitFor(`Math.abs(scrollY - ${top}) < 1 && !document.documentElement.hasAttribute('data-header-morphing') && Math.abs(parseFloat(getComputedStyle(document.querySelector('.site-header')).borderTopLeftRadius) - (innerWidth <= 800 ? 28 : 20) * (1 - Math.min(1, ${top} / 144))) < .1`, 'scroll morph settles without shifting the reading position');
}
async function click(selector) {
  const point = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const rect = element.getBoundingClientRect();
    if (!element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) throw new Error('Click target is covered');
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function route(action, path) {
  await evaluate('window.__headerLoaded = false');
  await action();
  await waitFor(`location.pathname === ${JSON.stringify(path)} && window.__headerLoaded && !document.documentElement.hasAttribute('data-page-transition')`, `route ${path}`);
}
const measure = `(() => {
  const header = document.querySelector('.site-header');
  const rect = header.getBoundingClientRect();
  const style = getComputedStyle(header);
  const brand = document.querySelector('.brand').getBoundingClientRect();
  const nav = document.querySelector('.nav-row').getBoundingClientRect();
  return {
    width: rect.width, height: rect.height, top: rect.top, left: rect.left,
    radius: parseFloat(style.borderTopLeftRadius), opacity: Number(style.opacity),
    availableWidth: document.body.clientWidth,
    extraPlaceholder: document.querySelector('.header-dock').getBoundingClientRect().height,
    overflow: document.documentElement.scrollWidth > innerWidth, overlap: brand.right > nav.left + 1,
    controls: [...document.querySelectorAll('.brand, .navigation-more > summary, .search-trigger, .theme-toggle')].map(element => {
      const box = element.getBoundingClientRect();
      return { height: box.height, inside: box.top >= rect.top && box.bottom <= rect.bottom + .1, hit: element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) };
    })
  };
})()`;

try {
  await command('Page.enable');
  await command('Page.bringToFront');
  await command('Runtime.enable');
  await command('Network.enable');
  await command('Network.setBypassServiceWorker', { bypass: true });
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__headerDocument = crypto.randomUUID();
    document.addEventListener('astro:page-load', () => window.__headerLoaded = true);
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => String(input instanceof Request ? input.url : input).includes('notice.json')
      ? Promise.resolve(new Response('{"enabled":false}')) : originalFetch(input, init);
  ` });
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  for (const width of [320, 375, 768, 801, 1024, 1440, 1920]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 800 });
    await go('/posts/axisnow-cdn/');
    for (const theme of ['light', 'dark']) {
      await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await scroll(0);
      const expanded = await evaluate(measure);
      await scroll(72);
      const middle = await evaluate(measure);
      await scroll(1800);
      const compact = await evaluate(measure);
      assert.ok(expanded.width < middle.width && middle.width < compact.width, `${width}: stretches progressively`);
      assert.ok(expanded.radius > middle.radius && middle.radius > compact.radius, `${width}: corners progressively square off`);
      assert.ok(expanded.height > middle.height && middle.height > compact.height, `${width}: becomes flatter`);
      assert.ok(Math.abs(compact.width - compact.availableWidth) < 1, `${width}: spans the viewport`);
      assert.equal(compact.radius, 0);
      assert.equal(compact.top, 0);
      assert.equal(compact.height, width <= 800 ? 50 : 56);
      for (const state of [expanded, middle, compact]) {
        assert.equal(state.extraPlaceholder, 0, 'No placeholder box');
        assert.equal(state.overflow, false);
        assert.equal(state.overlap, false);
        assert.equal(state.opacity, 1, 'Navigation stays visible while reading');
        assert.ok(state.controls.every(control => control.height >= 44 && control.inside && control.hit), 'Controls remain visible and clickable');
      }
      evidence.push({ width, theme, expanded, middle, compact });
    }

    if ([375, 1440].includes(width)) {
      const documentId = await evaluate('window.__headerDocument');
      await click('.navigation-more > summary');
      await waitFor('document.querySelector(".navigation-more").open', 'menu opens while reading');
      await route(() => click('.navigation-extras a[href="/status/"]'), '/status/');
      assert.equal(await evaluate('window.__headerDocument'), documentId, 'Navigation uses the existing router');
      assert.equal(await evaluate('scrollY'), 0, 'New status page starts at top');
      assert.equal(await evaluate('document.querySelector(".navigation-more").open'), false);
      await route(() => evaluate('history.back()'), '/posts/axisnow-cdn/');
      assert.ok(Math.abs(await evaluate('scrollY') - 1800) < 20, 'Back retains reading position');
      assert.equal((await evaluate(measure)).radius, 0, 'Restored article has the flat header');
      if (width === 1440) {
        await click('.toc-list a[href]');
        await waitFor(`(() => {
          const heading = document.getElementById(decodeURIComponent(location.hash.slice(1)));
          if (!heading) return false;
          const top = heading.getBoundingClientRect().top;
          const bottom = document.querySelector('.site-header').getBoundingClientRect().bottom;
          return top >= bottom && top < bottom + 80;
        })()`, 'TOC heading stays below the header');
      }
    }
  }

  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await go('/posts/axisnow-cdn/');
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await scroll(0);
  const frames = await evaluate(`new Promise(resolve => {
    const header = document.querySelector('.site-header');
    const initial = header.getBoundingClientRect();
    const radius = parseFloat(getComputedStyle(header).borderTopLeftRadius);
    const samples = [];
    let start;
    function sample(time) {
      start ??= time;
      const rect = header.getBoundingClientRect();
      samples.push({ time: time - start, y: scrollY,
        width: (rect.width - initial.width) / (document.body.clientWidth - initial.width),
        height: (initial.height - rect.height) / 16,
        radius: 1 - parseFloat(getComputedStyle(header).borderTopLeftRadius) / radius
      });
      if (time - start < 800) requestAnimationFrame(sample); else resolve(samples);
    }
    scrollTo({ top: 180, behavior: 'instant' });
    requestAnimationFrame(sample);
  })`);
  const intermediate = frames.filter(frame => frame.radius > .01 && frame.radius < .99);
  assert.ok(intermediate.length >= 2, 'The shape morph has visible intermediate frames');
  for (const frame of intermediate) {
    assert.ok(Math.abs(frame.width - frame.radius) < .02 && Math.abs(frame.height - frame.radius) < .02, 'Width, height and radius move on one timeline');
    assert.equal(frame.y, 180, 'Morphing does not trigger scroll anchoring corrections');
  }
  await waitFor('!document.documentElement.hasAttribute("data-header-morphing")', 'animation releases scroll anchoring');
  // Reverse while a morph is in progress; the final frame must still be exact.
  await evaluate(`new Promise(resolve => {
    scrollTo({ top: 0, behavior: 'instant' });
    setTimeout(() => scrollTo({ top: 180, behavior: 'instant' }), 40);
    setTimeout(() => { scrollTo({ top: 0, behavior: 'instant' }); resolve(); }, 80);
  })`);
  await scroll(0);
  assert.equal((await evaluate(measure)).radius, 20);

  await scroll(1800);
  await click('.navigation-more > summary');
  await waitFor('document.querySelector(".navigation-more").open && !document.querySelector(".navigation-more").dataset.menuState', 'animated menu opens while reading');
  await command('Fetch.enable', { patterns: [{ urlPattern: `${origin}/status/*` }] });
  await route(async () => {
    await click('.navigation-extras a[href="/status/"]');
    const deadline = Date.now() + 15000;
    while (!heldRequests.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 80));
    assert.ok(heldRequests.length, 'The status page request reaches the controlled network fixture');
    assert.equal(await evaluate('location.pathname'), '/posts/axisnow-cdn/');
    assert.equal(await evaluate('document.documentElement.hasAttribute("data-page-transition")'), true);
    assert.equal((await evaluate(measure)).opacity, 1, 'Navigation stays visible while the next page is loading');
    await Promise.all(heldRequests.splice(0).map(requestId => command('Fetch.continueRequest', { requestId })));
  }, '/status/');
  await command('Fetch.disable');
  assert.equal((await evaluate(measure)).opacity, 1, 'Navigation stays visible after the route completes');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'PASS', layouts: evidence.length, intermediateFrames: intermediate.length, checks: ['stretch and flatten on scroll', 'no placeholder', 'desktop and mobile click targets', 'article to status without returning to top', 'history restores flat header', 'TOC clearance', 'synchronized shape animation', 'scroll anchoring released after animation', 'rapid reversals', 'reduced motion', 'visible navigation during a pending page request'], evidence }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ url: await evaluate('location.href'), y: await evaluate('scrollY'), morphing: await evaluate('document.documentElement.hasAttribute("data-header-morphing")'), state: await evaluate(measure), layoutsCompleted: evidence.length, errors }, null, 2));
  throw error;
} finally {
  socket.close();
  await fetch(`${browser}/json/close/${target.id}`);
}
