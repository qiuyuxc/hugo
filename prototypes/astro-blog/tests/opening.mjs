import assert from 'node:assert/strict';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:8085';
const browser = process.env.CDP_URL || 'http://127.0.0.1:9227';
const version = await (await fetch(`${browser}/json/version`)).json();
const socket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
const pending = new Map();
const errors = [];
const checks = [];
const evidence = [];
const heldRequests = [];
let sequence = 0;
let sessionId;
let contextId;
let holdPost = false;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, sessionId: scoped ? sessionId : undefined }));
  });
}
socket.addEventListener('message', async event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const handler = pending.get(message.id);
    if (!handler) return;
    clearTimeout(handler.timer);
    pending.delete(message.id);
    if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
    else handler.resolve(message.result);
  }
  if (message.sessionId !== sessionId) return;
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
  if (message.method === 'Fetch.requestPaused') {
    const { requestId, request } = message.params;
    if (holdPost && request.url.startsWith(origin + '/posts/axisnow-cdn/')) heldRequests.push(requestId);
    else await command('Fetch.fulfillRequest', {
      requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }],
      body: Buffer.from(JSON.stringify({ enabled: true, badge: '站点公告', text: '开屏结束后再展示这条公告。' })).toString('base64')
    }).catch(() => {});
  }
});
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(test, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (typeof test === 'function' ? await test() : await evaluate(test)) return;
    await pause(60);
  }
  throw new Error(`Timeout: ${label}`);
}
async function go(path) {
  const previous = await evaluate('window.__openingQaId');
  await command('Page.navigate', { url: origin + path });
  await until(`window.__openingQaId !== ${JSON.stringify(previous)} && window.__openingQaReady && document.readyState === 'complete'`, `Load ${path}`);
}
async function reload() {
  const previous = await evaluate('window.__openingQaId');
  await command('Page.reload');
  await until(`window.__openingQaId !== ${JSON.stringify(previous)} && window.__openingQaReady && document.readyState === 'complete'`, 'Reload');
}
async function click(selector) {
  assert.ok(await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), `Missing ${selector}`);
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}
async function route(action, path) {
  await evaluate("window.__openingQaRouteReady=false;window.__openingQaMarker=579;document.addEventListener('astro:page-load',()=>window.__openingQaRouteReady=true,{once:true})");
  if (typeof action === 'function') await action();
  else await evaluate(action);
  await until(`location.pathname===${JSON.stringify(path)} && window.__openingQaRouteReady && !document.documentElement.hasAttribute('data-page-transition')`, `Route ${path}`);
  assert.equal(await evaluate('window.__openingQaMarker'), 579, 'Navigation keeps the same document');
}
async function openingDone() {
  await until('!document.documentElement.hasAttribute("data-opening") && (!document.querySelector("#site-opening") || document.querySelector("#site-opening").hidden || getComputedStyle(document.querySelector("#site-opening")).display === "none")', 'Opening releases the page');
}
async function readable() {
  await openingDone();
  await until('!document.documentElement.hasAttribute("data-page-transition") && +getComputedStyle(document.querySelector("#main")).opacity > .98', 'Main content is visible');
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'No horizontal page overflow');
}
async function noOpening(label) {
  await readable();
  assert.equal(await evaluate('window.__openingQaStates.some(state=>state.opening)'), false, label);
  assert.equal(await evaluate('window.__openingQaAnimations.some(animation=>animation.opening)'), false, label + ' has no opening animation');
}
async function pressEscape() {
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}
async function realClick(selector) {
  const point = await evaluate(`(() => {
    const node=document.querySelector(${JSON.stringify(selector)});
    const rect=node.getBoundingClientRect();
    const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
    const hit=document.elementFromPoint(x,y);
    return {x,y,hit:node===hit||node.contains(hit)};
  })()`);
  assert.equal(point.hit, true, 'The navigation link is reachable during opening');
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
}
async function dismissNotice() {
  await until('document.querySelector("#announcement-dialog").open && document.querySelector("#announcement-dialog").dataset.state === "ready"', 'Queued announcement is ready');
  await click('[data-dismiss-announcement]');
  await until('!document.querySelector("#announcement-dialog").open', 'Dismiss queued announcement');
}

const boot = `
  window.__openingQaId=crypto.randomUUID();
  window.__openingQaReady=false;
  window.__openingQaStates=[];
  window.__openingQaAnimations=[];
  window.__openingQaFinished=0;
  window.__openingQaNoticeRead=false;
  window.__openingQaPointers=[];
  try { localStorage.setItem('kukie-announcement-dismissed-date',new Date().toLocaleDateString('sv'));localStorage.setItem('kukie-theme','light'); } catch {}
  let previousState='';
  function recordState(){
    const phase=document.documentElement?.dataset.opening||'';
    const opening=Boolean(phase);
    const announcement=document.querySelector('#announcement-dialog')?.open||false;
    const value=phase+':'+announcement;
    if(value!==previousState){
      const art=document.querySelector('.hero-art');
      window.__openingQaStates.push({time:performance.now(),path:location.pathname,opening,phase,announcement,heroOpacity:phase==='settling'&&art?getComputedStyle(art).opacity:null});
      previousState=value;
    }
  }
  new MutationObserver(recordState).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['data-opening','hidden','open']});
  const animate=Element.prototype.animate;
  Element.prototype.animate=function(frames,options){
    const animation=animate.call(this,frames,options);
    window.__openingQaAnimations.push({time:performance.now(),id:animation.id,opening:Boolean(this.closest('#site-opening')),direction:this.dataset.motionFrom||'',tag:this.tagName,class:typeof this.className==='string'?this.className:'',target:this.id,frames:animation.effect?.getKeyframes(),delay:animation.effect?.getTiming().delay});
    return animation;
  };
  document.addEventListener('animationstart',event=>{
    window.__openingQaAnimations.push({time:performance.now(),id:event.animationName,opening:Boolean(event.target.closest?.('#site-opening')),direction:event.target.dataset?.motionFrom||'',target:event.target.id});
  });
  document.addEventListener('kukie:opening-finished',()=>{window.__openingQaFinished++;recordState();});
  document.addEventListener('astro:page-load',()=>{window.__openingQaReady=true;recordState();});
  document.addEventListener('pointerdown',event=>window.__openingQaPointers.push({trusted:event.isTrusted,href:event.target.closest?.('a')?.getAttribute('href')}),{capture:true});
  const originalFetch=window.fetch;
  window.fetch=function(...args){
    const request=originalFetch.apply(this,args);
    const url=args[0] instanceof Request?args[0].url:String(args[0]);
    if(!url.includes('notice.json'))return request;
    return request.then(response=>{
      const read=response.json;
      response.json=function(...readArgs){return read.apply(this,readArgs).then(data=>{window.__openingQaNoticeRead=true;return data})};
      return response;
    });
  };
`;

try {
  contextId = (await command('Target.createBrowserContext', {}, false)).browserContextId;
  const targetId = (await command('Target.createTarget', { url: 'about:blank', browserContextId: contextId }, false)).targetId;
  sessionId = (await command('Target.attachToTarget', { targetId, flatten: true }, false)).sessionId;
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Network.enable');
  await command('Page.bringToFront');
  await command('Network.setBypassServiceWorker', { bypass: true });
  await command('Network.setBlockedURLs', { urls: ['*giscus.app*'] });
  await command('Fetch.enable', { patterns: [{ urlPattern: '*notice.json*' }] });
  await command('Page.addScriptToEvaluateOnNewDocument', { source: boot });
  const showNotice = await command('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.removeItem('kukie-announcement-dismissed-date')}catch{}` });

  for (const width of [375, 1440]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 960, deviceScaleFactor: 1, mobile: width === 375 });
    await go('/');
    await openingDone();
    const state = await evaluate('({states:window.__openingQaStates,animations:window.__openingQaAnimations.filter(a=>a.opening),finished:window.__openingQaFinished})');
    assert.ok(state.states.some(item => item.opening), `${width}: first home visit shows an opening`);
    assert.ok(state.animations.length >= 2, `${width}: opening animates its text and curtain`);
    assert.ok(state.animations.some(animation => animation.frames?.some(frame => frame.transform || frame.translate || frame.clipPath)), `${width}: opening has spatial motion`);
    assert.ok(state.finished >= 1, `${width}: opening completes`);
    const settling=state.states.find(item=>item.phase==='settling');
    assert.ok(settling, `${width}: title enters its settling phase`);
    assert.equal(Number(settling.heroOpacity), 0, `${width}: hero components wait until title settles`);
    assert.equal(state.states.some(item => item.opening && item.announcement), false, 'Announcement never overlaps the opening');
    await readable();
    evidence.push({ width, check: 'opening', ...state });
    if (width === 375) {
      await until('document.querySelector("#announcement-dialog").open', 'Queued announcement appears after opening');
      assert.equal(await evaluate('document.documentElement.hasAttribute("data-opening")'), false);
      await dismissNotice();
      await command('Page.removeScriptToEvaluateOnNewDocument', showNotice);
    }
  }
  checks.push('Phone and desktop opening; announcement waits for it');

  await reload();
  await until('document.documentElement.hasAttribute("data-opening")', 'Refresh opening starts');
  await click('[data-skip-opening]');
  await readable();
  assert.equal(await evaluate('document.querySelector("#main").inert'), false, 'Skip releases content');
  checks.push('Homepage refresh and skip control');
  await go('/');
  await until('document.documentElement.hasAttribute("data-opening")', 'Opening before Escape');
  await pressEscape();
  await readable();
  checks.push('Escape cancels the opening');

  await go('/posts/axisnow-cdn/');
  await noOpening('Direct article load');
  assert.ok(await evaluate('document.querySelector("#article-body").textContent.trim().length > 100'));
  await go('/#notes');
  await noOpening('Direct notes anchor');
  assert.ok(await evaluate('scrollY > 0'), 'Notes anchor still scrolls to the list');
  checks.push('Article and anchor links bypass the opening');
  await route('document.querySelector(\'.primary-links a[href="/archives/"]\').click()', '/archives/');
  const beforeReturn = await evaluate('window.__openingQaStates.filter(state=>state.opening).length');
  await route('history.back()', '/');
  assert.equal(await evaluate('window.__openingQaStates.filter(state=>state.opening).length'), beforeReturn, 'History return does not replay the opening');
  await route('document.querySelector(\'.primary-links a[href="/categories/"]\').click()', '/categories/');
  await route('document.querySelector(\'.primary-links a[href="/"]\').click()', '/');
  assert.equal(await evaluate('window.__openingQaStates.filter(state=>state.opening).length'), beforeReturn, 'SPA return does not replay the opening');
  checks.push('SPA and back navigation preserve opening rules');

  await go('/');
  await until('document.documentElement.hasAttribute("data-opening")', 'Opening before navigation');
  await route('document.querySelector(\'.primary-links a[href="/archives/"]\').click()', '/archives/');
  await readable();
  assert.equal(await evaluate('document.querySelector("#main").inert'), false);
  checks.push('Navigation cancels an active opening');

  const queuedNotice = await command('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.removeItem('kukie-announcement-dismissed-date')}catch{}` });
  await go('/');
  await until('window.__openingQaNoticeRead && document.documentElement.hasAttribute("data-opening")', 'Notice queues during opening');
  await route(() => realClick('.primary-links a[href="/archives/"]'), '/archives/');
  await readable();
  assert.ok(await evaluate('window.__openingQaPointers.some(event=>event.trusted&&event.href==="/archives/")'), 'A real pointer activates navigation');
  assert.equal(await evaluate('window.__openingQaStates.some(state=>state.path==="/"&&state.announcement)'), false, 'Queued modal never intercepts the homepage navigation click');
  if (await evaluate('document.querySelector("#announcement-dialog").open')) await dismissNotice();
  checks.push('Real pointer navigation is not intercepted by queued announcement');

  await go('/');
  await until('window.__openingQaNoticeRead && document.documentElement.hasAttribute("data-opening")', 'Notice queues before backgrounding');
  await evaluate(`window.__openingQaHidden=true;
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__openingQaHidden});
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__openingQaHidden?'hidden':'visible'});
    document.dispatchEvent(new Event('visibilitychange'));`);
  await openingDone();
  assert.equal(await evaluate('document.querySelector("#announcement-dialog").open'), false, 'Hidden page postpones its queued announcement');
  await evaluate('window.__openingQaHidden=false;document.dispatchEvent(new Event("visibilitychange"))');
  await dismissNotice();
  await evaluate('delete document.hidden;delete document.visibilityState;document.dispatchEvent(new Event("visibilitychange"))');
  await readable();
  await command('Page.removeScriptToEvaluateOnNewDocument', queuedNotice);
  checks.push('Background opening cancels cleanly and queued announcement resumes in foreground');

  await go('/archives/');
  await go('/#notes');
  await readable();
  await evaluate('scrollTo({top:0,behavior:"instant"});window.__sceneQaTarget=document.querySelector(".hero-art[data-motion-from]")');
  assert.ok(await evaluate('Boolean(window.__sceneQaTarget)'), 'Hero art participates in scene motion');
  await until('+getComputedStyle(window.__sceneQaTarget).opacity > .98 && window.__sceneQaTarget.getAnimations().length === 0', 'Hero scene settles');
  const rotation = await evaluate('getComputedStyle(window.__sceneQaTarget).transform');
  await evaluate('window.__openingQaAnimations=[];scrollTo({top:document.querySelector("#notes").offsetTop+innerHeight+500,behavior:"instant"})');
  await until('window.__openingQaAnimations.some(a=>a.id==="scene-exit" && a.class.includes("hero-art"))', 'Hero leaves to the side');
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth+1'), 'Scene exit stays inside the page');
  await evaluate('window.__openingQaAnimations=[];scrollTo({top:0,behavior:"instant"})');
  await until('window.__openingQaAnimations.some(a=>a.id==="scene-enter" && a.class.includes("hero-art"))', 'Hero returns from the side');
  await until('+getComputedStyle(window.__sceneQaTarget).opacity > .98 && window.__sceneQaTarget.getAnimations().length === 0', 'Hero returns to its final pose');
  assert.equal(await evaluate('getComputedStyle(window.__sceneQaTarget).transform'), rotation, 'Scene translation preserves the photo rotation');
  const scene = await evaluate('window.__openingQaAnimations.filter(a=>a.id==="scene-enter")');
  assert.ok(scene.some(animation => animation.direction === 'left') && scene.some(animation => animation.direction === 'right'), 'Both scene directions animate');
  assert.ok(new Set(scene.map(animation => animation.delay)).size > 1, 'Scene elements use different entrance delays');
  await evaluate('scrollTo({top:document.querySelector("#notes").offsetTop+innerHeight+500,behavior:"instant"})');
  await until('getComputedStyle(document.querySelector(".featured-note")).opacity === "0"', 'Featured link is outside the scene');
  await evaluate('document.querySelector(".featured-note").focus({preventScroll:true})');
  await until('+getComputedStyle(document.querySelector(".featured-note")).opacity > .98', 'Keyboard focus reveals its link');
  evidence.push({ check: 'scene', rotation, animations: scene });
  checks.push('Repeated scene exit and entrance, stagger, rotation and keyboard focus');

  await evaluate('document.activeElement?.blur();scrollTo({top:0,behavior:"instant"})');
  await command('Network.setCacheDisabled', { cacheDisabled: true });
  holdPost = true;
  await command('Fetch.enable', { patterns: [{ urlPattern: '*notice.json*' }, { urlPattern: `${origin}/posts/axisnow-cdn/*` }] });
  await click('.post-row h3 a[href="/posts/axisnow-cdn/"]');
  await until(() => heldRequests.length > 0, 'Hold article navigation');
  await route('document.querySelector(\'.primary-links a[href="/archives/"]\').click()', '/archives/');
  await Promise.all(heldRequests.splice(0).map(requestId => command('Fetch.continueRequest', { requestId }).catch(() => {})));
  holdPost = false;
  await command('Fetch.enable', { patterns: [{ urlPattern: '*notice.json*' }] });
  await readable();
  assert.equal(await evaluate('document.querySelector("#page-loader").hidden'), true, 'Canceled route releases its loader');
  checks.push('Superseded route leaves visible content and clears loading state');

  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await go('/');
  await noOpening('Reduced motion home load');
  await evaluate('scrollTo({top:document.querySelector("#notes").offsetTop+innerHeight,behavior:"instant"});scrollTo({top:0,behavior:"instant"})');
  assert.equal(await evaluate('window.__openingQaAnimations.filter(a=>a.opening || a.id==="scene-enter" || a.id==="scene-exit").length'), 0, 'Reduced motion disables scene animations');
  checks.push('System reduced motion displays content immediately');
  await command('Emulation.setEmulatedMedia', { features: [] });
  await command('Emulation.setDeviceMetricsOverride', { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
  await go('/archives/');
  await go('/#notes');
  await readable();
  await route('document.querySelector(\'.primary-links a[href="/archives/"]\').click()', '/archives/');
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth+1'), 'Narrow route animation has no overflow');
  checks.push('320px page and route animation fit the viewport');

  await command('Emulation.setScriptExecutionDisabled', { value: true });
  for (const path of ['/', '/posts/axisnow-cdn/']) {
    await command('Page.navigate', { url: origin + path });
    await until(`location.pathname===${JSON.stringify(path)} && document.readyState==='complete'`, `No-script ${path}`);
    assert.equal(await evaluate('document.documentElement.hasAttribute("data-opening")'), false, 'No script means no opening lock');
    assert.ok(await evaluate('!document.querySelector("#site-opening") || document.querySelector("#site-opening").hidden || getComputedStyle(document.querySelector("#site-opening")).display==="none"'));
    assert.ok(await evaluate('document.querySelector("main h1").textContent.trim().length > 0'));
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth+1'));
    if (path.startsWith('/posts/')) assert.ok(await evaluate('document.querySelector("#article-body").textContent.trim().length > 100 && +getComputedStyle(document.querySelector("#article-body")).opacity > .98'));
  }
  checks.push('Homepage and article remain readable without JavaScript');
  assert.deepEqual(errors, [], 'No page script exceptions');
  console.log(JSON.stringify({ result: 'PASS', checks, evidence }, null, 2));
} catch (error) {
  console.error(error);
  const state = await evaluate('({path:location.pathname,opening:document.documentElement.hasAttribute("data-opening"),states:window.__openingQaStates,animations:window.__openingQaAnimations,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth})').catch(() => undefined);
  console.error(JSON.stringify({ checks, errors, state }, null, 2));
  process.exitCode = 1;
} finally {
  if (sessionId) {
    await command('Emulation.setScriptExecutionDisabled', { value: false }).catch(() => {});
    await command('Fetch.disable').catch(() => {});
  }
  if (contextId) await command('Target.disposeBrowserContext', { browserContextId: contextId }, false).catch(() => {});
  socket.close();
}
