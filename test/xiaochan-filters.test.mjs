import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { queryLive, normalizeXiaochanFilters } from '../core.mjs';
import { createApp } from '../server.mjs';
import { createMobileApp } from '../android/mobile/api-engine.mjs';
import { diagnosticSummary } from '../diagnostic-core.mjs';
import { calculate, bestCombination } from '../web/calculator.mjs';

const loc = { label: '测试坐标', lat: 34.2, lng: 108.9, adcode: 610113, city: '西安市' };

test('小蚕筛选规范化：默认值、去重及严格校验非法参数', () => {
  assert.deepEqual(normalizeXiaochanFilters(), { onlyGrabbableNow: false, subCategories: [] });
  assert.deepEqual(normalizeXiaochanFilters({ onlyGrabbableNow: true, subCategories: [10, 4, 10, 3] }, { strict: true }), {
    onlyGrabbableNow: true,
    subCategories: [10, 4, 3],
  });
  assert.throws(() => normalizeXiaochanFilters('bad', { strict: true }), /格式无效/);
  assert.throws(() => normalizeXiaochanFilters({ onlyGrabbableNow: 'yes' }, { strict: true }), /布尔值/);
  assert.throws(() => normalizeXiaochanFilters({ subCategories: '10' }, { strict: true }), /数组/);
  assert.throws(() => normalizeXiaochanFilters({ subCategories: [999] }, { strict: true }), /小吃（4）、饮品（10）和面包甜点（3）/);
  assert.deepEqual(normalizeXiaochanFilters({ onlyGrabbableNow: 'yes', subCategories: [10, 999] }), {
    onlyGrabbableNow: false,
    subCategories: [10],
  });
});

test('小蚕核心采集：仅满返请求透传 quick_filters 与 store_sub_categories，比例返不受影响', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async (_url, opts) => {
    const method = opts.headers.methodname;
    const body = JSON.parse(opts.body);
    calls.push({ method, body });
    if (method === 'FusionService.GetFeedPromotions') {
      return Response.json({
        feed_items: [{ source: 1, store_platform: 1, store: { id: 'f1', name: '测试饮品店' }, promotion_id: 'p1', order_money: 2000, user_rebate: 1000, left_number: 5 }],
        has_more: false,
      });
    }
    return Response.json({
      poi_list: [{ name: '测试饮品店', wm_poi_id: 'r1', plan_activity_info_list: [{ ratio: 600, max_commission: 1000, inventory: 2 }] }],
      page_pv_id: '',
    });
  };

  // 默认不开启筛选：不传 quick_filters 与 store_sub_categories
  await queryLive(1, { location: loc, log: () => {}, pause: async () => {} });
  const defaultFull = calls.find(c => c.method === 'FusionService.GetFeedPromotions').body;
  assert.equal('quick_filters' in defaultFull, false);
  assert.equal('store_sub_categories' in defaultFull, false);

  // 开启「仅拉此刻可抢」+ 饮品/面包甜点
  calls.length = 0;
  const res = await queryLive(1, {
    location: loc,
    log: () => {},
    pause: async () => {},
    xiaochanFilters: { onlyGrabbableNow: true, subCategories: [10, 3] },
  });
  const fullBody = calls.find(c => c.method === 'FusionService.GetFeedPromotions').body;
  const ratioBody = calls.find(c => c.method === 'SilkwormRcsService.MeituanShangjinGetPoiList').body;
  assert.deepEqual(fullBody.quick_filters, [1]);
  assert.deepEqual(fullBody.store_sub_categories, [10, 3]);
  assert.equal('quick_filters' in ratioBody, false);
  assert.equal('store_sub_categories' in ratioBody, false);
  assert.deepEqual(res.pagination.full.xiaochanFilters, { onlyGrabbableNow: true, subCategories: [10, 3] });
  assert.match(res.pagination.full.categoryFilter, /store_sub_categories:\[10,3\]/);
  assert.match(res.pagination.full.categoryFilter, /quick_filters:\[1\]/);
  assert.ok(res.coverage.some(line => line.includes('仅拉此刻可抢') && line.includes('饮品、面包甜点')));
});

test('桌面端与手机端接口：校验并透传 xiaochanFilters，记录上下文与脱敏诊断', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'waimai-xc-filters-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let deskReceived = null;
  const server = await createApp({
    dataDir: dir,
    cooldownMs: 0,
    collect: async (_pages, opts) => {
      deskReceived = opts.xiaochanFilters;
      return { source: 'live', full: [], ratio: [], errors: [], coverage: [] };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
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
  st = (await post('/api/location', loc, st.csrfToken)).data;

  // 非法品类返回 400
  const bad = await post('/api/query', { pages: 10, locationKey: st.locationKey, xiaochanFilters: { subCategories: [77] } }, st.csrfToken);
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /品类筛选/);

  // 合法筛选透传并写入上下文和诊断
  const ok = await post('/api/query', { pages: 10, locationKey: st.locationKey, xiaochanFilters: { onlyGrabbableNow: true, subCategories: [4, 10] } }, st.csrfToken);
  assert.equal(ok.status, 202);
  for (let i = 0; i < 100 && (await get('/api/state')).busy; i++) await new Promise(r => setTimeout(r, 5));
  st = await get('/api/state');
  assert.deepEqual(deskReceived, { onlyGrabbableNow: true, subCategories: [4, 10] });
  assert.deepEqual(st.report.context.xiaochanFilters, { onlyGrabbableNow: true, subCategories: [4, 10] });
  const diag = await get('/api/diagnostics');
  assert.deepEqual(diag.xiaochanFilters, { onlyGrabbableNow: true, subCategories: [4, 10] });

  // 手机端同样校验、透传并记录诊断
  let saved = {};
  let mobileReceived = null;
  const mobile = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => crypto.randomUUID(),
    codeVersion: 'test',
    cooldownMs: 0,
    collect: async (_pages, opts) => {
      mobileReceived = opts.xiaochanFilters;
      return { source: 'live', full: [], ratio: [], errors: [], coverage: [] };
    },
  });
  const mState = await mobile.request('/api/location', loc);
  await assert.rejects(mobile.request('/api/query', { pages: 10, locationKey: mState.locationKey, xiaochanFilters: { onlyGrabbableNow: 1 } }), /布尔值/);
  await mobile.request('/api/query', { pages: 10, locationKey: mState.locationKey, xiaochanFilters: { onlyGrabbableNow: true, subCategories: [3] } });
  for (let i = 0; i < 100 && (await mobile.request('/api/state')).busy; i++) await new Promise(r => setTimeout(r, 5));
  const mDone = await mobile.request('/api/state');
  assert.deepEqual(mobileReceived, { onlyGrabbableNow: true, subCategories: [3] });
  assert.deepEqual(mDone.report.context.xiaochanFilters, { onlyGrabbableNow: true, subCategories: [3] });
  assert.deepEqual((await mobile.request('/api/diagnostics')).xiaochanFilters, { onlyGrabbableNow: true, subCategories: [3] });

  // 诊断清洗只允许白名单字段
  assert.deepEqual(diagnosticSummary({ xiaochanFilters: { onlyGrabbableNow: true, subCategories: [10, 999, 'x'], secret: 'no' } }).xiaochanFilters, {
    onlyGrabbableNow: true,
    subCategories: [10],
  });
});

test('前端交互与双端模板：勾选此刻可抢与品类标签、恢复默认、查询透传与范围提示', async () => {
  const html = await fs.readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const mobileCss = await fs.readFile(new URL('../android/mobile/mobile.css', import.meta.url), 'utf8');
  assert.match(html, /id="xc-only-grabbable"/);
  assert.match(html, /data-xc-category="4"/);
  assert.match(html, /data-xc-category="10"/);
  assert.match(html, /data-xc-category="3"/);
  assert.match(html, /id="reset-xiaochan-filters"/);
  assert.match(mobileCss, /\.filter-chip/);

  const elements = new Map();
  class Element {
    constructor(id = '') {
      this.id = id; this.hidden = false; this.disabled = false; this.checked = false;
      this.value = ''; this.textContent = ''; this.innerHTML = ''; this.className = '';
      this.children = []; this.events = {}; this.attributes = {}; this.dataset = {};
      this.firstChild = { textContent: '' }; this.open = false;
    }
    addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
    setAttribute(k, v) { this.attributes[k] = v; }
    querySelector(s) { return element(this.id + ':' + s); }
    replaceChildren(...v) { this.children = v; }
    append(...v) { this.children.push(...v); }
    focus() {}
    async fire(type, ev = {}) {
      for (const fn of this.events[type] ?? []) await fn({ target: this, currentTarget: this, preventDefault() {}, ...ev });
      if (this['on' + type]) await this['on' + type]({ target: this, currentTarget: this, preventDefault() {}, ...ev });
    }
    async click() { if (!this.disabled) await this.fire('click'); }
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  element('pages').value = '10';
  const catButtons = [4, 10, 3].map(id => {
    const b = element(`cat-${id}`);
    b.dataset = { xcCategory: String(id) };
    return b;
  });
  const form = element('location-form');
  form.hidden = true;
  form.elements = Object.fromEntries(['label', 'lat', 'lng', 'adcode', 'city', 'coordinateSystem'].map(k => [k, new Element(k)]));
  const document = {
    getElementById: element,
    querySelector: s => element(s),
    querySelectorAll: s => (s === '[data-xc-category]' ? catButtons : []),
    createElement: () => new Element(),
    addEventListener() {},
  };

  let saved = { version: 1, location: loc };
  let receivedFilters = null;
  const mobile = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => 'q-filter-ui',
    codeVersion: 'test',
    cooldownMs: 0,
    collect: async (_pages, opts) => {
      receivedFilters = opts.xiaochanFilters;
      return { source: 'live', full: [], ratio: [], errors: [], coverage: [] };
    },
  });

  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  const context = vm.createContext({
    document,
    mobileApp: mobile,
    calculate,
    bestCombination,
    Date,
    structuredClone,
    setInterval: () => 0,
    setTimeout,
    clearTimeout,
    FormData: class { constructor(v) { this.v = v; } [Symbol.iterator]() { return [][Symbol.iterator](); } },
  });
  vm.runInContext(source.split('\n').filter(l => !l.startsWith('import ')).join('\n'), context);
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
  await flush();

  // 初始状态：默认全部，重置按钮隐藏
  assert.equal(element('xiaochan-filter-badge').textContent, '默认全部');
  assert.equal(element('reset-xiaochan-filters').hidden, true);

  // 勾选此刻可抢 + 点击饮品和面包甜点
  element('xc-only-grabbable').checked = true;
  await element('xc-only-grabbable').fire('change');
  await catButtons[1].click(); // 10 饮品
  await catButtons[2].click(); // 3 面包甜点
  assert.equal(element('reset-xiaochan-filters').hidden, false);
  assert.match(element('xiaochan-filter-badge').textContent, /已选 3 项.*此刻可抢.*饮品.*面包甜点/);
  assert.equal(catButtons[1].attributes['aria-pressed'], 'true');

  // 发起查询并核对透传参数与结果范围提示
  await element('query').click();
  await flush();
  await new Promise(r => setTimeout(r, 30));
  await element('retry-connect').click();
  await flush();
  assert.deepEqual(receivedFilters, { onlyGrabbableNow: true, subCategories: [10, 3] });
  assert.match(element('scope-summary').textContent, /已启用小蚕上游筛选/);
  assert.match(element('scope-detail').textContent, /仅拉此刻可抢.*品类：饮品、面包甜点/);

  // 点击恢复默认清空勾选
  await element('reset-xiaochan-filters').click();
  assert.equal(element('xc-only-grabbable').checked, false);
  assert.equal(catButtons[1].attributes['aria-pressed'], 'false');
  assert.equal(element('xiaochan-filter-badge').textContent, '默认全部');
  assert.equal(element('reset-xiaochan-filters').hidden, true);
});
