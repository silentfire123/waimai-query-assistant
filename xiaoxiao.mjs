// 晓晓优选只读采集客户端（Node 与 Android 共用）。
// 协议参考 zhexuan666777888/xiaochan XiaoxiaoHttp.java / XiaoxiaoRatioAdapter.java。
// 必须配置本人抓包的 xx-token；未配置时直接跳过，避免上游返回占位假数据。
import { aesCbcDecryptBase64, fetchUpstream as fetch } from './platform.mjs';
import { isFlashPurchase } from './matcher.mjs';

const BASE_URL = 'https://xxyx-client-api.xiaoxiaoyouxuan.com';
const VERSION = '30610';
const PLATFORM = 'mp-weixin';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090c11)XWEB/11275';
const REFERER = 'https://servicewechat.com/wx70b6bc21adce9cf4/84/page-frame.html';
const DEFAULT_AD_CODE = '320206';
const PAGE_SIZE = 20;
const MAX_PAGES = 10;
const PAGE_PAUSE_MS = 600;

const sleep = (ms, signal) => new Promise(resolve => {
  if (signal?.aborted) return resolve();
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal?.addEventListener?.('abort', done, { once: true });
});
const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const cleanId = v => typeof v === 'string' ? (v.trim() && v.trim() !== '0' ? v.trim() : null) : (Number.isSafeInteger(v) && v > 0 ? String(v) : null);
const inventoryOf = v => { const n = num(v); return n != null && n >= 0 ? n : null; };
const inventoryStateOf = v => { const n = inventoryOf(v); return n === 0 ? 'sold_out' : n == null ? 'unknown' : 'reported_remaining'; };

function normalizeClock(value, allow24 = false) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  if (minute > 59 || (hour > 23 && !(allow24 && hour === 24 && minute === 0))) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseActivityTime(start, end) {
  const s = normalizeClock(start), e = normalizeClock(end, true);
  return s && e && s !== e ? { start: s, end: e, overnight: e < s, timeZone: 'Asia/Shanghai' } : null;
}

function tryExtractUserId(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const raw = atob(token.trim());
    if (raw.startsWith('{') && raw.endsWith('}')) {
      const obj = JSON.parse(raw);
      return cleanId(obj.userId ?? obj.uid ?? obj.id);
    }
  } catch { /* 非 JSON 载荷令牌忽略 */ }
  return null;
}

function isMeituanFoodStore(store) {
  const name = String(store?.name ?? '');
  const abbr = String(store?.platform_abbr ?? '').toLowerCase();
  const plat = String(store?.style?.platform ?? '');
  if (isFlashPurchase({ name, platformName: plat, platformAbbr: abbr })) return false;
  if (['tb', 'taobao', 'ele', 'jd'].includes(abbr)) return false;
  if (plat.includes('饿了么') || plat.includes('京东') || plat.includes('淘宝') || plat.includes('闪购')) return false;
  return true;
}

export function decryptXiaoxiaoPayload(a, b, decrypt = aesCbcDecryptBase64) {
  if (typeof a !== 'string' || !a || typeof b !== 'string' || b.length < 48) {
    throw Object.assign(new Error('晓晓响应密文或密钥流无效'), { code: 'XX_DECRYPT_ERROR' });
  }
  const key = b.slice(0, 32);
  const iv = b.slice(32, 48);
  const plain = decrypt(a, key, iv);
  return JSON.parse(plain);
}

export function parseXiaoxiaoStores(list) {
  const full = [], ratio = [];
  let excludedOtherPlatform = 0, excludedFalseData = 0;
  for (const store of Array.isArray(list) ? list : []) {
    if (!store || typeof store !== 'object' || !store.name) continue;
    if (!isMeituanFoodStore(store)) { excludedOtherPlatform++; continue; }
    const tasks = Array.isArray(store.task_details) ? store.task_details : [];
    if (!tasks.length) continue;

    const storeId = cleanId(store.id);
    const distKm = num(store.distance);
    const distanceMeters = distKm != null && distKm >= 0 ? Math.round(distKm * 1000) : null;
    const address = typeof store.address === 'string' && store.address.trim() ? store.address.trim().slice(0, 160) : null;

    for (const task of tasks) {
      if (!task || typeof task !== 'object') continue;
      if (task.is_false_data === true) { excludedFalseData++; continue; }
      const cashbackType = num(task.cashback_type);
      const cv = num(task.condition_value);
      const rv = num(task.reward_value);
      const condition = typeof task.requirement === 'string' && task.requirement.trim()
        ? task.requirement.trim()
        : num(task.is_praise) === 2 ? '评价+晒图' : '无需反馈';
      const base = {
        name: String(store.name).trim(),
        source: 'xiaoxiao',
        xiaoxiaoStoreId: storeId,
        meituanPoiId: null,
        promotionId: cleanId(task.task_id) ?? storeId,
        distanceMeters,
        address,
        inventory: inventoryOf(task.remaining_quota),
        inventoryState: inventoryStateOf(task.remaining_quota),
        activityTime: parseActivityTime(task.start_time, task.end_time),
        condition,
      };
      if (cashbackType === 1) {
        if (cv == null || cv <= 0) continue;
        ratio.push({
          ...base,
          ratioPercent: cv,
          maxCashback: rv != null && rv > 0 ? rv : null,
        });
      } else {
        if (rv == null || rv <= 0) continue;
        full.push({
          ...base,
          rebateType: cv != null && cv > 0 ? 'threshold' : 'fixed',
          minPay: cv != null && cv > 0 ? cv : null,
          productName: null,
          rebate: rv,
        });
      }
    }
  }
  return { full, ratio, excludedOtherPlatform, excludedFalseData };
}

export async function queryXiaoxiao({
  location,
  token = '',
  hasToken = Boolean(token && String(token).trim()),
  maxPages = MAX_PAGES,
  log = () => {},
  pause = sleep,
  fetchFn = fetch,
  decrypt = aesCbcDecryptBase64,
  signal,
} = {}) {
  const plannedPages = Math.max(1, Math.min(MAX_PAGES, maxPages));
  const stats = {
    plannedPages, requests: 0, retries: 0, uniquePages: 0, duplicatePages: 0,
    rawItems: 0, classifiedItems: 0, eligibleActivities: 0, filteredActivities: 0,
    excludedOtherPlatform: 0, retainedSoldOut: 0, retainedUnknownInventory: 0,
    fullStores: 0, ratioStores: 0, stores: 0, pages: [], stopReason: 'not_requested', partial: true,
  };
  const errors = [], coverage = [];

  if (!hasToken) {
    stats.stopReason = 'token_missing';
    coverage.push('晓晓优选：未配置 xx-token（上游未登录仅返假数据），本次已跳过。');
    return { full: [], ratio: [], errors, coverage, pagination: stats };
  }

  const trimmedToken = typeof token === 'string' ? token.trim() : '';
  const adCode = /^\d{6}$/.test(String(location?.adcode ?? '')) ? String(location.adcode) : DEFAULT_AD_CODE;
  const userId = tryExtractUserId(trimmedToken);
  const full = [], ratio = [];
  const seenKeys = new Set();
  const fullStoreNames = new Set(), ratioStoreNames = new Set(), allStoreNames = new Set();
  let pagePvId = null, requestId = null, emptyRounds = 0;

  stats.stopReason = 'page_limit';
  for (let page = 1; page <= plannedPages; page++) {
    if (signal?.aborted) { stats.stopReason = 'user_stopped'; break; }
    const pageStarted = Date.now();
    try {
      log(`晓晓优选：查询第 ${page} 页…`);
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        page: String(page),
        sort: 'default',
        lat: String(location.lat),
        lng: String(location.lng),
        cate: 'wm',
        version: VERSION,
        is_new_user_zb: '0',
        ab_sort: 'true',
        adCode,
      });
      if (userId) params.set('userId', userId);
      if (pagePvId) params.set('page_pv_id', pagePvId);
      if (requestId) params.set('request_id', requestId);

      const reqHeaders = {
        'xx-platform': PLATFORM,
        'xx-version': VERSION,
        'User-Agent': USER_AGENT,
        referer: REFERER,
      };
      if (trimmedToken) reqHeaders['xx-token'] = trimmedToken;

      const timeoutSignal = AbortSignal.timeout(15000);
      const combinedSignal = signal
        ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : signal)
        : timeoutSignal;

      stats.requests++;
      const response = await fetchFn(`${BASE_URL}/client/index/task/list/v2?${params.toString()}`, {
        method: 'GET',
        headers: reqHeaders,
        signal: combinedSignal,
      });
      const text = await response.text();
      if (!response.ok) {
        const authFail = response.status === 401 || response.status === 403;
        throw Object.assign(
          new Error(authFail ? '晓晓 xx-token 已失效或被拒，请重新抓包更新' : `晓晓接口 HTTP ${response.status}`),
          { code: authFail ? 'XX_AUTH_EXPIRED' : 'UPSTREAM_HTTP', httpStatus: response.status },
        );
      }
      let json;
      try { json = JSON.parse(text); } catch { throw Object.assign(new Error('晓晓接口未返回 JSON'), { code: 'XX_UNAVAILABLE' }); }
      if (Number(json?.code) === 401) {
        throw Object.assign(new Error('晓晓 xx-token 已失效（code=401），请重新抓包更新'), { code: 'XX_AUTH_EXPIRED', upstreamCode: 401 });
      }
      const dataObj = json?.data;
      if (!dataObj?.a || !dataObj?.b) {
        if (page === 1) {
          throw Object.assign(new Error('晓晓接口未返回加密列表，请检查 xx-token 是否有效'), { code: 'XX_UNAVAILABLE', upstreamCode: num(json?.code) ?? undefined });
        }
        stats.stopReason = 'empty_page';
        break;
      }

      const decrypted = decryptXiaoxiaoPayload(dataObj.a, dataObj.b, decrypt);
      const rawList = Array.isArray(decrypted?.list) ? decrypted.list : [];
      if (!rawList.length) {
        stats.stopReason = 'empty_page';
        coverage.push(`晓晓第 ${page} 页返回空列表，停止翻页。`);
        break;
      }

      const parsed = parseXiaoxiaoStores(rawList);
      const beforeNew = seenKeys.size;
      let pageSoldOut = 0, pageUnknownInv = 0;

      for (const row of parsed.full) {
        const key = `f:${row.xiaoxiaoStoreId ?? row.name}:${row.promotionId ?? ''}:${row.minPay ?? ''}:${row.rebate}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        full.push(row);
        fullStoreNames.add(row.xiaoxiaoStoreId ?? row.name);
        allStoreNames.add(row.xiaoxiaoStoreId ?? row.name);
        if (row.inventoryState === 'sold_out') pageSoldOut++;
        if (row.inventoryState === 'unknown') pageUnknownInv++;
      }
      for (const row of parsed.ratio) {
        const key = `r:${row.xiaoxiaoStoreId ?? row.name}:${row.promotionId ?? ''}:${row.ratioPercent}:${row.maxCashback ?? ''}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        ratio.push(row);
        ratioStoreNames.add(row.xiaoxiaoStoreId ?? row.name);
        allStoreNames.add(row.xiaoxiaoStoreId ?? row.name);
        if (row.inventoryState === 'sold_out') pageSoldOut++;
        if (row.inventoryState === 'unknown') pageUnknownInv++;
      }

      const newActivities = seenKeys.size - beforeNew;
      stats.uniquePages++;
      stats.rawItems += rawList.length;
      stats.classifiedItems += parsed.full.length + parsed.ratio.length;
      stats.eligibleActivities += newActivities;
      stats.excludedOtherPlatform += parsed.excludedOtherPlatform;
      stats.retainedSoldOut += pageSoldOut;
      stats.retainedUnknownInventory += pageUnknownInv;
      stats.fullStores = fullStoreNames.size;
      stats.ratioStores = ratioStoreNames.size;
      stats.stores = allStoreNames.size;

      const distances = rawList.map(s => num(s?.distance)).filter(d => d != null && d >= 0).map(d => d * 1000);
      const over5km = distances.filter(d => d > 5000).length;
      const lastDist = distances.length ? distances[distances.length - 1] : null;

      stats.pages.push({
        request: page,
        durationMs: Date.now() - pageStarted,
        rawItems: rawList.length,
        eligibleActivities: newActivities,
        excludedOtherPlatform: parsed.excludedOtherPlatform,
        newActivities,
        totalStores: stats.stores,
      });

      if (newActivities === 0) {
        emptyRounds++;
        if (emptyRounds >= 2) {
          stats.stopReason = 'no_progress';
          coverage.push(`晓晓连续 2 页无新增美团活动，停止于第 ${page} 页。`);
          break;
        }
      } else {
        emptyRounds = 0;
      }

      if (distances.length > 0 && ((lastDist != null && lastDist > 5000 && over5km >= Math.ceil(distances.length / 2)) || over5km === distances.length)) {
        stats.stopReason = 'distance_limit';
        coverage.push(`晓晓第 ${page} 页门店距离超过 5km，停止继续翻页。`);
        break;
      }

      if (typeof decrypted.pagePvId === 'string' && decrypted.pagePvId) pagePvId = decrypted.pagePvId;
      if (typeof decrypted.requestId === 'string' && decrypted.requestId) requestId = decrypted.requestId;
      if (page < plannedPages && !signal?.aborted) await pause(PAGE_PAUSE_MS, signal);
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError') {
        stats.stopReason = 'user_stopped';
        break;
      }
      errors.push({
        source: 'xiaoxiao',
        code: e.code || 'XX_UNAVAILABLE',
        message: e.message || '晓晓请求失败，已保留已获取数据',
        ...(Number.isSafeInteger(e.upstreamCode) ? { upstreamCode: e.upstreamCode } : {}),
      });
      stats.stopReason = e.code === 'XX_AUTH_EXPIRED' ? 'auth_required' : 'error';
      break;
    }
  }

  stats.partial = !['empty_page', 'distance_limit', 'no_progress'].includes(stats.stopReason);
  coverage.push(`晓晓优选：请求 ${stats.requests} 页，取得美团满返 ${stats.fullStores} 家、比例返 ${stats.ratioStores} 家（已过滤非美团/闪购 ${stats.excludedOtherPlatform} 家）。`);
  return { full, ratio, errors, coverage, pagination: stats };
}
