// 歪麦霸王餐只读采集客户端 + 45 分钟防封硬冷却（Node 与 Android 共用）。
// 协议参考 zhexuan666777888/xiaochan WmmtHttp.java / WmmtServiceImpl.java。
// 重要防封边界：歪麦实测高频轮询会直接永封账号，强制执行 45 分钟持久化硬冷却，
// 冷却期内绝不发出任何歪麦网络请求，同位置直接复用上次缓存。
import { aesEcbEncryptBase64, aesEcbDecryptBase64, rsaEncryptBase64, rsaDecryptBase64, readResourceJson, fetchUpstream as fetch } from './platform.mjs';
import { isFlashPurchase } from './matcher.mjs';

export const WAIMAI_COOLDOWN_MS = 45 * 60 * 1000;

const SOURCE_PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\n'
  + 'MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAKoR8mX0rGKLqzcWmOzbfj64K8ZIgOdHnzkXSOVOZbFu/TJhZ7rFAN+eaGkl3C4buccQd/EjEsj9ir7ijT7h96MCAwEAAQ==\n'
  + '-----END PUBLIC KEY-----';

const SOURCE_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\n'
  + 'MIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6AgEAAkEAmc3CuPiGL/LcIIm7zryCEIbl1SPzBkr75E2VMtxegyZ1lYRD+7TZGAPkvIsBcaMs6Nsy0L78n2qh+lIZMpLH8wIDAQABAkEAk82Mhz0tlv6IVCyIcw/s3f0E+WLmtPFyR9/WtV3Y5aaejUkU60JpX4m5xNR2VaqOLTZAYjW8Wy0aXr3zYIhhQQIhAMfqR9oFdYw1J9SsNc+CrhugAvKTi0+BF6VoL6psWhvbAiEAxPPNTmrkmrXwdm/pQQu3UOQmc2vCZ5tiKpW10CgJi8kCIFGkL6utxw93Ncj4exE/gPLvKcT+1Emnoox+O9kRXss5AiAMtYLJDaLEzPrAWcZeeSgSIzbL+ecokmFKSDDcRske6QIgSMkHedwND1olF8vlKsJUGK3BcdtM8w4Xq7BpSBwsloE=\n'
  + '-----END PRIVATE KEY-----';

const SIGN_AES_KEY = 'asdf545asdf4545d';
const LEGACY_AES_KEY = 'jnd674751fh6fkgu';
const CONFIG_URL = 'https://fz-gateway.waimaimingtang.com/api/api/v2/index/newServiceConfig';
const SHOP_LIST_URL = 'https://wmapp-api-v2.waimaimingtang.com/api/bwc/waimaimt-web-bwc/shopIndex/getShopList';
const REFERER = 'https://servicewechat.com/wx5762f23d920ad9e5/346/page-frame.html';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541c18) XWEB/25297';
const MAX_PAGES = 3;
const PAGE_PAUSE_MS = 900;
const KEY_FAILURE_BACKOFF_MS = 5 * 60 * 1000;

let cachedPublicKey = SOURCE_PUBLIC_KEY;
let cachedPrivateKey = SOURCE_PRIVATE_KEY;
let lastKeyFailureAt = 0;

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
const makeSignal = (signal, timeoutMs) => {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : signal) : timeoutSignal;
};
const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const cleanId = v => typeof v === 'string' ? (v.trim() && v.trim() !== '0' ? v.trim() : null) : (Number.isSafeInteger(v) && v > 0 ? String(v) : null);
const inventoryOf = v => { const n = num(v); return n != null && n >= 0 ? n : null; };
const inventoryStateOf = v => { const n = inventoryOf(v); return n === 0 ? 'sold_out' : n == null ? 'unknown' : 'reported_remaining'; };

function randomString(len) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function randomDigits(len) {
  let out = '';
  for (let i = 0; i < len; i++) out += String(Math.floor(Math.random() * 10));
  return out;
}

function parseDistanceMeters(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw);
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.endsWith('km')) {
    const v = Number(s.slice(0, -2).trim());
    return Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : null;
  }
  if (s.endsWith('m')) {
    const v = Number(s.slice(0, -1).trim());
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  }
  const v = Number(s);
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

function parseReleaseTime(raw) {
  if (typeof raw !== 'string') return null;
  const m = /(\d{1,2}:\d{2})(?::\d{2})?\s*-\s*(\d{1,2}:\d{2})(?::\d{2})?/.exec(raw.trim());
  if (!m) return null;
  const norm = (v, end = false) => {
    const [h, min] = v.split(':').map(Number);
    if (min > 59 || (h > 23 && !(end && h === 24 && min === 0))) return null;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  };
  const start = norm(m[1]), end = norm(m[2], true);
  return start && end && start !== end ? { start, end, overnight: end < start, timeZone: 'Asia/Shanghai' } : null;
}

function mealCondition(mealType) {
  return ({
    overbear_food_no_evaluate: '无需品鉴意见',
    return_money_food: '无需品鉴意见',
    overbear_food_evaluate: '需品鉴意见',
    overbear_food_picture_evaluate: '需品鉴意见',
    overbear_food_star_picture: '需星级带图',
    overbear_food_star_word: '需星级文字',
    overbear_food_word_picture: '需文字带图',
  })[mealType] ?? '未知';
}

function isMeituanFoodSku(shopName, platformName, skuPlatform, shopPlatformType) {
  if (shopPlatformType === 3) return false;
  if (isFlashPurchase({ name: shopName, platformName, platformAbbr: skuPlatform })) return false;
  const p = String(skuPlatform ?? '').toLowerCase();
  const pname = String(platformName ?? '');
  if (p === 'ele' || p === 'jd' || p === 'tb' || p === 'taobao') return false;
  if (pname.includes('饿了么') || pname.includes('京东') || pname.includes('淘宝') || pname.includes('闪购')) return false;
  return p === 'meituan' || (!p && pname.includes('美团'));
}

function buildCommonHeaders(token, city, aesEncrypt, nowMs) {
  const nonce = randomDigits(16);
  const timestamp = String(nowMs);
  const headers = {
    application: 'overbear_one',
    nonce,
    timestamp,
    sign: aesEncrypt(timestamp + nonce, SIGN_AES_KEY),
    city: encodeURIComponent(city || '长沙市'),
    appversion: '1.1.175',
    Referer: REFERER,
    'User-Agent': USER_AGENT,
    'content-type': 'application/json',
  };
  if (token) headers.token = token;
  return headers;
}

export function parseWaimaiPage(responseJson) {
  const code = Number(responseJson?.code);
  if (code !== 200) {
    const msg = String(responseJson?.msg ?? responseJson?.message ?? '').slice(0, 120);
    if (code === 4000010 || msg.includes('请登录')) {
      throw Object.assign(new Error('歪麦 token 已失效或要求登录（4000010），请重新抓包更新'), {
        code: 'WM_AUTH_EXPIRED', upstreamCode: code || 4000010,
      });
    }
    throw Object.assign(new Error(`歪麦业务错误（code=${code}）`), {
      code: 'WM_UNAVAILABLE', upstreamCode: Number.isFinite(code) ? code : undefined,
    });
  }
  const dataNode = responseJson?.data ?? {};
  const scrollPageData = dataNode.scrollPageData ?? null;
  const list = Array.isArray(dataNode.data) ? dataNode.data : [];
  const full = [], ratio = [];
  let excludedOtherPlatform = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object' || !item.shopName) continue;
    const shopName = String(item.shopName).trim();
    const storeId = cleanId(item.id);
    const distanceMeters = parseDistanceMeters(item.distance);
    const rawAddr = item.shopAddress ?? item.address;
    const address = typeof rawAddr === 'string' && rawAddr.trim() ? rawAddr.trim().slice(0, 160) : null;
    const platformName = item.takeawayPlatformList?.[0]?.takeawayPlatformName ?? '';
    const shopPlatformType = num(item.shopPlatformType);
    if (shopPlatformType === 3 || isFlashPurchase({ name: shopName, platformName })) {
      excludedOtherPlatform++;
      continue;
    }
    const skus = Array.isArray(item.overbearfoodList) ? item.overbearfoodList : [];
    for (const sku of skus) {
      if (!sku || typeof sku !== 'object') continue;
      if (!isMeituanFoodSku(shopName, platformName, sku.takeawayPlatform, shopPlatformType)) {
        excludedOtherPlatform++;
        continue;
      }
      const base = {
        name: shopName,
        source: 'waimai',
        waimaiStoreId: storeId,
        meituanPoiId: null,
        promotionId: cleanId(sku.id) ?? storeId,
        distanceMeters,
        address,
        inventory: inventoryOf(sku.surplusNumber),
        inventoryState: inventoryStateOf(sku.surplusNumber),
        activityTime: parseReleaseTime(sku.releaseTimeQuantum),
        condition: mealCondition(sku.mealType),
      };
      const meituanRatio = num(sku.meituanRatio);
      const maxGrade = sku.maxGradeRebate && typeof sku.maxGradeRebate === 'object' ? sku.maxGradeRebate : null;
      const isRatio = shopPlatformType === 2 && meituanRatio != null && meituanRatio > 0;

      if (isRatio) {
        const maxReturn = num(sku.maxReturnMoney);
        ratio.push({
          ...base,
          ratioPercent: meituanRatio,
          maxCashback: maxReturn != null && maxReturn > 0 ? maxReturn : null,
        });
      } else if (maxGrade) {
        const fullMoney = num(maxGrade.fullMoney);
        const rawRebate = num(maxGrade.rebateMoney);
        const vipComp = num(sku.vipCompensationMoney) ?? 0;
        if (rawRebate == null) continue;
        // 普通用户真实返现 = rebateMoney - vipCompensationMoney（避免按会员价算高）
        const netRebate = Math.round(Math.max(0, rawRebate - vipComp) * 100) / 100;
        if (netRebate <= 0) continue;
        full.push({
          ...base,
          rebateType: fullMoney != null && fullMoney > 0 ? 'threshold' : 'fixed',
          minPay: fullMoney != null && fullMoney > 0 ? fullMoney : null,
          productName: null,
          rebate: netRebate,
        });
      }
    }
  }

  return { full, ratio, scrollPageData, rawCount: list.length, excludedOtherPlatform, rawList: list };
}

async function ensureKeys({ token, city, fetchFn, aesEncrypt, aesDecrypt, now, signal }) {
  if (signal?.aborted) return;
  if (now() - lastKeyFailureAt < KEY_FAILURE_BACKOFF_MS) return;
  try {
    const reqJson = JSON.stringify({ json: aesEncrypt(JSON.stringify({ city: city || '' }), LEGACY_AES_KEY) });
    const headers = buildCommonHeaders(token, city, aesEncrypt, now());
    const resp = await fetchFn(CONFIG_URL, { method: 'POST', headers, body: reqJson, signal: makeSignal(signal, 5000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const outer = JSON.parse(await resp.text());
    if (Number(outer?.code) !== 1 || !outer?.data) throw new Error('newServiceConfig code!=1');
    const data = JSON.parse(aesDecrypt(outer.data, LEGACY_AES_KEY));
    if (data?.publicKey && data?.privateKey) {
      cachedPublicKey = data.publicKey;
      cachedPrivateKey = data.privateKey;
    }
  } catch (e) {
    if (signal?.aborted || e?.name === 'AbortError') return;
    // 5 分钟冷却，降级沿用源码兜底密钥，避免每次拉取卡死
    lastKeyFailureAt = now();
  }
}

export function resetWaimaiKeyState() {
  cachedPublicKey = SOURCE_PUBLIC_KEY;
  cachedPrivateKey = SOURCE_PRIVATE_KEY;
  lastKeyFailureAt = 0;
}

export async function queryWaimai({
  location,
  locationKey = null,
  token = '',
  hasToken = Boolean(token && String(token).trim()),
  tokenFingerprint = '',
  cache = null,
  cooldownMs = WAIMAI_COOLDOWN_MS,
  maxPages = MAX_PAGES,
  clock = Date.now,
  log = () => {},
  pause = sleep,
  fetchFn = fetch,
  cryptoOps = {},
  signal,
} = {}) {
  const aesEncrypt = cryptoOps.aesEcbEncryptBase64 ?? aesEcbEncryptBase64;
  const aesDecrypt = cryptoOps.aesEcbDecryptBase64 ?? aesEcbDecryptBase64;
  const rsaEncrypt = cryptoOps.rsaEncryptBase64 ?? rsaEncryptBase64;
  const rsaDecrypt = cryptoOps.rsaDecryptBase64 ?? rsaDecryptBase64;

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
    coverage.push('歪麦霸王餐：未配置 token，本次已跳过（配置后默认启用 45 分钟防封冷却）。');
    return { full: [], ratio: [], errors, coverage, pagination: stats, nextCache: cache, cooldownInfo: { status: 'token_missing' } };
  }

  const nowMs = clock();
  const nextAllowedAt = Number(cache?.nextAllowedAt) || 0;
  // 若之前是因为旧 token 失效（4000010）进入冷却，且用户刚刚换了新 token，允许立刻验证新 token 一次
  const replacedExpiredToken = cache?.lastErrorCode === 'WM_AUTH_EXPIRED'
    && tokenFingerprint
    && cache?.tokenFingerprint
    && cache.tokenFingerprint !== tokenFingerprint;

  if (nextAllowedAt > nowMs && !replacedExpiredToken) {
    const remainingMs = nextAllowedAt - nowMs;
    const remainingMin = Math.max(1, Math.ceil(remainingMs / 60000));
    const sameLocation = locationKey != null && cache?.locationKey === locationKey;
    const sameToken = !tokenFingerprint || !cache?.tokenFingerprint || cache.tokenFingerprint === tokenFingerprint;
    if (sameLocation && sameToken && (Array.isArray(cache?.full) || Array.isArray(cache?.ratio))) {
      const full = Array.isArray(cache.full) ? cache.full : [];
      const ratio = Array.isArray(cache.ratio) ? cache.ratio : [];
      const fullIds = new Set(full.map(a => a.waimaiStoreId ?? a.name));
      const ratioIds = new Set(ratio.map(a => a.waimaiStoreId ?? a.name));
      const allIds = new Set([...fullIds, ...ratioIds]);
      stats.stopReason = 'cooldown_cached';
      stats.partial = false;
      stats.fullStores = fullIds.size;
      stats.ratioStores = ratioIds.size;
      stats.stores = allIds.size;
      coverage.push(`歪麦霸王餐：处于 45 分钟防封冷却期，已直接复用上次缓存（满返 ${stats.fullStores} 家、比例返 ${stats.ratioStores} 家），约 ${remainingMin} 分钟后可再次拉取。`);
      return {
        full, ratio, errors, coverage, pagination: stats,
        nextCache: cache,
        cooldownInfo: { status: 'cooldown_cached', cachedAt: cache.fetchedAtIso ?? null, nextAllowedAt, remainingMs, remainingMin },
      };
    }
    stats.stopReason = 'cooldown_skipped';
    coverage.push(`歪麦霸王餐：处于 45 分钟防封冷却期（约 ${remainingMin} 分钟后可再次拉取），为防止账号被封本次已跳过网络请求。`);
    return {
      full: [], ratio: [], errors, coverage, pagination: stats,
      nextCache: cache,
      cooldownInfo: { status: 'cooldown_skipped', cachedAt: cache?.fetchedAtIso ?? null, nextAllowedAt, remainingMs, remainingMin },
    };
  }

  if (signal?.aborted) {
    stats.stopReason = 'user_stopped';
    coverage.push('歪麦霸王餐：用户已停止查询，未再发起请求');
    return { full: [], ratio: [], errors, coverage, pagination: stats, nextCache: cache, cooldownInfo: null };
  }

  const trimmedToken = typeof token === 'string' ? token.trim() : '';
  let city = typeof location?.city === 'string' && location.city.trim() ? location.city.trim() : '';
  if (!city && location?.adcode != null) {
    try {
      const cities = await readResourceJson('cities.json');
      const found = cities?.[String(location.adcode)];
      if (typeof found === 'string' && found.trim()) city = found.trim();
    } catch { /* 忽略城市映射读取异常 */ }
  }
  if (!city) city = '长沙市';

  await ensureKeys({ token: trimmedToken, city, fetchFn, aesEncrypt, aesDecrypt, now: clock, signal });

  if (signal?.aborted) {
    stats.stopReason = 'user_stopped';
    coverage.push('歪麦霸王餐：用户已停止查询，未再发起请求');
    return { full: [], ratio: [], errors, coverage, pagination: stats, nextCache: cache, cooldownInfo: null };
  }

  const full = [], ratio = [];
  const seenKeys = new Set();
  const fullStoreIds = new Set(), ratioStoreIds = new Set(), allStoreIds = new Set();
  let scrollPageData = null, emptyRounds = 0, lastErrorCode = null;
  stats.stopReason = 'page_limit';

  for (let page = 1; page <= plannedPages; page++) {
    if (signal?.aborted) { stats.stopReason = 'user_stopped'; break; }
    const pageStarted = clock();
    try {
      log(`歪麦霸王餐：查询第 ${page} 页（45 分钟防封保护）…`);
      const params = {
        userLongitude: String(location.lng),
        userLatitude: String(location.lat),
        city,
        limit: 30,
        sortWay: 'comprehensive',
        categoryId: '',
        shopName: null,
        secKillFlag: 1,
        signUpFlag: 2,
        highRebatesFlag: 0,
        noCommentFlag: 0,
        takeawayPlatform: '',
        userTypes: [1, 2, 3],
        packageType: '',
        scrollPageData,
        threeKmFlag: '',
        tabType: 'bwc',
      };
      const aesKey = randomString(32);
      const encryptedBody = aesEncrypt(JSON.stringify(params), aesKey);
      const encryptKeyHeader = rsaEncrypt(btoa(aesKey), cachedPublicKey);
      const headers = buildCommonHeaders(trimmedToken, city, aesEncrypt, clock());
      headers['encrypt-key'] = encryptKeyHeader;

      stats.requests++;
      const response = await fetchFn(SHOP_LIST_URL, {
        method: 'POST',
        headers,
        body: encryptedBody,
        signal: makeSignal(signal, 15000),
      });
      const resBody = await response.text();
      if (!response.ok) {
        throw Object.assign(new Error(`歪麦接口 HTTP ${response.status}`), { code: 'UPSTREAM_HTTP', httpStatus: response.status });
      }
      const resEncryptKey = response.headers?.get?.('encrypt-key') || response.headers?.get?.('Encrypt-Key');
      let decryptedText = resBody;
      if (resEncryptKey) {
        try {
          const base64AesKey = rsaDecrypt(resEncryptKey, cachedPrivateKey);
          const responseAesKey = atob(base64AesKey.trim());
          decryptedText = aesDecrypt(resBody, responseAesKey);
        } catch (err) {
          throw Object.assign(new Error('歪麦响应解密失败，请稍后重试'), { code: 'WM_DECRYPT_ERROR', cause: err });
        }
      }
      let json;
      try { json = JSON.parse(decryptedText); } catch {
        throw Object.assign(new Error('歪麦响应不是有效 JSON'), { code: 'WM_UNAVAILABLE' });
      }
      const parsed = parseWaimaiPage(json);
      if (!parsed.rawCount) {
        stats.stopReason = 'empty_page';
        break;
      }

      const beforeNew = seenKeys.size;
      let pageSoldOut = 0, pageUnknownInv = 0;
      for (const row of parsed.full) {
        const key = `f:${row.waimaiStoreId ?? row.name}:${row.promotionId ?? ''}:${row.minPay ?? ''}:${row.rebate}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        full.push(row);
        fullStoreIds.add(row.waimaiStoreId ?? row.name);
        allStoreIds.add(row.waimaiStoreId ?? row.name);
        if (row.inventoryState === 'sold_out') pageSoldOut++;
        if (row.inventoryState === 'unknown') pageUnknownInv++;
      }
      for (const row of parsed.ratio) {
        const key = `r:${row.waimaiStoreId ?? row.name}:${row.promotionId ?? ''}:${row.ratioPercent}:${row.maxCashback ?? ''}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        ratio.push(row);
        ratioStoreIds.add(row.waimaiStoreId ?? row.name);
        allStoreIds.add(row.waimaiStoreId ?? row.name);
        if (row.inventoryState === 'sold_out') pageSoldOut++;
        if (row.inventoryState === 'unknown') pageUnknownInv++;
      }

      const newActivities = seenKeys.size - beforeNew;
      stats.uniquePages++;
      stats.rawItems += parsed.rawCount;
      stats.classifiedItems += parsed.full.length + parsed.ratio.length;
      stats.eligibleActivities += newActivities;
      stats.excludedOtherPlatform += parsed.excludedOtherPlatform;
      stats.retainedSoldOut += pageSoldOut;
      stats.retainedUnknownInventory += pageUnknownInv;
      stats.fullStores = fullStoreIds.size;
      stats.ratioStores = ratioStoreIds.size;
      stats.stores = allStoreIds.size;

      const distances = parsed.rawList.map(s => parseDistanceMeters(s?.distance)).filter(d => d != null);
      const over5km = distances.filter(d => d > 5000).length;
      const lastDist = distances.length ? distances[distances.length - 1] : null;

      stats.pages.push({
        request: page,
        durationMs: clock() - pageStarted,
        rawItems: parsed.rawCount,
        eligibleActivities: newActivities,
        excludedOtherPlatform: parsed.excludedOtherPlatform,
        newActivities,
        totalStores: stats.stores,
      });

      if (newActivities === 0) {
        emptyRounds++;
        if (emptyRounds >= 2) {
          stats.stopReason = 'no_progress';
          break;
        }
      } else {
        emptyRounds = 0;
      }

      if (distances.length > 0 && lastDist != null && lastDist > 5000 && (over5km * 3 >= distances.length || lastDist > 8000)) {
        stats.stopReason = 'distance_limit';
        break;
      }

      if (!parsed.scrollPageData) {
        stats.stopReason = 'upstream_end';
        break;
      }
      scrollPageData = parsed.scrollPageData;
      if (page < plannedPages && !signal?.aborted) await pause(PAGE_PAUSE_MS, signal);
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError') {
        stats.stopReason = 'user_stopped';
        break;
      }
      lastErrorCode = e.code || 'WM_UNAVAILABLE';
      errors.push({
        source: 'waimai',
        code: lastErrorCode,
        message: e.message || '歪麦请求失败，已停止本轮请求',
        ...(Number.isSafeInteger(e.upstreamCode) ? { upstreamCode: e.upstreamCode } : {}),
      });
      stats.stopReason = e.code === 'WM_AUTH_EXPIRED' ? 'auth_required' : 'error';
      break;
    }
  }

  if (stats.requests === 0 && stats.stopReason === 'user_stopped') {
    coverage.push('歪麦霸王餐：用户已停止查询，未再发起请求');
    return { full: [], ratio: [], errors, coverage, pagination: stats, nextCache: cache, cooldownInfo: null };
  }

  const finishedMs = clock();
  const nextCooldownAt = finishedMs + cooldownMs;
  const fetchedAtIso = new Date(finishedMs).toISOString();
  // 无论本次成败都锁定 45 分钟冷却（若拿到新数据则写入缓存；若全失败但旧缓存同位置仍保留旧数据仅更新冷却时间）
  const hasNewData = full.length > 0 || ratio.length > 0;
  const preserveOldData = !hasNewData && cache?.locationKey === locationKey && cache?.tokenFingerprint === tokenFingerprint;
  const nextCache = {
    lastFetchAt: finishedMs,
    nextAllowedAt: nextCooldownAt,
    fetchedAtIso: hasNewData ? fetchedAtIso : (preserveOldData ? cache.fetchedAtIso : fetchedAtIso),
    locationKey,
    tokenFingerprint,
    lastErrorCode,
    full: hasNewData ? full : (preserveOldData ? (cache.full ?? []) : []),
    ratio: hasNewData ? ratio : (preserveOldData ? (cache.ratio ?? []) : []),
  };

  stats.partial = !['upstream_end', 'empty_page', 'distance_limit', 'no_progress'].includes(stats.stopReason);
  coverage.push(`歪麦霸王餐：请求 ${stats.requests} 页，取得美团满返 ${stats.fullStores} 家、比例返 ${stats.ratioStores} 家；已启动 45 分钟防封冷却。`);
  return {
    full, ratio, errors, coverage, pagination: stats, nextCache,
    cooldownInfo: { status: 'fresh', cachedAt: fetchedAtIso, nextAllowedAt: nextCooldownAt, remainingMs: cooldownMs, remainingMin: Math.ceil(cooldownMs / 60000) },
  };
}
