import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { compare } from '../core.mjs';
import { calculate, bestCombination, overlapTimeRange } from '../web/calculator.mjs';

test('采集与比对：保留门店 address 与多格式 distanceMeters，不设距离截断', () => {
  const fullItems = [
    {
      meituan_status: 1,
      distance: 5836,
      store: {
        name: '暖燕·姨妈热饮·现炖燕窝（咸阳店）',
        store_id: 'xc-far',
        address: '秦都区帝都酒店餐厅(中华西路地铁站)西北',
      },
      meituan_order_money: 2000,
      meituan_user_rebate: 1500,
      meituan_left_number: 2,
    },
    {
      meituan_status: 1,
      distance: '1.2 公里',
      store: {
        name: '近处测试店',
        store_id: 'xc-near',
        address: '沣西新城西部云谷三期',
      },
      meituan_order_money: 3000,
      meituan_user_rebate: 1000,
      meituan_left_number: 5,
    },
  ];
  const ratioItems = [
    {
      name: '暖燕·姨妈热饮·现炖燕窝（咸阳店）',
      wm_poi_id: 'mt-far',
      plan_activity_info_list: [
        { poi_event_id: 'e1', ratio: 3500, max_commission: 1750, inventory: 3, plan_activity_type: 1 },
      ],
    },
    {
      name: '近处测试店',
      wm_poi_id: 'mt-near',
      delivery_distance: '850米',
      plan_activity_info_list: [
        { poi_event_id: 'e2', ratio: 2000, max_commission: 1000, inventory: 4, plan_activity_type: 1 },
      ],
    },
  ];

  const result = compare(fullItems, ratioItems);
  assert.equal(result.counts.fullStores, 2, '远距离门店不被截断');
  assert.equal(result.counts.candidatePairs, 2);

  const farPair = result.candidates.find(c => c.full.name.includes('暖燕'));
  assert.equal(farPair.full.distanceMeters, 5836);
  assert.equal(farPair.full.address, '秦都区帝都酒店餐厅(中华西路地铁站)西北');
  assert.equal(farPair.ratio.distanceMeters, null);

  const nearPair = result.candidates.find(c => c.full.name === '近处测试店');
  assert.equal(nearPair.full.distanceMeters, 1200);
  assert.equal(nearPair.ratio.distanceMeters, 850);
  assert.equal(nearPair.full.address, '沣西新城西部云谷三期');
});

async function loadRenderHarness({ mobile = true } = {}) {
  const source = await fs.readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  const snippet = source.slice(
    source.indexOf('const FAR_DISTANCE_METERS'),
    source.indexOf('function renderChannelPills'),
  );
  const elements = {
    search: { value: '' },
    'only-available': { checked: false },
    'sort-mode': { value: 'default' },
    'filter-status': { hidden: true, textContent: '' },
    'result-list': { innerHTML: '' },
  };
  const ctx = {
    $: id => elements[id] ?? null,
    esc: v => String(v ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    money: v => Number.isFinite(v) ? String(v) : '待核对',
    confirmedMatch: m => m.confirmed === true || m.basis === '相同美团门店 ID',
    freeMealBadge: () => '',
    activityGroup: (store, kind) => `<section data-kind="${kind}">${store.name}</section>`,
    calculatorMarkup: () => '',
    bindCalculator: () => {},
    emptyIcon: '',
    demo: null,
    state: { report: null },
    tab: 'overlap',
    globalThis: mobile ? { mobileApp: { openMeituan: () => {}, openXiaochan: () => {} } } : {},
    calculate,
    bestCombination,
    overlapTimeRange,
  };
  runInNewContext(snippet + ';this.renderList=renderList;this.row=row;this.resolveDistanceInfo=resolveDistanceInfo;', ctx);
  return { ctx, elements };
}

test('前端渲染：显示距离、按距离由近到远排序（无距离排末尾）、过远显示改址提示、移动端显示去小蚕按钮', async () => {
  const { ctx, elements } = await loadRenderHarness({ mobile: true });
  ctx.state.report = {
    status: 'candidates_only',
    matches: [],
    candidates: [
      {
        confirmed: false,
        basis: '完整店名相同，待核对门店',
        full: {
          name: '暖燕·姨妈热饮·现炖燕窝（咸阳店）',
          distanceMeters: 5836,
          address: '秦都区帝都酒店餐厅(中华西路地铁站)西北',
          activities: [{ source: 'xiaochan', minPay: 20, rebate: 15, inventory: 2, inventoryState: 'reported_remaining' }],
        },
        ratio: {
          name: '暖燕·姨妈热饮·现炖燕窝（咸阳店）',
          distanceMeters: null,
          activities: [{ source: 'xiaochan', ratioPercent: 35, maxCashback: 17.5, inventory: 3, inventoryState: 'reported_remaining' }],
        },
      },
      {
        confirmed: false,
        basis: '完整店名相同，待核对门店',
        full: {
          name: '无距离门店',
          distanceMeters: null,
          activities: [{ source: 'xiaochan', minPay: 20, rebate: 10, inventory: 2, inventoryState: 'reported_remaining' }],
        },
        ratio: {
          name: '无距离门店',
          distanceMeters: null,
          activities: [{ source: 'xiaochan', ratioPercent: 20, maxCashback: 10, inventory: 2, inventoryState: 'reported_remaining' }],
        },
      },
      {
        confirmed: false,
        basis: '完整店名相同，待核对门店',
        full: {
          name: '近处面馆（西部云谷店）',
          distanceMeters: 650,
          address: '沣西新城康定路',
          activities: [{ source: 'xiaochan', minPay: 20, rebate: 12, inventory: 2, inventoryState: 'reported_remaining' }],
        },
        ratio: {
          name: '近处面馆（西部云谷店）',
          distanceMeters: 700,
          activities: [{ source: 'waimai', ratioPercent: 25, maxCashback: 8, inventory: 2, inventoryState: 'reported_remaining' }],
        },
      },
      {
        confirmed: false,
        basis: '完整店名相同，待核对门店',
        full: {
          name: '无地址远店（咸阳世纪大道店）',
          distanceMeters: 4200,
          activities: [{ source: 'xiaochan', minPay: 20, rebate: 10, inventory: 2, inventoryState: 'reported_remaining' }],
        },
        ratio: {
          name: '无地址远店（咸阳世纪大道店）',
          distanceMeters: 4200,
          activities: [{ source: 'waimai', ratioPercent: 20, maxCashback: 8, inventory: 2, inventoryState: 'reported_remaining' }],
        },
      },
    ],
    fullStores: [],
    ratioStores: [],
  };

  // 默认排序保持原顺序
  ctx.renderList();
  const defaultHtml = elements['result-list'].innerHTML;
  assert.ok(defaultHtml.indexOf('暖燕') < defaultHtml.indexOf('近处面馆'));
  assert.match(defaultHtml, /距 5\.8km/);
  assert.match(defaultHtml, /距 650m/);
  assert.match(defaultHtml, /距离未知/);
  assert.match(defaultHtml, /小蚕 App\/小程序可能无法显示/);
  assert.match(defaultHtml, /秦都区帝都酒店餐厅\(中华西路地铁站\)西北/);
  assert.match(defaultHtml, /class="copy-store-address"/);
  assert.match(defaultHtml, /参考店名位置「<strong>咸阳世纪大道店<\/strong>」/);
  assert.match(defaultHtml, /class="open-xiaochan" data-open-xiaochan-name="暖燕·姨妈热饮·现炖燕窝（咸阳店）"/);

  // 切换为距离由近到远排序
  elements['sort-mode'].value = 'distance';
  ctx.renderList();
  const sortedHtml = elements['result-list'].innerHTML;
  const iNear = sortedHtml.indexOf('近处面馆');
  const iMid = sortedHtml.indexOf('无地址远店');
  const iFar = sortedHtml.indexOf('暖燕');
  const iUnknown = sortedHtml.indexOf('无距离门店');
  assert.ok(iNear > -1 && iNear < iMid && iMid < iFar && iFar < iUnknown, '应按 650m -> 4.2km -> 5.8km -> 距离未知 排序');
  assert.equal(elements['filter-status'].hidden, false);
  assert.match(elements['filter-status'].textContent, /已按距离由近到远排序（1 家距离未知排在末尾）/);
});

test('Android 原生配置：清单与主界面正确接入 com.realtech.xiaocan 跳转、完整店名复制及状态栏安全区容器', async () => {
  const manifest = await fs.readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const activity = await fs.readFile(new URL('../android/app/src/main/java/local/waimai/assistant/MainActivity.java', import.meta.url), 'utf8');
  const mobileEntry = await fs.readFile(new URL('../android/mobile/mobile-entry.mjs', import.meta.url), 'utf8');
  const mobileCss = await fs.readFile(new URL('../android/mobile/mobile.css', import.meta.url), 'utf8');

  assert.match(manifest, /<package android:name="com\.realtech\.xiaocan"\/>/);
  assert.match(activity, /operation\.equals\("openXiaochan"\)/);
  assert.match(activity, /final String pkgXiaochan="com\.realtech\.xiaocan"/);
  assert.match(activity, /writeClipboardQuiet\(cleanName\)/);
  assert.match(activity, /rootContainer=new FrameLayout\(this\)/);
  assert.match(activity, /rootContainer\.setOnApplyWindowInsetsListener/);
  assert.match(activity, /setTheme\(String theme\)/);
  assert.match(mobileEntry, /openXiaochan=/);
  assert.match(mobileCss, /\.sort-control > span \{\s*display: none;/);
  assert.match(mobileCss, /\.store-head \{\s*flex-direction: column;/);
});
