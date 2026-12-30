import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  normalizeSearchRadius,
  buildSearchPoints,
  haversineMeters,
  queryLive,
  buildReport,
} from '../core.mjs';
import { collectAll } from '../collector.mjs';
import { createApp } from '../server.mjs';
import { createMobileApp } from '../android/mobile/api-engine.mjs';
import { diagnosticSummary } from '../diagnostic-core.mjs';
import { calculate, bestCombination, overlapTimeRange } from '../web/calculator.mjs';

const origin = { label: '西安中心', lat: 34.265, lng: 108.954, adcode: 610103, city: '西安市' };

test('周边扩搜参数规范化与网格点位数量（默认1点 / 3km 5点 / 5km 9点 / 10km 19点）', () => {
  assert.equal(normalizeSearchRadius(), 0);
  assert.equal(normalizeSearchRadius(0, { strict: true }), 0);
  assert.equal(normalizeSearchRadius(3000, { strict: true }), 3000);
  assert.equal(normalizeSearchRadius('5000', { strict: true }), 5000);
  assert.equal(normalizeSearchRadius(10000, { strict: true }), 10000);
  assert.throws(() => normalizeSearchRadius(2000, { strict: true }), /周边扩搜范围/);
  assert.equal(normalizeSearchRadius(99999), 0);

  assert.equal(buildSearchPoints(origin, 0).length, 1);
  assert.equal(buildSearchPoints(origin, 3000).length, 5);
  assert.equal(buildSearchPoints(origin, 5000).length, 9);
  assert.equal(buildSearchPoints(origin, 10000).length, 19);

  const pts3k = buildSearchPoints(origin, 3000);
  assert.equal(pts3k[0].offsetMeters, 0);
  for (const pt of pts3k.slice(1)) {
    const d = haversineMeters(origin, pt);
    assert.ok(d >= 1750 && d <= 1850, `3km 周边点偏移应在 ~1800m，实测 ${d}m`);
  }
});

test('小蚕多点扩搜：仅对小蚕执行多点、按真实直线距离限距、且支持中途停止保留已有结果', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });

  const calls = [];
  globalThis.fetch = async (_url, opts) => {
    const method = opts.headers.methodname;
    const body = JSON.parse(opts.body);
    calls.push({ method, lat: body.lat, lon: body.lon ?? body.lng });
    if (method === 'FusionService.GetFeedPromotions') {
      const idx = calls.filter(c => c.method === method).length;
      if (idx === 1) {
        return Response.json({
          feed_items: [
            // 距中心 ~100m：应保留
            { source: 1, store_platform: 1, store: { id: 's-near', name: '近处奶茶', lat: 34.2659, lng: 108.954 }, promotion_id: 'p1', order_money: 2000, user_rebate: 1200, left_number: 5, rebate_condition: 99 },
            // 距中心 ~6km：3km 限距下应剔除
            { source: 1, store_platform: 1, store: { id: 's-far', name: '超距远店', lat: 34.32, lng: 108.954 }, promotion_id: 'p2', order_money: 2000, user_rebate: 1500, left_number: 5, rebate_condition: 99 },
            // 未知距离：3km 限距下应剔除
            { source: 1, store_platform: 1, store: { id: 's-unk', name: '未知距离店' }, promotion_id: 'p3', order_money: 2000, user_rebate: 1000, left_number: 5, rebate_condition: 99 },
          ],
          has_more: false,
        });
      }
      return Response.json({
        feed_items: [
          { source: 1, store_platform: 1, store: { id: `s-ring-${idx}`, name: `周边店${idx}`, lat: body.lat, lng: body.lon }, promotion_id: `pr-${idx}`, order_money: 2500, user_rebate: 1500, left_number: 3, rebate_condition: 99 },
        ],
        has_more: false,
      });
    }
    const rIdx = calls.filter(c => c.method === method).length;
    if (rIdx === 1) {
      return Response.json({
        poi_list: [
          { name: '近处奶茶', wm_poi_id: 'mt-near', plan_activity_info_list: [{ ratio: 4000, max_commission: 1500, inventory: 4, rebate_condition: 99 }] },
          { name: '超距远店', wm_poi_id: 'mt-far', plan_activity_info_list: [{ ratio: 3500, max_commission: 1200, inventory: 3, rebate_condition: 99 }] },
          { name: '中心纯比例店', wm_poi_id: 'mt-center-only', plan_activity_info_list: [{ ratio: 2500, max_commission: 1000, inventory: 5, rebate_condition: 99 }] },
        ],
        page_pv_id: '',
      });
    }
    return Response.json({
      poi_list: [
        { name: `周边店${rIdx}`, wm_poi_id: `mt-ring-${rIdx}`, plan_activity_info_list: [{ ratio: 3000, max_commission: 1200, inventory: 2, rebate_condition: 99 }] },
        { name: `周边未配对纯比例店${rIdx}`, wm_poi_id: `mt-ring-only-${rIdx}`, plan_activity_info_list: [{ ratio: 2000, max_commission: 800, inventory: 2, rebate_condition: 99 }] },
      ],
      page_pv_id: '',
    });
  };

  // 1) 完整 3km（5 点）扩搜 + 限距过滤（含无距离比例返接口的配对回填与中心点保留）
  const data = await queryLive(10, { location: origin, searchRadiusMeters: 3000, log: () => {}, pause: async () => {} });
  assert.equal(data.pagination.full.plannedPoints, 5);
  assert.equal(data.pagination.full.completedPoints, 5);
  const report = buildReport({ ...data, location: origin });
  assert.ok(report.fullStores.some(s => s.name === '近处奶茶'));
  assert.ok(report.fullStores.some(s => s.name === '周边店2'));
  assert.equal(report.fullStores.some(s => s.name === '超距远店'), false, '超过 3km 的门店应被限距剔除');
  assert.equal(report.fullStores.some(s => s.name === '未知距离店'), false, '限距模式下未知距离门店应被剔除');
  assert.ok(report.ratioStores.some(s => s.name === '近处奶茶'), '中心近处配对比例返店应保留');
  assert.ok(report.ratioStores.some(s => s.name === '周边店2'), '周边补搜点在 3km 内的配对比例返店应保留');
  assert.ok(report.ratioStores.some(s => s.name === '中心纯比例店'), '中心点未配对比例返店应保留');
  assert.equal(report.ratioStores.some(s => s.name === '超距远店'), false, '已配对且超距的远店比例返应一并剔除');
  assert.equal(report.ratioStores.some(s => s.name === '周边未配对纯比例店2'), false, '周边补搜点无坐标未配对比例返店应剔除');

  // 2) 中途 AbortSignal 停止：保留停止前的数据，标记 user_stopped
  calls.length = 0;
  const ac = new AbortController();
  const stoppedData = await queryLive(10, {
    location: origin,
    searchRadiusMeters: 5000,
    signal: ac.signal,
    log: () => {},
    pause: async () => {
      if (calls.length >= 2) ac.abort();
    },
  });
  assert.equal(stoppedData.userStopped, true);
  assert.equal(stoppedData.pagination.full.stopReason, 'user_stopped');
  assert.ok(stoppedData.full.length >= 1, '中止后应保留已获取的门店');
  assert.ok(calls.length < 18, '中止后不应继续跑完 9 点全部请求');
});

test('collectAll 防封边界：多点扩搜绝不对晓晓和歪麦发多点请求，且中止后跳过后续渠道', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const xcCoords = new Set();
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    xcCoords.add(`${body.lat},${body.lon ?? body.lng}`);
    if (opts.headers.methodname === 'FusionService.GetFeedPromotions') {
      return Response.json({ feed_items: [], has_more: false });
    }
    return Response.json({ poi_list: [], page_pv_id: '' });
  };

  let extraFetchCount = 0;
  const ac = new AbortController();
  ac.abort();
  const res = await collectAll(10, {
    location: origin,
    searchRadiusMeters: 3000,
    signal: ac.signal,
    tokens: { xiaoxiao: 'fake-xx', waimai: 'fake-wm' },
    hasXiaoxiaoToken: true,
    hasWaimaiToken: true,
    fetchFn: async () => { extraFetchCount++; return Response.json({}); },
    log: () => {},
    pause: async () => {},
  });
  assert.equal(extraFetchCount, 0, '已中止时绝不再向晓晓或歪麦发请求');
  assert.equal(res.channelStatus.xiaoxiao.stopReason, 'user_stopped');
  assert.equal(res.channelStatus.waimai.stopReason, 'user_stopped');
});

test('桌面端与手机端接口：支持 searchRadiusMeters 校验透传与 /api/query/stop 中途停止', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'waimai-radius-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let deskOpts = null;
  let deskStopped = false;
  const server = await createApp({
    dataDir: dir,
    cooldownMs: 0,
    collect: async (_pages, opts) => {
      deskOpts = opts;
      await new Promise(resolve => {
        if (opts.signal?.aborted) return resolve();
        opts.signal?.addEventListener('abort', () => { deskStopped = true; resolve(); }, { once: true });
        setTimeout(resolve, 400);
      });
      return { source: 'live', full: [], ratio: [], errors: [], coverage: [], userStopped: deskStopped };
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
  st = (await post('/api/location', origin, st.csrfToken)).data;

  // 非法半径返回 400
  const bad = await post('/api/query', { pages: 10, locationKey: st.locationKey, searchRadiusMeters: 1234 }, st.csrfToken);
  assert.equal(bad.status, 400);

  // 合法 3km 查询并调用 /api/query/stop
  const started = await post('/api/query', { pages: 10, locationKey: st.locationKey, searchRadiusMeters: 3000 }, st.csrfToken);
  assert.equal(started.status, 202);
  const stopRes = await post('/api/query/stop', {}, st.csrfToken);
  assert.equal(stopRes.status, 200);
  for (let i = 0; i < 100 && (await get('/api/state')).busy; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(deskOpts.searchRadiusMeters, 3000);
  assert.equal(deskStopped, true);

  // 诊断记录包含 searchRadiusMeters
  const diag = await get('/api/diagnostics');
  assert.equal(diag.searchRadiusMeters, 3000);
  assert.equal(diagnosticSummary({ searchRadiusMeters: 5000 }).searchRadiusMeters, 5000);
  assert.equal(diagnosticSummary({ searchRadiusMeters: 999 }).searchRadiusMeters, undefined);

  // 手机端同样支持
  let saved = {};
  let mobileStopped = false;
  const mobile = createMobileApp({
    storage: { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } },
    uuid: () => crypto.randomUUID(),
    codeVersion: 'test',
    cooldownMs: 0,
    collect: async (_pages, opts) => {
      await new Promise(resolve => {
        if (opts.signal?.aborted) return resolve();
        opts.signal?.addEventListener('abort', () => { mobileStopped = true; resolve(); }, { once: true });
        setTimeout(resolve, 400);
      });
      return { source: 'live', full: [], ratio: [], errors: [], coverage: [], userStopped: mobileStopped };
    },
  });
  const mLoc = await mobile.request('/api/location', origin);
  await assert.rejects(mobile.request('/api/query', { pages: 10, locationKey: mLoc.locationKey, searchRadiusMeters: 777 }), /周边扩搜范围/);
  await mobile.request('/api/query', { pages: 10, locationKey: mLoc.locationKey, searchRadiusMeters: 5000 });
  await mobile.request('/api/query/stop', {});
  for (let i = 0; i < 100 && (await mobile.request('/api/state')).busy; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(mobileStopped, true);
  assert.equal((await mobile.request('/api/diagnostics')).searchRadiusMeters, 5000);
});

test('前端进阶筛选、排序、多词+排除词搜索与星标收藏', async () => {
  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  const snippet = source.slice(
    source.indexOf('const FAR_DISTANCE_METERS'),
    source.indexOf('function renderChannelPills'),
  );
  const storeMem = new Map();
  const elements = {
    search: { value: '' },
    'save-search': { disabled: true },
    'only-available': { checked: false },
    'hide-sold-out': { checked: false },
    'only-no-review': { checked: false },
    'only-profit': { checked: false },
    'only-favorites': { checked: false },
    'sort-mode': { value: 'default' },
    'filter-status': { hidden: true, textContent: '' },
    'result-list': { innerHTML: '' },
  };
  const ctx = {
    $: id => elements[id] ?? null,
    esc: v => String(v ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    money: v => Number.isFinite(v) ? String(v) : '待核对',
    confirmedMatch: m => m.confirmed === true,
    freeMealBadge: () => '',
    activityGroup: (store, kind) => `<section data-kind="${kind}">${store.name}</section>`,
    calculatorMarkup: () => '',
    bindCalculator: () => {},
    emptyIcon: '',
    demo: null,
    state: { report: null },
    tab: 'overlap',
    globalThis: {
      localStorage: {
        getItem: k => storeMem.get(k) ?? null,
        setItem: (k, v) => storeMem.set(k, String(v)),
      },
    },
    calculate,
    bestCombination,
    overlapTimeRange,
  };
  vm.runInNewContext(
    snippet + ';this.renderList=renderList;this.toggleFavoriteKey=toggleFavoriteKey;this.parseSearchQuery=parseSearchQuery;',
    ctx,
  );

  // 测试多词 + 排除词解析
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.parseSearchQuery('奶茶，咖啡，!机场'))), {
    include: ['奶茶', '咖啡'],
    exclude: ['机场'],
    active: true,
  });

  ctx.state.report = {
    status: 'sample_overlap',
    matches: [
      {
        confirmed: true,
        basis: '相同美团门店 ID',
        full: {
          name: '好喝奶茶（高新店）',
          distanceMeters: 800,
          activities: [{ source: 'xiaochan', minPay: 20, rebate: 16, inventory: 5, inventoryState: 'reported_remaining', condition: '无需评价' }],
        },
        ratio: {
          name: '好喝奶茶（高新店）',
          distanceMeters: 800,
          activities: [{ source: 'xiaochan', ratioPercent: 30, maxCashback: 10, inventory: 5, inventoryState: 'reported_remaining', condition: '无需评价' }],
        },
      }, // net = 20 - 16 - 6 = -2 (倒赚!)
      {
        confirmed: true,
        basis: '相同美团门店 ID',
        full: {
          name: '机场咖啡（航站楼店）',
          distanceMeters: 500,
          activities: [{ source: 'xiaochan', minPay: 30, rebate: 10, inventory: 0, inventoryState: 'sold_out', condition: '图文评价' }],
        },
        ratio: {
          name: '机场咖啡（航站楼店）',
          distanceMeters: 500,
          activities: [{ source: 'waimai', ratioPercent: 45, maxCashback: 20, inventory: 2, inventoryState: 'reported_remaining', condition: '无需品鉴意见' }],
        },
      }, // sold_out full, 图文评价, 比例 45%, net = 30 - 10 - 13.5 = 6.5
      {
        confirmed: true,
        basis: '相同美团门店 ID',
        full: {
          name: '精品咖啡（市区店）',
          distanceMeters: 1200,
          activities: [{ source: 'xiaochan', minPay: 25, rebate: 15, inventory: null, inventoryState: 'unknown', condition: '无需评价' }],
        },
        ratio: {
          name: '精品咖啡（市区店）',
          distanceMeters: 1200,
          activities: [{ source: 'xiaochan', ratioPercent: 20, maxCashback: 10, inventory: null, inventoryState: 'unknown', condition: '无需评价' }],
        },
      }, // unknown inventory, 免评价, net = 25 - 15 - 5 = 5
    ],
    candidates: [],
    fullStores: [],
    ratioStores: [],
  };

  // 1) 多词 + 排除词搜索
  elements.search.value = '奶茶,咖啡,!机场';
  ctx.renderList();
  assert.match(elements['result-list'].innerHTML, /好喝奶茶/);
  assert.match(elements['result-list'].innerHTML, /精品咖啡/);
  assert.doesNotMatch(elements['result-list'].innerHTML, /机场咖啡/);
  elements.search.value = '';

  // 2) 隐藏已抢光（保留名额未知）
  elements['hide-sold-out'].checked = true;
  ctx.renderList();
  assert.match(elements['result-list'].innerHTML, /好喝奶茶/);
  assert.match(elements['result-list'].innerHTML, /精品咖啡/);
  assert.doesNotMatch(elements['result-list'].innerHTML, /机场咖啡/);
  elements['hide-sold-out'].checked = false;

  // 3) 只看免评价
  elements['only-no-review'].checked = true;
  ctx.renderList();
  assert.match(elements['result-list'].innerHTML, /好喝奶茶/);
  assert.match(elements['result-list'].innerHTML, /精品咖啡/);
  assert.doesNotMatch(elements['result-list'].innerHTML, /机场咖啡/);
  elements['only-no-review'].checked = false;

  // 4) 只看 0 元/倒赚
  elements['only-profit'].checked = true;
  ctx.renderList();
  assert.match(elements['result-list'].innerHTML, /好喝奶茶/);
  assert.doesNotMatch(elements['result-list'].innerHTML, /精品咖啡/);
  assert.doesNotMatch(elements['result-list'].innerHTML, /机场咖啡/);
  elements['only-profit'].checked = false;

  // 5) 到手最省钱 ↑ 排序：好喝奶茶(-2) -> 精品咖啡(5) -> 机场咖啡(6.5)
  elements['sort-mode'].value = 'net_asc';
  ctx.renderList();
  const netHtml = elements['result-list'].innerHTML;
  assert.ok(netHtml.indexOf('好喝奶茶') < netHtml.indexOf('精品咖啡'));
  assert.ok(netHtml.indexOf('精品咖啡') < netHtml.indexOf('机场咖啡'));

  // 6) 返现比例 ↓ 排序：机场咖啡(45%) -> 好喝奶茶(30%) -> 精品咖啡(20%)
  elements['sort-mode'].value = 'rate_desc';
  ctx.renderList();
  const rateHtml = elements['result-list'].innerHTML;
  assert.ok(rateHtml.indexOf('机场咖啡') < rateHtml.indexOf('好喝奶茶'));
  assert.ok(rateHtml.indexOf('好喝奶茶') < rateHtml.indexOf('精品咖啡'));
  elements['sort-mode'].value = 'default';

  // 7) 星标收藏 + 只看收藏
  ctx.toggleFavoriteKey('精品咖啡（市区店）');
  elements['only-favorites'].checked = true;
  ctx.renderList();
  assert.match(elements['result-list'].innerHTML, /精品咖啡/);
  assert.match(elements['result-list'].innerHTML, /fav-store is-fav/);
  assert.doesNotMatch(elements['result-list'].innerHTML, /好喝奶茶/);
});
