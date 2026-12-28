import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createApp } from '../server.mjs';
import { createMobileApp } from '../android/mobile/api-engine.mjs';
import { MAX_RECENT_LOCATIONS, normalizeRecentLocations, upsertRecentLocations } from '../location.mjs';
import { calculate, bestCombination } from '../web/calculator.mjs';

const makeLoc = (n, extra = {}) => ({
  label: `合成地址 ${n}`,
  lat: Number((30 + n * 0.01).toFixed(6)),
  lng: Number((110 + n * 0.01).toFixed(6)),
  adcode: 110101,
  city: '北京市',
  ...extra,
});

async function startDesktop(dataDir, opts = {}) {
  const server = await createApp({ dataDir, cooldownMs: 0, ...opts });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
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
  return { server, base, get, post, close: () => new Promise(resolve => server.close(resolve)) };
}

test('地址缓存纯函数：去重、置顶、最多保留 8 条并过滤脏数据', () => {
  let list = [];
  for (let i = 1; i <= 10; i++) list = upsertRecentLocations(list, makeLoc(i));
  assert.equal(list.length, MAX_RECENT_LOCATIONS);
  assert.equal(list[0].label, '合成地址 10');
  assert.equal(list[7].label, '合成地址 3');

  // 相同坐标+区划更新名称并置顶，不重复占用配额
  list = upsertRecentLocations(list, { ...makeLoc(5), label: '重命名后的地址 5' });
  assert.equal(list.length, MAX_RECENT_LOCATIONS);
  assert.equal(list[0].label, '重命名后的地址 5');
  assert.equal(list.filter(x => x.lat === makeLoc(5).lat).length, 1);

  // 旧配置缺少 recentLocations 时从当前 location 初始化；显式空数组时不回填
  assert.equal(normalizeRecentLocations(undefined, makeLoc(1)).length, 1);
  assert.equal(normalizeRecentLocations([], makeLoc(1)).length, 0);
  assert.equal(normalizeRecentLocations([null, { label: '', lat: 999 }, makeLoc(2)]).length, 1);
});

test('桌面端：保存地址自动缓存最多 8 条、去重置顶、重启恢复，删除不影响当前位置', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'waimai-recent-desk-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // 预置旧版单地址 settings.json，验证升级兼容
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify({ location: makeLoc(0) }));
  let app = await startDesktop(dir);
  t.after(() => app.close());

  let state = await app.get('/api/state');
  assert.equal(state.recentLocations.length, 1);
  assert.equal(state.recentLocations[0].label, '合成地址 0');
  assert.equal(state.recentLocations[0].locationKey, state.locationKey);

  for (let i = 1; i <= 9; i++) {
    const res = await app.post('/api/location', makeLoc(i), state.csrfToken);
    assert.equal(res.status, 200);
    state = res.data;
  }
  assert.equal(state.recentLocations.length, 8);
  assert.equal(state.recentLocations[0].label, '合成地址 9');
  assert.equal(state.recentLocations[7].label, '合成地址 2');

  // 删除当前位置对应的最近标签：列表移除，但当前生效 location 保持不变
  const activeKey = state.locationKey;
  const del = await app.post('/api/location-recent-delete', { locationKey: activeKey }, state.csrfToken);
  assert.equal(del.status, 200);
  assert.equal(del.data.location.label, '合成地址 9');
  assert.equal(del.data.recentLocations.length, 7);
  assert.ok(!del.data.recentLocations.some(x => x.locationKey === activeKey));

  // 非法参数返回 400
  const bad = await app.post('/api/location-recent-delete', { locationKey: '' }, state.csrfToken);
  assert.equal(bad.status, 400);

  // 重启后保持删除结果
  await app.close();
  app = await startDesktop(dir);
  const restored = await app.get('/api/state');
  assert.equal(restored.location.label, '合成地址 9');
  assert.equal(restored.recentLocations.length, 7);
});

test('手机端：手选与一键定位均入缓存、删除正常且写盘失败原子回滚', async () => {
  let saved = { version: 1, location: makeLoc(0) };
  let failWrite = false;
  const gps = { lat: 39.908823, lng: 116.39747, address: '北京市测试路' };
  const gpsCandidate = { label: '测试候选', lat: 39.9103, lng: 116.4038, adcode: 110101, city: '北京市' };
  const deps = {
    storage: {
      read: () => structuredClone(saved),
      write: value => {
        if (failWrite) throw Error('disk full');
        saved = structuredClone(value);
      },
    },
    uuid: () => crypto.randomUUID(),
    codeVersion: 'test',
    cooldownMs: 0,
    search: async () => [gpsCandidate],
    collect: async () => ({ source: 'live', full: [], ratio: [], errors: [], coverage: [] }),
  };

  const app = createMobileApp(deps);
  let state = await app.request('/api/state');
  assert.equal(state.recentLocations.length, 1);
  assert.equal(state.recentLocations[0].label, '合成地址 0');

  // 定位成功自动入缓存并置顶
  await app.request('/api/location-current', gps);
  state = await app.request('/api/state');
  assert.equal(state.recentLocations.length, 2);
  assert.match(state.recentLocations[0].label, /当前位置/);

  // 超过 8 条按上限裁剪
  for (let i = 1; i <= 8; i++) state = await app.request('/api/location', makeLoc(i));
  assert.equal(state.recentLocations.length, 8);
  assert.equal(state.recentLocations[0].label, '合成地址 8');

  // 写盘失败时删除操作原子回滚
  failWrite = true;
  await assert.rejects(app.request('/api/location-recent-delete', { locationKey: state.recentLocations[0].locationKey }), /disk full/);
  assert.equal((await app.request('/api/state')).recentLocations.length, 8);

  // 正常删除并重启恢复
  failWrite = false;
  const removedKey = state.recentLocations[1].locationKey;
  state = await app.request('/api/location-recent-delete', { locationKey: removedKey });
  assert.equal(state.recentLocations.length, 7);
  assert.ok(!state.recentLocations.some(x => x.locationKey === removedKey));

  const restarted = createMobileApp(deps);
  const restored = await restarted.request('/api/state');
  assert.equal(restored.recentLocations.length, 7);
  assert.equal(restored.location.label, '合成地址 8');
});

async function createUiHarness(stored = {}) {
  let saved = structuredClone(stored), queries = 0, scrollTop = 0, scrolledTo = null;
  const elements = new Map();
  class Element {
    constructor(id = '') {
      this.id = id; this.hidden = false; this.disabled = false; this.checked = false;
      this._value = ''; this.textContent = ''; this.innerHTML = ''; this.className = '';
      this.children = []; this.events = {}; this.attributes = {}; this.dataset = {};
      this.firstChild = { textContent: '' }; this.open = false;
    }
    get value() { return this._value; }
    set value(v) { this._value = v == null ? '' : String(v); }
    addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
    setAttribute(key, value) { this.attributes[key] = value; }
    querySelector(selector) { return element(this.id + ':' + selector); }
    replaceChildren(...values) { this.children = values; }
    append(...values) { this.children.push(...values); }
    focus() {}
    async fire(type, event = {}) {
      for (const fn of this.events[type] ?? []) await fn({ target: this, currentTarget: this, preventDefault() {}, ...event });
      if (this['on' + type]) await this['on' + type]({ target: this, currentTarget: this, preventDefault() {}, ...event });
    }
    async click() { if (!this.disabled) await this.fire('click'); }
  }
  function element(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
  element('pages').value = '20';
  const form = element('location-form');
  form.hidden = true;
  form.elements = Object.fromEntries(['label', 'lat', 'lng', 'adcode', 'city', 'coordinateSystem'].map(k => [k, new Element(k)]));
  const listeners = {};
  const document = {
    getElementById: element,
    querySelector: s => element(s),
    querySelectorAll: () => [],
    createElement: () => new Element(),
    documentElement: { get scrollTop() { return scrollTop; } },
  };
  const storage = { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } };
  const mobileApp = createMobileApp({
    storage, uuid: () => 'ui-test', codeVersion: 'test', cooldownMs: 0,
    search: async () => [],
    collect: async () => { queries++; return { source: 'live', full: [], ratio: [], errors: [], coverage: [] }; },
  });
  const context = vm.createContext({
    document, mobileApp, calculate, bestCombination, Date, structuredClone,
    setInterval: () => {}, setTimeout, clearTimeout,
    get scrollY() { return scrollTop; },
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
    scrollTo: opts => { scrolledTo = opts; scrollTop = opts?.top ?? 0; },
    FormData: class { constructor(v) { this.v = v; } [Symbol.iterator]() { return Object.entries(this.v.elements).map(([k, v]) => [k, v.value])[Symbol.iterator](); } },
  });
  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  vm.runInContext(source.split('\n').filter(line => !line.startsWith('import ')).join('\n'), context);
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
  await flush();
  return {
    element, flush,
    state: () => mobileApp.request('/api/state'),
    queries: () => queries,
    scroll: y => { scrollTop = y; for (const fn of listeners.scroll ?? []) fn(); },
    scrolledTo: () => scrolledTo,
  };
}

test('前端交互：最近地址快捷切换不触发查询，支持单条删除', async () => {
  const a = makeLoc(1), b = makeLoc(2);
  const ui = await createUiHarness({ version: 1, location: a, recentLocations: [a, b] });
  assert.equal(ui.element('recent-locations').hidden, false);
  const chips = ui.element('recent-location-list').children;
  assert.equal(chips.length, 2);
  assert.equal(chips[0].className, 'recent-chip is-active');

  // 点击第二个地址快捷切换，不触发查询
  await chips[1].children[0].click();
  await ui.flush();
  assert.equal((await ui.state()).location.label, b.label);
  assert.equal(ui.queries(), 0);
  assert.match(ui.element('message').textContent, /已切换到/);

  // 删除第二个标签（原地址 1）
  const updatedChips = ui.element('recent-location-list').children;
  assert.equal(updatedChips[0].children[0].textContent, b.label);
  await updatedChips[1].children[1].click();
  await ui.flush();
  assert.equal((await ui.state()).recentLocations.length, 1);
  assert.equal(ui.element('recent-location-list').children.length, 1);
});

test('前端交互：本地「仅看有余量」只保留余量>0活动，不改动缓存且取消勾选可恢复', async () => {
  const report = {
    source: 'live', channel: 'xiaochan', status: 'sample_overlap',
    generatedAt: '2026-12-16T00:00:00.000Z', notes: [], errors: [],
    counts: { fullStores: 2, ratioStores: 2, confirmed: 2, candidatePairs: 0 },
    matches: [
      {
        confirmed: true, basis: '相同美团门店 ID', combinations: ['xiaochan×xiaochan'],
        full: { name: '有余量重合店', activities: [{ source: 'xiaochan', rebate: 10, minPay: 20, inventory: 3, inventoryState: 'reported_remaining', condition: '无需评价' }] },
        ratio: { name: '有余量重合店', activities: [{ source: 'xiaochan', ratioPercent: 8, maxCashback: 6, inventory: 5, inventoryState: 'reported_remaining', condition: '无需评价' }] },
      },
      {
        confirmed: true, basis: '相同美团门店 ID', combinations: ['xiaochan×xiaochan'],
        full: { name: '零库存重合店', activities: [{ source: 'xiaochan', rebate: 10, minPay: 20, inventory: 0, inventoryState: 'sold_out', condition: '无需评价' }] },
        ratio: { name: '零库存重合店', activities: [{ source: 'xiaochan', ratioPercent: 8, maxCashback: 6, inventory: null, inventoryState: 'unknown', condition: '无需评价' }] },
      },
    ],
    candidates: [],
    fullStores: [],
    ratioStores: [],
  };
  const ui = await createUiHarness({ version: 1, location: makeLoc(1), snapshot: { report, attempt: null } });
  assert.match(ui.element('result-list').innerHTML, /有余量重合店/);
  assert.match(ui.element('result-list').innerHTML, /零库存重合店/);
  assert.equal(ui.element('filter-status').hidden, true);

  ui.element('only-available').checked = true;
  await ui.element('only-available').fire('change');
  assert.match(ui.element('result-list').innerHTML, /有余量重合店/);
  assert.ok(!ui.element('result-list').innerHTML.includes('零库存重合店'));
  assert.equal(ui.element('filter-status').hidden, false);
  assert.match(ui.element('filter-status').textContent, /1 \/ 2 家/);
  assert.equal((await ui.state()).report.counts.confirmed, 2, '本地筛选不得修改缓存数据');
  assert.equal(ui.queries(), 0);

  // 搜索到只有零库存的店时，显示清晰的空筛选说明
  ui.element('search').value = '零库存';
  await ui.element('search').fire('input');
  assert.match(ui.element('result-list').innerHTML, /当前筛选下没有明确有余量的商家/);

  // 取消勾选恢复显示
  ui.element('only-available').checked = false;
  await ui.element('only-available').fire('change');
  assert.match(ui.element('result-list').innerHTML, /零库存重合店/);
  assert.equal(ui.element('filter-status').hidden, true);
});

test('前端交互：回到顶部按钮按滚动距离显隐并平滑滚动到顶部', async () => {
  const ui = await createUiHarness({ version: 1, location: makeLoc(1) });
  assert.equal(ui.element('back-to-top').hidden, true);
  ui.scroll(500);
  assert.equal(ui.element('back-to-top').hidden, false);
  await ui.element('back-to-top').click();
  assert.equal(ui.scrolledTo().top, 0);
  assert.equal(ui.scrolledTo().behavior, 'smooth');
  ui.scroll(0);
  assert.equal(ui.element('back-to-top').hidden, true);
});

test('前端交互：三个 Tab 门店卡片均带复制按钮，原样复制店名并显示已复制反馈', async () => {
  const fullName = '瑞幸咖啡（中关村店）';
  const ratioName = '喜茶（西直门&凯德店）';
  const report = {
    source: 'live', channel: 'xiaochan', status: 'sample_overlap',
    generatedAt: '2026-12-16T00:00:00.000Z', notes: [], errors: [],
    counts: { fullStores: 1, ratioStores: 1, confirmed: 1, candidatePairs: 0 },
    matches: [{
      confirmed: true, basis: '相同美团门店 ID', combinations: ['xiaochan×xiaochan'],
      full: { name: fullName, activities: [{ source: 'xiaochan', rebate: 10, minPay: 20, inventory: 3, inventoryState: 'reported_remaining', condition: '无需评价' }] },
      ratio: { name: fullName, activities: [{ source: 'xiaochan', ratioPercent: 8, maxCashback: 6, inventory: 5, inventoryState: 'reported_remaining', condition: '无需评价' }] },
    }],
    candidates: [],
    fullStores: [{ name: fullName, activities: [{ source: 'xiaochan', rebate: 10, minPay: 20, inventory: 3, inventoryState: 'reported_remaining', condition: '无需评价' }] }],
    ratioStores: [{ name: ratioName, activities: [{ source: 'xiaochan', ratioPercent: 8, maxCashback: 6, inventory: 5, inventoryState: 'reported_remaining', condition: '无需评价' }] }],
  };

  let copied = [], scheduledRestore = null, failCopy = false;
  const elements = new Map();
  class Element {
    constructor(id = '') {
      this.id = id; this.hidden = false; this.disabled = false; this.checked = false;
      this._value = ''; this.textContent = ''; this.innerHTML = ''; this.className = '';
      this.children = []; this.events = {}; this.attributes = {}; this.dataset = {};
      this.firstChild = { textContent: '' }; this.open = false;
    }
    get value() { return this._value; }
    set value(v) { this._value = v == null ? '' : String(v); }
    addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
    setAttribute(key, value) { this.attributes[key] = value; }
    querySelector(selector) { return element(this.id + ':' + selector); }
    replaceChildren(...values) { this.children = values; }
    append(...values) { this.children.push(...values); }
    focus() {}
    async fire(type, event = {}) {
      for (const fn of this.events[type] ?? []) await fn({ target: this, currentTarget: this, preventDefault() {}, ...event });
      if (this['on' + type]) await this['on' + type]({ target: this, currentTarget: this, preventDefault() {}, ...event });
    }
  }
  function element(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
  const tabButtons = ['overlap', 'full', 'ratio'].map(t => { const b = new Element('tab-' + t); b.dataset.tab = t; return b; });
  element('pages').value = '20';
  const form = element('location-form');
  form.hidden = true;
  form.elements = Object.fromEntries(['label', 'lat', 'lng', 'adcode', 'city', 'coordinateSystem'].map(k => [k, new Element(k)]));
  const document = {
    getElementById: element,
    querySelector: s => element(s),
    querySelectorAll: s => s === '[data-tab]' ? tabButtons : [],
    createElement: () => new Element(),
  };
  let saved = { version: 1, location: makeLoc(1), snapshot: { report, attempt: null } };
  const mobileApp = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => 'copy-test', codeVersion: 'test', cooldownMs: 0,
    search: async () => [], collect: async () => ({ source: 'live', full: [], ratio: [], errors: [], coverage: [] }),
  });
  mobileApp.copyText = async text => { if (failCopy) throw Error('原生剪贴板不可用'); copied.push(text); };

  const context = vm.createContext({
    document, mobileApp, calculate, bestCombination, Date, structuredClone,
    setInterval: () => {}, setTimeout: fn => { scheduledRestore = fn; return 1; }, clearTimeout: () => {},
    FormData: class { constructor(v) { this.v = v; } [Symbol.iterator]() { return Object.entries(this.v.elements).map(([k, v]) => [k, v.value])[Symbol.iterator](); } },
  });
  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  vm.runInContext(source.split('\n').filter(line => !line.startsWith('import ')).join('\n'), context);
  for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));

  // overlap / full / ratio 三个 Tab 均输出复制按钮与完整店名
  assert.match(element('result-list').innerHTML, /class="copy-store-name" data-copy-name="瑞幸咖啡（中关村店）"/);
  await tabButtons[1].fire('click');
  assert.match(element('result-list').innerHTML, /class="copy-store-name" data-copy-name="瑞幸咖啡（中关村店）"/);
  await tabButtons[2].fire('click');
  assert.match(element('result-list').innerHTML, /class="copy-store-name" data-copy-name="喜茶（西直门&amp;凯德店）"/);

  // 点击复制按钮：调用原生 copyText 并切换为「已复制」，超时后恢复
  const btn = new Element('copy-btn');
  btn.textContent = '复制店名';
  btn.className = 'copy-store-name';
  btn.dataset.copyName = ratioName;
  btn.closest = sel => sel === '.copy-store-name' ? btn : null;
  await element('result-list').fire('click', { target: btn });
  assert.deepEqual(copied, [ratioName]);
  assert.equal(btn.textContent, '已复制');
  assert.equal(btn.className, 'copy-store-name is-copied');
  scheduledRestore();
  assert.equal(btn.textContent, '复制店名');
  assert.equal(btn.className, 'copy-store-name');

  // 复制失败时给出明确提示
  failCopy = true;
  await element('result-list').fire('click', { target: btn });
  assert.match(element('message').textContent, /剪贴板不可用/);
  assert.equal(element('message').className, 'error');
});

test('安卓原生桥接：MainActivity 与 mobile-entry 已接入系统剪贴板复制', async () => {
  const java = await fs.readFile(new URL('../android/app/src/main/java/local/waimai/assistant/MainActivity.java', import.meta.url), 'utf8');
  const entry = await fs.readFile(new URL('../android/mobile/mobile-entry.mjs', import.meta.url), 'utf8');
  assert.match(java, /operation\.equals\("copy"\)/);
  assert.match(java, /ClipboardManager/);
  assert.match(java, /setPrimaryClip/);
  assert.match(entry, /copyText=text=>nativeCall\('copy',\{text\}\)/);
});

test('前端交互：仅手机端在三个 Tab 渲染去美团按钮，合并提取美团 ID 并调用原生跳转', async () => {
  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  const rowCode = source.slice(source.indexOf('const sourceName='), source.indexOf('function renderList()'));
  const desktopStore = { name: '桌面店', meituanPoiId: '123456', activities: [{ source: 'xiaochan', minPay: 20, rebate: 10, inventory: 5, condition: '无需评价' }] };
  const desktopHtml = vm.runInNewContext(rowCode + ';row(store,"full",null,0)', { store: desktopStore, esc: v => String(v ?? ''), money: v => String(v), calculatorMarkup: () => '' });
  assert.doesNotMatch(desktopHtml, /open-meituan/);

  const opened = [];
  let failOpen = false;
  const report = {
    source: 'live', status: 'ok', generatedAt: '2026-11-08T10:00:00.000Z',
    context: { queryId: 'q-open', locationLabel: '测试点', pages: 20 },
    notes: [],
    matches: [{
      confirmed: true, basis: '跨平台同名',
      full: { name: '霸王茶姬（软件园店）', meituanPoiId: null, activities: [{ source: 'waimai', minPay: 20, rebate: 18, inventory: 4, condition: '无需评价' }] },
      ratio: { name: '霸王茶姬（软件园店）', meituanPoiId: '987654321', activities: [{ source: 'xiaochan', ratioPercent: 20, maxCashback: 10, inventory: 8, condition: '无需评价' }] },
    }],
    candidates: [],
    fullStores: [{ name: '米村拌饭（高新店）', meituanPoiId: '11223344', activities: [{ source: 'xiaochan', minPay: 30, rebate: 15, inventory: 3, condition: '无需评价' }] }],
    ratioStores: [{ name: '瑞幸咖啡（西区店）', meituanPoiId: null, activities: [{ source: 'xiaoxiao', ratioPercent: 12, maxCashback: 6, inventory: 6, condition: '无需评价' }] }],
    counts: { confirmed: 1, candidatePairs: 0, fullStores: 1, ratioStores: 1 },
  };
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
    querySelector(selector) { return element(this.id + ':' + selector); }
    replaceChildren(...values) { this.children = values; }
    append(...values) { this.children.push(...values); }
    focus() {}
    async fire(type, event = {}) {
      for (const fn of this.events[type] ?? []) await fn({ target: this, currentTarget: this, preventDefault() {}, ...event });
      if (this['on' + type]) await this['on' + type]({ target: this, currentTarget: this, preventDefault() {}, ...event });
    }
  }
  function element(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
  const tabButtons = ['overlap', 'full', 'ratio'].map(t => { const b = new Element('tab-' + t); b.dataset.tab = t; return b; });
  element('pages').value = '20';
  const form = element('location-form');
  form.hidden = true;
  form.elements = Object.fromEntries(['label', 'lat', 'lng', 'adcode', 'city', 'coordinateSystem'].map(k => [k, new Element(k)]));
  const document = {
    getElementById: element,
    querySelector: s => element(s),
    querySelectorAll: s => s === '[data-tab]' ? tabButtons : [],
    createElement: () => new Element(),
  };
  let saved = { version: 1, location: makeLoc(1), snapshot: { report, attempt: null } };
  const mobileApp = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => 'open-test', codeVersion: 'test', cooldownMs: 0,
    search: async () => [], collect: async () => ({ source: 'live', full: [], ratio: [], errors: [], coverage: [] }),
  });
  mobileApp.openMeituan = async payload => { if (failOpen) throw Error('未检测到美团外卖或美团 App，已复制店名'); opened.push(payload); return { app: '美团外卖', mode: 'detail', copied: true }; };

  const context = vm.createContext({
    document, mobileApp, calculate, bestCombination, Date, structuredClone,
    setInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {},
    FormData: class { constructor(v) { this.v = v; } [Symbol.iterator]() { return Object.entries(this.v.elements).map(([k, v]) => [k, v.value])[Symbol.iterator](); } },
  });
  vm.runInContext(source.split('\n').filter(line => !line.startsWith('import ')).join('\n'), context);
  for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));

  // overlap 合并提取另一侧 ratio 的 meituanPoiId
  assert.match(element('result-list').innerHTML, /class="open-meituan" data-open-name="霸王茶姬（软件园店）" data-open-poi="987654321"/);
  await tabButtons[1].fire('click');
  assert.match(element('result-list').innerHTML, /class="open-meituan" data-open-name="米村拌饭（高新店）" data-open-poi="11223344"/);
  await tabButtons[2].fire('click');
  assert.match(element('result-list').innerHTML, /class="open-meituan" data-open-name="瑞幸咖啡（西区店）" aria-label=/);

  const btn = new Element('open-btn');
  btn.dataset.openName = '霸王茶姬（软件园店）';
  btn.dataset.openPoi = '987654321';
  btn.closest = sel => sel === '.open-meituan' ? btn : null;
  await element('result-list').fire('click', { target: btn });
  assert.deepEqual(structuredClone(opened), [{ name: '霸王茶姬（软件园店）', meituanPoiId: '987654321' }]);

  failOpen = true;
  await element('result-list').fire('click', { target: btn });
  assert.match(element('message').textContent, /未检测到美团外卖或美团 App/);
  assert.equal(element('message').className, 'error');
});

test('安卓原生桥接：MainActivity、AndroidManifest 与 mobile-entry 已接入去美团跳转及降级', async () => {
  const java = await fs.readFile(new URL('../android/app/src/main/java/local/waimai/assistant/MainActivity.java', import.meta.url), 'utf8');
  const manifest = await fs.readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const entry = await fs.readFile(new URL('../android/mobile/mobile-entry.mjs', import.meta.url), 'utf8');
  assert.match(manifest, /<queries>/);
  assert.match(manifest, /com\.sankuai\.meituan\.takeoutnew/);
  assert.match(manifest, /com\.sankuai\.meituan/);
  assert.match(manifest, /android:scheme="meituanwaimai"/);
  assert.match(manifest, /android:scheme="imeituan"/);
  assert.match(java, /operation\.equals\("openMeituan"\)/);
  assert.match(java, /meituanwaimai:\/\/waimai\.meituan\.com\/detail/);
  assert.match(java, /meituanwaimai:\/\/waimai\.meituan\.com\/search\?query=/);
  assert.match(java, /imeituan:\/\/www\.meituan\.com\/search\?q=/);
  assert.match(java, /writeClipboardQuiet/);
  assert.match(entry, /openMeituan=\(\{name,meituanPoiId\}=\{\}\)=>nativeCall\('openMeituan'/);
});
