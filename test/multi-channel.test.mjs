import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compare, buildReport } from '../core.mjs';
import { matchCrossPlatformCandidate, isFlashPurchase } from '../matcher.mjs';
import { queryXiaoxiao, parseXiaoxiaoStores } from '../xiaoxiao.mjs';
import { queryWaimai, parseWaimaiPage, WAIMAI_COOLDOWN_MS, resetWaimaiKeyState } from '../waimai.mjs';
import { overlapTimeRange } from '../web/calculator.mjs';
import { createApp } from '../server.mjs';
import { createMobileApp } from '../android/mobile/api-engine.mjs';

const loc = { label: '西安市高新区万达广场', lat: 34.23, lng: 108.88, adcode: 610113, city: '西安市' };

function encryptCbc(plainText, keyStr, ivStr) {
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(keyStr, 'utf8'), Buffer.from(ivStr, 'utf8'));
  return Buffer.concat([cipher.update(Buffer.from(plainText, 'utf8')), cipher.final()]).toString('base64');
}

function encryptEcb(plainText, keyStr) {
  const algo = Buffer.byteLength(keyStr) === 16 ? 'aes-128-ecb' : 'aes-256-ecb';
  const cipher = crypto.createCipheriv(algo, Buffer.from(keyStr, 'utf8'), null);
  return Buffer.concat([cipher.update(Buffer.from(plainText, 'utf8')), cipher.final()]).toString('base64');
}

test('跨平台匹配：仅接受规范化完整同名候选，移除相似度模糊匹配并保留闪购过滤', () => {
  // 全角/半角括号与空格标点规范化后完整同名命中
  const exact = matchCrossPlatformCandidate('霸王茶姬（高新万达广场店）', '霸王茶姬(高新万达广场店)');
  assert.equal(exact.matched, true);
  assert.equal(exact.exactName, true);
  assert.equal(exact.basis, '完整店名相同，待核对门店');

  // 非完整同名一律不作模糊相似度匹配
  assert.equal(matchCrossPlatformCandidate('霸王茶姬（高新万达广场店）', '霸王茶姬·奶茶(高新万达店)').matched, false);
  assert.equal(matchCrossPlatformCandidate('霸王茶姬（高新万达店）', '霸王茶姬(高新万达广场店)').matched, false);
  assert.equal(matchCrossPlatformCandidate('霸王茶姬（高新万达店）', '霸王茶姬').matched, false);
  assert.equal(matchCrossPlatformCandidate('如意馄饨（坡子街商业中心店·干拌面·炸鸡排）', '如意馄饨（海陵二中店·干拌面·炸鸡排）').matched, false);
  assert.equal(matchCrossPlatformCandidate('塔斯汀（海陵万达店）', '塔斯汀（惠山万达店）').matched, false);
  assert.equal(matchCrossPlatformCandidate('汉堡王（万达店）', '王记炸鸡（万达店）').matched, false);
  // 闪购过滤
  assert.equal(isFlashPurchase({ name: '名创优品（美团闪购）' }), true);
  assert.equal(isFlashPurchase({ name: '麦当劳（淘宝闪购）' }), true);
});

test('三平台自由跨平台叠加：小蚕×晓晓×歪麦按完整同名自由配对，不模糊误配并过滤闪购', () => {
  const r = compare(
    [{ meituan_status: 1, store: { name: '霸王茶姬（高新万达广场店）', store_id: 'xc1', distance: 350 }, meituan_order_money: 2000, meituan_user_rebate: 1200, meituan_left_number: 5 }],
    [],
    {
      full: [
        { source: 'waimai', name: '名创优品（美团闪购）', waimaiStoreId: 'flash1', minPay: 20, rebate: 10 },
      ],
      ratio: [
        { source: 'xiaoxiao', name: '霸王茶姬(高新万达广场店)', xiaoxiaoStoreId: 'xx1', ratioPercent: 45, maxCashback: 15, distanceMeters: 420, inventory: 3, inventoryState: 'reported_remaining' },
        { source: 'xiaoxiao', name: '霸王茶姬·奶茶(高新万达店)', xiaoxiaoStoreId: 'xx2', ratioPercent: 50, maxCashback: 18, distanceMeters: 420, inventory: 3, inventoryState: 'reported_remaining' },
        { source: 'waimai', name: '霸王茶姬（高新万达广场店）', waimaiStoreId: 'wm1', ratioPercent: 30, maxCashback: 10, distanceMeters: 360, inventory: 2, inventoryState: 'reported_remaining' },
      ],
    },
  );
  assert.equal(r.counts.fullStores, 1, '闪购满返已剔除');
  assert.equal(r.counts.ratioStores, 3);
  assert.equal(r.counts.candidatePairs, 2, '仅完整同名命中晓晓和歪麦，近似店名不误配');
  assert.ok(r.candidates.some(c => c.combinations.includes('xiaochan×xiaoxiao')));
  assert.ok(r.candidates.some(c => c.combinations.includes('xiaochan×waimai')));
  assert.ok(r.candidates.every(c => c.basis === '完整店名相同，待核对门店'));
});

test('晓晓优选：AES-256-CBC 解密双拆满返/比例返、过滤假数据与非美团、401 立刻停止', async () => {
  const key = '0123456789abcdef0123456789abcdef';
  const iv = 'abcdef0123456789';
  const page1Payload = {
    pagePvId: 'pv-1',
    requestId: 'req-1',
    list: [
      {
        id: 'xx-101', name: '霸王茶姬（高新店）', distance: 0.45, platform_abbr: 'mt', is_silk: true,
        task_details: [
          { task_id: 't1', cashback_type: 0, condition_value: 20, reward_value: 12, remaining_quota: 4, start_time: '10:00', end_time: '22:00', requirement: '无需反馈' },
          { task_id: 't2', cashback_type: 1, condition_value: 25.5, reward_value: 10, remaining_quota: 0, start_time: '09:00', end_time: '23:00', is_praise: 2 },
          { task_id: 't3', cashback_type: 0, condition_value: 10, reward_value: 9, is_false_data: true },
        ],
      },
      { id: 'xx-ele', name: '饿了么店', distance: 0.3, platform_abbr: 'ele', task_details: [{ task_id: 't4', cashback_type: 0, condition_value: 20, reward_value: 10 }] },
      { id: 'xx-flash', name: '美团闪购超市', distance: 0.3, platform_abbr: 'mt', task_details: [{ task_id: 't5', cashback_type: 0, condition_value: 20, reward_value: 10 }] },
    ],
  };

  let calls = 0;
  const res = await queryXiaoxiao({
    location: loc,
    token: 'fake-xx-token',
    pause: async () => {},
    fetchFn: async (url, opts) => {
      calls++;
      assert.equal(opts.headers['xx-token'], 'fake-xx-token');
      if (calls === 1) return Response.json({ code: 200, data: { a: encryptCbc(JSON.stringify(page1Payload), key, iv), b: key + iv } });
      return Response.json({ code: 401, msg: 'token expired' });
    },
  });
  assert.equal(calls, 2);
  assert.equal(res.full.length, 1);
  assert.equal(res.ratio.length, 1);
  assert.equal(res.full[0].minPay, 20);
  assert.equal(res.full[0].rebate, 12);
  assert.equal(res.full[0].distanceMeters, 450);
  assert.deepEqual(res.full[0].activityTime, { start: '10:00', end: '22:00', overnight: false, timeZone: 'Asia/Shanghai' });
  assert.equal(res.ratio[0].ratioPercent, 25.5);
  assert.equal(res.ratio[0].inventoryState, 'sold_out');
  assert.equal(res.pagination.excludedOtherPlatform, 2);
  assert.equal(res.errors[0].code, 'XX_AUTH_EXPIRED');
});

test('歪麦解析：扣除会员补偿差额、过滤非美团/闪购、识别 4000010 失效', () => {
  const parsed = parseWaimaiPage({
    code: 200,
    data: {
      scrollPageData: { cursor: 'p2' },
      data: [
        {
          id: 'wm-1', shopName: '老碗面（高新店）', distance: '0.8km', shopPlatformType: 1,
          takeawayPlatformList: [{ takeawayPlatformName: '美团外卖' }],
          overbearfoodList: [
            { id: 'sku-1', takeawayPlatform: 'meituan', surplusNumber: 5, vipCompensationMoney: 2, maxGradeRebate: { fullMoney: 25, rebateMoney: 15 }, mealType: 'overbear_food_no_evaluate', releaseTimeQuantum: '10:30:00-21:00:00' },
            { id: 'sku-ele', takeawayPlatform: 'ele', surplusNumber: 5, maxGradeRebate: { fullMoney: 25, rebateMoney: 15 } },
          ],
        },
        {
          id: 'wm-2', shopName: '老碗面（高新店）', distance: '800m', shopPlatformType: 2,
          takeawayPlatformList: [{ takeawayPlatformName: '美团外卖' }],
          overbearfoodList: [
            { id: 'sku-2', takeawayPlatform: 'meituan', surplusNumber: 3, meituanRatio: 32.5, maxReturnMoney: 12, mealType: 'overbear_food_star_picture', releaseTimeQuantum: '09:00:00-22:00:00' },
          ],
        },
        {
          id: 'wm-flash', shopName: '淘宝闪购超市', distance: '300m', shopPlatformType: 3,
          overbearfoodList: [{ id: 'sku-f', takeawayPlatform: 'meituan', maxGradeRebate: { fullMoney: 20, rebateMoney: 10 } }],
        },
      ],
    },
  });
  assert.equal(parsed.full.length, 1);
  assert.equal(parsed.full[0].rebate, 13, '普通用户返现应扣除 2 元会员补偿差额');
  assert.equal(parsed.full[0].distanceMeters, 800);
  assert.equal(parsed.full[0].condition, '无需品鉴意见');
  assert.deepEqual(parsed.full[0].activityTime, { start: '10:30', end: '21:00', overnight: false, timeZone: 'Asia/Shanghai' });
  assert.equal(parsed.ratio.length, 1);
  assert.equal(parsed.ratio[0].ratioPercent, 32.5);
  assert.equal(parsed.ratio[0].maxCashback, 12);

  assert.throws(() => parseWaimaiPage({ code: 4000010, msg: '请登录' }), err => err.code === 'WM_AUTH_EXPIRED');
});

test('歪麦 45 分钟防封硬冷却：冷却期内零网络请求并复用同位置缓存，换位置跳过，满 45 分钟后放行', async () => {
  resetWaimaiKeyState();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  let now = 1_700_000_000_000;
  let listCalls = 0;
  const mockFetch = async (url) => {
    if (url.includes('newServiceConfig')) {
      return Response.json({ code: 1, data: encryptEcb(JSON.stringify({ publicKey, privateKey }), 'jnd674751fh6fkgu') });
    }
    listCalls++;
    const payload = {
      code: 200,
      data: {
        scrollPageData: null,
        data: [{
          id: 'wm-cd-1', shopName: '测试冷却店', distance: '500m', shopPlatformType: 1,
          takeawayPlatformList: [{ takeawayPlatformName: '美团外卖' }],
          overbearfoodList: [{ id: 's1', takeawayPlatform: 'meituan', surplusNumber: 2, maxGradeRebate: { fullMoney: 20, rebateMoney: 10 } }],
        }],
      },
    };
    const resKey = '12345678901234567890123456789012';
    const encBody = encryptEcb(JSON.stringify(payload), resKey);
    const encHeader = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(Buffer.from(resKey).toString('base64'))).toString('base64');
    return new Response(encBody, { status: 200, headers: { 'encrypt-key': encHeader } });
  };

  // 第 1 次：正常拉取并锁定 45 分钟冷却
  const first = await queryWaimai({ location: loc, locationKey: 'loc-A', token: 'wm-tok-1', tokenFingerprint: 'fp-1', clock: () => now, pause: async () => {}, fetchFn: mockFetch });
  assert.equal(listCalls, 1);
  assert.equal(first.full.length, 1);
  assert.equal(first.nextCache.nextAllowedAt, now + WAIMAI_COOLDOWN_MS);

  // 第 2 次（10 分钟后，同位置）：零请求，直接复用缓存
  now += 10 * 60 * 1000;
  const second = await queryWaimai({ location: loc, locationKey: 'loc-A', token: 'wm-tok-1', tokenFingerprint: 'fp-1', cache: first.nextCache, clock: () => now, pause: async () => {}, fetchFn: mockFetch });
  assert.equal(listCalls, 1, '45 分钟冷却期内不得发出任何歪麦网络请求');
  assert.equal(second.pagination.stopReason, 'cooldown_cached');
  assert.equal(second.full.length, 1);
  assert.equal(second.cooldownInfo.remainingMin, 35);

  // 第 3 次（20 分钟后，切到新位置）：零请求，安全跳过
  now += 10 * 60 * 1000;
  const third = await queryWaimai({ location: loc, locationKey: 'loc-B', token: 'wm-tok-1', tokenFingerprint: 'fp-1', cache: first.nextCache, clock: () => now, pause: async () => {}, fetchFn: mockFetch });
  assert.equal(listCalls, 1, '切位置也不能绕过 45 分钟防封冷却');
  assert.equal(third.pagination.stopReason, 'cooldown_skipped');
  assert.equal(third.full.length, 0);

  // 第 4 次（满 45 分钟后）：放行拉取
  now += 26 * 60 * 1000;
  const fourth = await queryWaimai({ location: loc, locationKey: 'loc-B', token: 'wm-tok-1', tokenFingerprint: 'fp-1', cache: first.nextCache, clock: () => now, pause: async () => {}, fetchFn: mockFetch });
  assert.equal(listCalls, 2);
  assert.equal(fourth.full.length, 1);
});

test('公共可抢时段计算', () => {
  assert.equal(overlapTimeRange({ activityTime: { start: '09:00', end: '21:00', overnight: false } }, { activityTime: { start: '11:00', end: '23:00', overnight: false } }), '11:00–21:00');
  assert.equal(overlapTimeRange({ activityTime: { start: '09:00', end: '11:00', overnight: false } }, { activityTime: { start: '12:00', end: '14:00', overnight: false } }), '时段无重叠');
  assert.equal(overlapTimeRange({ activityTime: null }, { activityTime: { start: '10:00', end: '20:00', overnight: false } }), null);
});

test('桌面端令牌隔离存储、脱敏不泄露且歪麦 45 分钟冷却重启持久化', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'waimai-cred-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const receivedCaches = [];
  const server = await createApp({
    dataDir: dir, cooldownMs: 0,
    collect: async (_pages, opts) => {
      receivedCaches.push(opts.waimaiCache);
      return {
        source: 'live', full: [], ratio: [], errors: [], coverage: [],
        waimaiCache: { lastFetchAt: 1000, nextAllowedAt: Date.now() + WAIMAI_COOLDOWN_MS, fetchedAtIso: new Date().toISOString(), locationKey: opts.locationKey, tokenFingerprint: opts.waimaiTokenFingerprint, full: [], ratio: [] },
      };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const s0 = await (await fetch(base + '/api/state')).json();
  const post = (route, body) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s0.csrfToken }, body: JSON.stringify(body) });

  const saveCred = await post('/api/credentials', { xiaoxiaoToken: 'SECRET_XX_TOKEN_ABC', waimaiToken: 'SECRET_WM_TOKEN_XYZ' });
  assert.equal(saveCred.status, 200);
  const s1 = await saveCred.json();
  assert.deepEqual(s1.credentials, { hasXiaoxiaoToken: true, hasWaimaiToken: true });
  assert.ok(!JSON.stringify(s1).includes('SECRET_XX_TOKEN_ABC'), '状态接口不得回显晓晓令牌');
  assert.ok(!JSON.stringify(s1).includes('SECRET_WM_TOKEN_XYZ'), '状态接口不得回显歪麦令牌');

  await post('/api/location', loc);
  const locKey = (await (await fetch(base + '/api/state')).json()).locationKey;
  await post('/api/query', { pages: 10, locationKey: locKey });
  for (let i = 0; i < 50 && (await (await fetch(base + '/api/state')).json()).busy; i++) await new Promise(r => setTimeout(r, 10));

  const diag = await (await fetch(base + '/api/diagnostics')).json();
  assert.ok(!JSON.stringify(diag).includes('SECRET_XX_TOKEN_ABC'));
  assert.ok(!JSON.stringify(diag).includes('SECRET_WM_TOKEN_XYZ'));
  assert.equal(diag.config.hasXiaoxiaoToken, true);
  assert.equal(diag.config.hasWaimaiToken, true);

  // 重启服务后歪麦 45 分钟冷却状态仍在
  const restarted = await createApp({ dataDir: dir, cooldownMs: 0 });
  await new Promise(resolve => restarted.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { restarted.close(resolve); restarted.closeAllConnections(); }));
  const s2 = await (await fetch(`http://127.0.0.1:${restarted.address().port}/api/state`)).json();
  assert.equal(s2.credentials.hasXiaoxiaoToken, true);
  assert.equal(s2.credentials.hasWaimaiToken, true);
  assert.equal(s2.waimaiCooldown.active, true);
  assert.ok(s2.waimaiCooldown.remainingMin >= 44);
});

test('手机端重启后保留歪麦 45 分钟防封冷却状态', async () => {
  let saved = {};
  let now = 1_700_000_000_000;
  const storage = { read: () => structuredClone(saved), write: v => { saved = structuredClone(v); } };
  const deps = {
    storage, uuid: () => 'u1', codeVersion: 'v1', clock: () => now, cooldownMs: 0,
    readConfig: k => ({ HAS_XX_TOKEN: true, HAS_WM_TOKEN: true, WM_TOKEN_FP: 'fp1' })[k],
    collect: async (_p, opts) => ({
      source: 'live', full: [], ratio: [], errors: [], coverage: [],
      waimaiCache: { lastFetchAt: now, nextAllowedAt: now + WAIMAI_COOLDOWN_MS, fetchedAtIso: new Date(now).toISOString(), locationKey: opts.locationKey, tokenFingerprint: 'fp1', full: [], ratio: [] },
    }),
  };
  const app = createMobileApp(deps);
  await app.request('/api/location', loc);
  const s = await app.request('/api/state');
  await app.request('/api/query', { pages: 10, locationKey: s.locationKey });
  for (let i = 0; i < 30 && (await app.request('/api/state')).busy; i++) await new Promise(r => setImmediate(r));

  const reopened = createMobileApp(deps);
  const s2 = await reopened.request('/api/state');
  assert.equal(s2.credentials.hasXiaoxiaoToken, true);
  assert.equal(s2.credentials.hasWaimaiToken, true);
  assert.equal(s2.waimaiCooldown.active, true);
  assert.equal(s2.waimaiCooldown.remainingMin, 45);
});
