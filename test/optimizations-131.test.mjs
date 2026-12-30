import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { compare, queryLive, normalizeUiPrefs } from '../core.mjs';
import { collectAll } from '../collector.mjs';
import { queryXiaoxiao } from '../xiaoxiao.mjs';
import { queryWaimai, resetWaimaiKeyState } from '../waimai.mjs';
import { createApp } from '../server.mjs';
import { createMobileApp } from '../android/mobile/api-engine.mjs';
import { calculate, bestCombination, overlapTimeRange } from '../web/calculator.mjs';

const loc = { label: '西安高新测试点', lat: 34.23, lng: 108.88, adcode: 610113, city: '西安市' };

test('normalizeUiPrefs：完整与增量规范化、去重及越界过滤', () => {
  assert.deepEqual(normalizeUiPrefs(), {
    theme: 'light',
    favorites: [],
    savedSearches: [],
    searchRadiusMeters: 0,
  });
  assert.deepEqual(normalizeUiPrefs({
    theme: 'dark',
    favorites: ['  霸王茶姬（高新店） ', '霸王茶姬(高新店)', '', '瑞幸咖啡'],
    savedSearches: [' 奶茶 ', '奶茶', 'a'.repeat(100), '咖啡,!机场'],
    searchRadiusMeters: 5000,
  }), {
    theme: 'dark',
    favorites: ['霸王茶姬(高新店)', '瑞幸咖啡'],
    savedSearches: ['奶茶', '咖啡,!机场'],
    searchRadiusMeters: 5000,
  });
  assert.deepEqual(normalizeUiPrefs({ theme: 'invalid', searchRadiusMeters: 999 }), {
    theme: 'light',
    favorites: [],
    savedSearches: [],
    searchRadiusMeters: 0,
  });
  assert.deepEqual(normalizeUiPrefs({ theme: 'dark' }, { partial: true }), { theme: 'dark' });
  assert.deepEqual(normalizeUiPrefs({ savedSearches: ['瑞幸'] }, { partial: true }), { savedSearches: ['瑞幸'] });
});

test('双端统一 /api/prefs 重启持久化与轻量 /api/status 零 Keystore 轮询', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'waimai-prefs-status-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let releaseQuery;
  const queryGate = new Promise(resolve => { releaseQuery = resolve; });
  const server = await createApp({
    dataDir: dir,
    cooldownMs: 0,
    collect: async (_pages, opts) => {
      opts.log('并行采集中');
      await queryGate;
      return { source: 'live', full: [], ratio: [], errors: [], coverage: [] };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const get = async route => (await fetch(base + route)).json();
  const post = async (route, body, token) => {
    const res = await fetch(base + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };

  let st = await get('/api/state');
  await post('/api/location', loc, st.csrfToken);
  st = await get('/api/state');

  // 查询进行中，仍允许写 /api/prefs 且 /api/status 轻量返回进度（不带 report）
  await post('/api/query', { pages: 10, locationKey: st.locationKey }, st.csrfToken);
  const statusDuring = await get('/api/status');
  assert.equal(statusDuring.busy, true);
  assert.equal(statusDuring.progress, '并行采集中');
  assert.equal('report' in statusDuring, false);
  assert.equal('recentLocations' in statusDuring, false);

  const prefRes = await post('/api/prefs', {
    theme: 'dark',
    favorites: ['霸王茶姬（高新店）'],
    savedSearches: ['奶茶,!机场'],
    searchRadiusMeters: 3000,
  }, st.csrfToken);
  assert.equal(prefRes.status, 200);
  assert.equal(prefRes.data.prefs.theme, 'dark');
  assert.deepEqual(prefRes.data.prefs.savedSearches, ['奶茶,!机场']);
  assert.equal(prefRes.data.prefs.searchRadiusMeters, 3000);

  releaseQuery();
  for (let i = 0; i < 50 && (await get('/api/status')).busy; i++) await new Promise(r => setTimeout(r, 10));

  // 重启桌面服务后偏好仍完整保留（即使随机端口变更）
  const restarted = await createApp({ dataDir: dir, cooldownMs: 0 });
  await new Promise(resolve => restarted.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { restarted.close(resolve); restarted.closeAllConnections(); }));
  const restored = await (await fetch(`http://127.0.0.1:${restarted.address().port}/api/state`)).json();
  assert.equal(restored.prefs.theme, 'dark');
  assert.deepEqual(restored.prefs.favorites, ['霸王茶姬(高新店)']);
  assert.deepEqual(restored.prefs.savedSearches, ['奶茶,!机场']);
  assert.equal(restored.prefs.searchRadiusMeters, 3000);

  // 手机端：/api/prefs 重启保留，/api/status 零次调用 readConfig（不触发 Keystore 解密）
  let saved = {};
  let configReads = 0;
  const mobileDeps = {
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => 'u-prefs',
    codeVersion: 'test',
    cooldownMs: 0,
    readConfig: key => { configReads++; return ({ HAS_XX_TOKEN: true, HAS_WM_TOKEN: false, WM_TOKEN_FP: '' })[key]; },
    collect: async () => ({ source: 'live', full: [], ratio: [], errors: [], coverage: [] }),
  };
  const mobile = createMobileApp(mobileDeps);
  await mobile.request('/api/prefs', { theme: 'dark', favorites: ['瑞幸咖啡'], savedSearches: ['咖啡'], searchRadiusMeters: 5000 });
  configReads = 0;
  const mStatus = await mobile.request('/api/status');
  assert.equal(configReads, 0, '手机端轻量轮询 /api/status 不应触发 Keystore 配置读取');
  assert.equal('report' in mStatus, false);

  const mobileReopened = createMobileApp(mobileDeps);
  const mState = await mobileReopened.request('/api/state');
  assert.equal(mState.prefs.theme, 'dark');
  assert.deepEqual(mState.prefs.favorites, ['瑞幸咖啡']);
  assert.deepEqual(mState.prefs.savedSearches, ['咖啡']);
  assert.equal(mState.prefs.searchRadiusMeters, 5000);
});

test('小蚕 HTTP 403 任意正文均判 UPSTREAM_WAF 并触发非阻塞 10 分钟软冷却，成功后自动清除', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });

  // 1) 任意空正文 HTTP 403 也判定为 UPSTREAM_WAF
  globalThis.fetch = async () => new Response('', { status: 403 });
  const wafRes = await queryLive(10, { location: loc, log: () => {}, pause: async () => {} });
  assert.equal(wafRes.wafBlocked, true);
  assert.equal(wafRes.errors[0].code, 'UPSTREAM_WAF');
  assert.equal(wafRes.pagination.full.stopReason, 'waf');
  assert.equal(wafRes.xiaochanRequests, 1);

  // 2) 手机端状态机记录 xiaochanWaf 软冷却但不硬阻断重试，成功后自动清除
  let saved = {};
  let now = 1_700_000_000_000;
  let shouldBlock = true;
  const mobile = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => 'u-waf',
    codeVersion: 'test',
    clock: () => now,
    cooldownMs: 0,
    collect: async () => shouldBlock
      ? {
          source: 'live', full: [], ratio: [], wafBlocked: true, xiaochanRequests: 3,
          errors: [{ source: 'full', code: 'UPSTREAM_WAF', httpStatus: 403, message: 'HTTP 403' }],
          coverage: [],
          pagination: { full: { plannedPages: 10, requests: 3, stores: 0, stopReason: 'waf', partial: true } },
        }
      : {
          source: 'live', full: [], ratio: [], wafBlocked: false, xiaochanRequests: 2,
          errors: [], coverage: [],
          pagination: { full: { plannedPages: 10, requests: 1, stores: 0, stopReason: 'empty_page', partial: false }, ratio: { plannedPages: 10, requests: 1, stores: 0, stopReason: 'empty_page', partial: false } },
        },
  });
  const sLoc = await mobile.request('/api/location', loc);
  await mobile.request('/api/query', { pages: 10, locationKey: sLoc.locationKey });
  for (let i = 0; i < 30 && (await mobile.request('/api/status')).busy; i++) await new Promise(r => setImmediate(r));
  const afterWaf = await mobile.request('/api/status');
  assert.equal(afterWaf.xiaochanWaf.active, true);
  assert.equal(afterWaf.xiaochanWaf.remainingMin, 10);
  assert.equal(afterWaf.xiaochanWaf.requestsBeforeBlock, 3);

  // 关 VPN 后可立即手动重试，成功后自动清除 403 软冷却
  shouldBlock = false;
  await mobile.request('/api/query', { pages: 10, locationKey: sLoc.locationKey });
  for (let i = 0; i < 30 && (await mobile.request('/api/status')).busy; i++) await new Promise(r => setImmediate(r));
  const afterRecovery = await mobile.request('/api/status');
  assert.equal(afterRecovery.xiaochanWaf.active, false);
});

test('多点扩搜限距：不误杀缺距离的晓晓/歪麦门店，仍按契约过滤小蚕未知距离及超距门店', () => {
  const result = compare(
    [
      { meituan_status: 1, store: { id: 'xc-near', name: '小蚕近店', lat: 34.231, lng: 108.88 }, meituan_order_money: 2000, meituan_user_rebate: 1000, meituan_left_number: 2 },
      { meituan_status: 1, store: { id: 'xc-unk', name: '小蚕未知距离店' }, meituan_order_money: 2000, meituan_user_rebate: 1000, meituan_left_number: 2 },
    ],
    [],
    {
      full: [
        { source: 'xiaoxiao', xiaoxiaoStoreId: 'xx-unk', name: '晓晓未知距离店', distanceMeters: null, minPay: 20, rebate: 12, inventory: 2, inventoryState: 'reported_remaining', condition: '无需反馈' },
        { source: 'waimai', waimaiStoreId: 'wm-far', name: '歪麦超距远店', distanceMeters: 4500, minPay: 20, rebate: 12, inventory: 2, inventoryState: 'reported_remaining', condition: '无需品鉴意见' },
      ],
      ratio: [
        { source: 'waimai', waimaiStoreId: 'wm-unk', name: '歪麦未知距离店', distanceMeters: null, ratioPercent: 20, maxCashback: 8, inventory: 2, inventoryState: 'reported_remaining', condition: '无需品鉴意见' },
      ],
    },
    { location: loc, searchRadiusMeters: 3000 },
  );
  assert.ok(result.fullStores.some(s => s.name === '小蚕近店'));
  assert.equal(result.fullStores.some(s => s.name === '小蚕未知距离店'), false);
  assert.ok(result.fullStores.some(s => s.name === '晓晓未知距离店'), '单点晓晓缺距离不应被限距误杀');
  assert.equal(result.fullStores.some(s => s.name === '歪麦超距远店'), false, '明确超 3km 的歪麦门店仍应过滤');
  assert.ok(result.ratioStores.some(s => s.name === '歪麦未知距离店'), '单点歪麦缺距离不应被限距误杀');
});

test('三渠道并发采集与 AbortSignal 中途取消（歪麦零请求中止不锁 45 分钟冷却）', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });

  // 1) 验证三渠道并发执行（同时在途数 >= 2）
  let inFlight = 0, maxConcurrent = 0;
  const delayFetch = async (url, opts) => {
    inFlight++;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    await new Promise(r => setTimeout(r, 30));
    inFlight--;
    if (String(url).includes('xiaocantech')) {
      return Response.json(opts.headers.methodname === 'FusionService.GetFeedPromotions' ? { feed_items: [], has_more: false } : { poi_list: [], page_pv_id: '' });
    }
    if (String(url).includes('xiaoxiaoyouxuan')) return Response.json({ code: 200, data: {} });
    if (String(url).includes('newServiceConfig')) return Response.json({ code: 0 });
    return Response.json({ code: 200, data: { data: [], scrollPageData: null } });
  };
  globalThis.fetch = delayFetch;
  await collectAll(10, {
    location: loc,
    tokens: { xiaoxiao: 'xx-tok', waimai: 'wm-tok' },
    hasXiaoxiaoToken: true,
    hasWaimaiToken: true,
    fetchFn: delayFetch,
    log: () => {},
    pause: async () => {},
  });
  assert.ok(maxConcurrent >= 2, `期望三渠道并发执行，实测最大并发 ${maxConcurrent}`);

  // 2) 晓晓与歪麦支持 AbortSignal 中断：歪麦尚未发门店列表请求时中止不锁 45 分钟冷却
  const acXx = new AbortController();
  acXx.abort();
  const xxAborted = await queryXiaoxiao({ location: loc, token: 'xx-tok', signal: acXx.signal, fetchFn: async () => { throw Error('should not fetch'); } });
  assert.equal(xxAborted.pagination.stopReason, 'user_stopped');
  assert.deepEqual(xxAborted.errors, []);

  resetWaimaiKeyState();
  const acWm = new AbortController();
  const prevCache = { nextAllowedAt: 0, full: [], ratio: [] };
  const wmAborted = await queryWaimai({
    location: loc,
    locationKey: 'k1',
    token: 'wm-tok',
    cache: prevCache,
    signal: acWm.signal,
    fetchFn: async url => {
      if (String(url).includes('newServiceConfig')) {
        acWm.abort();
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      throw Error('should not request shop list after abort');
    },
  });
  assert.equal(wmAborted.pagination.stopReason, 'user_stopped');
  assert.deepEqual(wmAborted.errors, []);
  assert.equal(wmAborted.nextCache, prevCache, '歪麦零门店请求中止不应触发 45 分钟冷却');
});

test('歪麦缺失 city 时按 adcode 从 cities.json 反查城市名，不再一律回退长沙市', async () => {
  resetWaimaiKeyState();
  let capturedCityHeader = '';
  await queryWaimai({
    location: { label: '无城市名位置', lat: 34.23, lng: 108.88, adcode: 610113 },
    locationKey: 'no-city',
    token: 'wm-tok',
    pause: async () => {},
    fetchFn: async (url, opts) => {
      if (String(url).includes('newServiceConfig')) return Response.json({ code: 0 });
      capturedCityHeader = decodeURIComponent(opts.headers.city || '');
      return Response.json({ code: 200, data: { data: [], scrollPageData: null } });
    },
  });
  assert.equal(capturedCityHeader, '西安市');
});

test('前端交互：禁 localStorage 存常用仍可用、免评包含晓晓无需反馈、切 Tab 保搜索词、智能跳转与桌面回顶部', async () => {
  const report = {
    source: 'live', channel: 'multi', status: 'sample_overlap',
    generatedAt: '2026-12-29T01:00:00.000Z', notes: [], errors: [],
    counts: { fullStores: 2, ratioStores: 2, confirmed: 2, candidatePairs: 0 },
    matches: [
      {
        confirmed: true, basis: '相同美团门店 ID', combinations: ['xiaoxiao×xiaoxiao'],
        full: { name: '晓晓免评奶茶', distanceMeters: 500, activities: [{ source: 'xiaoxiao', minPay: 20, rebate: 12, inventory: 3, inventoryState: 'reported_remaining', condition: '无需反馈' }] },
        ratio: { name: '晓晓免评奶茶', distanceMeters: 500, activities: [{ source: 'xiaoxiao', ratioPercent: 20, maxCashback: 6, inventory: 3, inventoryState: 'reported_remaining', condition: '无需反馈' }] },
      },
      {
        confirmed: true, basis: '相同美团门店 ID', combinations: ['xiaochan×waimai'],
        full: { name: '小蚕歪麦咖啡', distanceMeters: 600, activities: [{ source: 'xiaochan', minPay: 25, rebate: 10, inventory: 2, inventoryState: 'reported_remaining', condition: '图文评价' }] },
        ratio: { name: '小蚕歪麦咖啡', distanceMeters: 600, activities: [{ source: 'waimai', ratioPercent: 25, maxCashback: 8, inventory: 2, inventoryState: 'reported_remaining', condition: '无需品鉴意见' }] },
      },
    ],
    candidates: [],
    fullStores: [
      { name: '晓晓免评奶茶', distanceMeters: 500, activities: [{ source: 'xiaoxiao', minPay: 20, rebate: 12, inventory: 3, inventoryState: 'reported_remaining', condition: '无需反馈' }] },
    ],
    ratioStores: [
      { name: '小蚕歪麦咖啡', distanceMeters: 600, activities: [{ source: 'waimai', ratioPercent: 25, maxCashback: 8, inventory: 2, inventoryState: 'reported_remaining', condition: '无需品鉴意见' }] },
    ],
  };

  let saved = { version: 1, location: loc, snapshot: { report, attempt: null } };
  const elements = new Map();
  class Element {
    constructor(id = '') {
      this.id = id; this.hidden = false; this.disabled = false; this.checked = false;
      this._value = ''; this.textContent = ''; this.innerHTML = ''; this.className = '';
      this.children = []; this.events = {}; this.attributes = {}; this.dataset = {};
      this.firstChild = { textContent: '' }; this.open = false; this.scrollTop = 0;
    }
    get value() { return this._value; }
    set value(v) { this._value = v == null ? '' : String(v); }
    addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
    setAttribute(k, v) { this.attributes[k] = v; }
    querySelector(s) { return element(this.id + ':' + s); }
    replaceChildren(...v) { this.children = v; }
    append(...v) { this.children.push(...v); }
    scrollTo(opts) { this.scrollTop = opts?.top ?? 0; this._scrolledTo = opts; }
    focus() {}
    async fire(type, ev = {}) {
      for (const fn of this.events[type] ?? []) await fn({ target: this, currentTarget: this, preventDefault() {}, ...ev });
      if (this['on' + type]) await this['on' + type]({ target: this, currentTarget: this, preventDefault() {}, ...ev });
    }
    async click() { if (!this.disabled) await this.fire('click'); }
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const tabButtons = ['overlap', 'full', 'ratio'].map(t => { const b = new Element('tab-' + t); b.dataset.tab = t; return b; });
  const scrollRoot = new Element('dw-scroll-root');
  const winListeners = {};
  element('pages').value = '20';
  const form = element('location-form');
  form.hidden = true;
  form.elements = Object.fromEntries(['label', 'lat', 'lng', 'adcode', 'city', 'coordinateSystem'].map(k => [k, new Element(k)]));
  let scrollRootMounted = false;
  const document = {
    getElementById: element,
    querySelector: s => s === '.dw-scroll-root' ? (scrollRootMounted ? scrollRoot : null) : element(s),
    querySelectorAll: s => s === '[data-tab]' ? tabButtons : [],
    createElement: () => new Element(),
    documentElement: { dataset: {}, scrollTop: 0 },
  };
  const mobileApp = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => 'ui-131', codeVersion: 'test', cooldownMs: 0,
    collect: async () => ({ source: 'live', full: [], ratio: [], errors: [], coverage: [] }),
  });
  const openedWechat = [];
  mobileApp.openWechat = async payload => { openedWechat.push(payload); };

  // 模拟 Android WebView 彻底禁用 localStorage（全部抛 SecurityError）
  const brokenLocalStorage = {
    getItem() { throw new Error('SecurityError: DOM Storage disabled'); },
    setItem() { throw new Error('SecurityError: DOM Storage disabled'); },
  };
  const context = vm.createContext({
    document, mobileApp, localStorage: brokenLocalStorage,
    calculate, bestCombination, overlapTimeRange, Date, structuredClone,
    setInterval: () => 0, setTimeout, clearTimeout,
    addEventListener: (type, fn) => { (winListeners[type] ??= []).push(fn); },
    FormData: class { constructor(v) { this.v = v; } [Symbol.iterator]() { return [][Symbol.iterator](); } },
  });
  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  vm.runInContext(source.split('\n').filter(l => !l.startsWith('import ')).join('\n'), context);
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
  await flush();

  // 1) 即使 localStorage 全禁，点击「存常用」仍立刻渲染并落盘到 state.json
  element('search').value = '奶茶';
  await element('search').fire('input');
  await element('save-search').click();
  await flush();
  assert.equal(element('saved-searches').hidden, false);
  assert.equal(element('saved-search-list').children.length, 1);
  assert.deepEqual(saved.prefs.savedSearches, ['奶茶']);

  // 2) 切 Tab 保留搜索词，且非重合 Tab 隐藏「只看 0 元/倒赚」
  assert.equal(element('only-profit-wrap').hidden, false);
  await tabButtons[1].fire('click');
  assert.equal(element('search').value, '奶茶', '切换 Tab 不应清空搜索词');
  assert.equal(element('only-profit-wrap').hidden, true, '非重合 Tab 应隐藏「只看 0 元/倒赚」');
  await tabButtons[0].fire('click');
  assert.equal(element('only-profit-wrap').hidden, false);

  // 3) 「只看免评价」正确保留晓晓的「无需反馈」活动
  element('search').value = '';
  element('only-no-review').checked = true;
  await element('only-no-review').fire('change');
  const html = element('result-list').innerHTML;
  assert.match(html, /晓晓免评奶茶/, '晓晓「无需反馈」应通过免评价筛选');
  assert.ok(!html.includes('小蚕歪麦咖啡'));
  // 晓晓独占店只渲染「去微信」，不误渲染「去小蚕」
  assert.match(html, /class="open-wechat"/);
  assert.doesNotMatch(html, /class="open-xiaochan"/);

  // 点击「去微信」按钮触发原生桥接
  const wxBtn = new Element('wx-btn');
  wxBtn.dataset.openWechatName = '晓晓免评奶茶';
  wxBtn.closest = sel => sel === '.open-wechat' ? wxBtn : null;
  await element('result-list').fire('click', { target: wxBtn });
  assert.deepEqual(structuredClone(openedWechat), [{ name: '晓晓免评奶茶' }]);

  // 4) 桌面小组件 .dw-scroll-root 挂载后通过 dw-scroll-root-ready 事件驱动回顶部按钮
  scrollRootMounted = true;
  for (const fn of winListeners['dw-scroll-root-ready'] ?? []) fn();
  assert.equal(element('back-to-top').hidden, true);
  scrollRoot.scrollTop = 500;
  await scrollRoot.fire('scroll');
  assert.equal(element('back-to-top').hidden, false);
  await element('back-to-top').click();
  assert.equal(scrollRoot.scrollTop, 0);
});

test('原生与桌面小组件静态契约：缓存、取消请求、屏幕常亮、去微信、暗色上下文、便携自启与多屏适配', async () => {
  const read = rel => fs.readFile(new URL('../' + rel, import.meta.url), 'utf8');
  const [phoneStore, upstream, mainJava, updateMgr, manifest, styles, desktopMain, desktopPreload, netPolicy] = await Promise.all([
    read('android/app/src/main/java/local/waimai/assistant/PhoneStore.java'),
    read('android/app/src/main/java/local/waimai/assistant/Upstream.java'),
    read('android/app/src/main/java/local/waimai/assistant/MainActivity.java'),
    read('android/app/src/main/java/local/waimai/assistant/UpdateManager.java'),
    read('android/app/src/main/AndroidManifest.xml'),
    read('android/app/src/main/res/values/styles.xml'),
    read('desktop/main.mjs'),
    read('desktop/preload.cjs'),
    read('android/app/src/main/java/local/waimai/assistant/NetworkPolicy.java'),
  ]);
  assert.match(phoneStore, /cachedPublicConfig/);
  assert.match(upstream, /static void cancel\(String requestId\)/);
  assert.match(upstream, /activeRequests/);
  assert.match(mainJava, /Executors\.newFixedThreadPool\(3\)/);
  assert.match(mainJava, /public void cancelHttp\(String id\)/);
  assert.match(mainJava, /public void setKeepScreenOn\(boolean on\)/);
  assert.match(mainJava, /FLAG_KEEP_SCREEN_ON/);
  assert.match(mainJava, /operation\.equals\("openWechat"\)/);
  assert.match(mainJava, /com\.tencent\.mm/);
  assert.match(mainJava, /FUSED_PROVIDER/);
  assert.match(mainJava, /themedDialog\(\)/);
  assert.match(mainJava, /builder\.getContext\(\)/);
  assert.match(mainJava, /再按一次返回桌面/);
  assert.match(updateMgr, /cleanupStaleApk/);
  assert.match(updateMgr, /default void progress\(/);
  assert.match(manifest, /com\.tencent\.mm/);
  assert.match(styles, /#0884DD/);
  assert.match(styles, /#F6F8FB/);
  assert.match(desktopMain, /PORTABLE_EXECUTABLE_FILE/);
  assert.match(desktopMain, /getDisplayMatching/);
  assert.match(desktopMain, /getDisplayNearestPoint/);
  assert.match(desktopPreload, /dw-scroll-root-ready/);
  assert.match(desktopPreload, /getElementById\('back-to-top'\)/);
  assert.match(netPolicy, /SilkwormRcsService\.MeituanShangjinGetPoiList/);
  assert.doesNotMatch(netPolicy, /FusionService\.GetMeiTuanPromotions/);
});
