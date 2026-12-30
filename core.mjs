// 只读采集与比对核心（兼容原 PoC CLI）: 小蚕 + 晓晓优选 + 歪麦霸王餐（美团满返 × 比例返）。Node.js 20+，无依赖。
// 请求头参考 lyrric/xiaochan 3eb3bd3；晓晓/歪麦与跨平台匹配参考 zhexuan666777888/xiaochan；不使用作者身份。
import { md5, randomUUID, getConfig, readLegacyLocation, readResourceJson, fetchUpstream as fetch } from './platform.mjs';
import { matchCrossPlatformCandidate, isFlashPurchase } from './matcher.mjs';

const VERSION = '3.21.7.82';
const FEED_SERVICE = 'SilkwormFusion';
const FEED_METHOD = 'FusionService.GetFeedPromotions';
const RATIO_SERVICE = 'SilkwormRcs';
const RATIO_METHOD = 'SilkwormRcsService.MeituanShangjinGetPoiList';
const PAGE_SIZE = 30;
export const XIAOCHAN_SUB_CATEGORY_LABELS = Object.freeze({ 4: '小吃', 10: '饮品', 3: '面包甜点' });
export const XIAOCHAN_SUB_CATEGORY_IDS = Object.freeze([4, 10, 3]);
export const SEARCH_RADIUS_OPTIONS = Object.freeze([0, 3000, 5000, 10000]);
const EARTH_RADIUS_METERS = 6371008.8;

export function normalizeSearchRadius(input, { strict = false } = {}) {
  if (input == null || input === '' || input === 0 || input === '0') return 0;
  const n = typeof input === 'number' ? input : (typeof input === 'string' && /^\d+$/.test(input.trim()) ? Number(input.trim()) : NaN);
  if (Number.isInteger(n) && SEARCH_RADIUS_OPTIONS.includes(n)) return n;
  if (strict) throw new Error('周边扩搜范围仅支持默认（0）、3 公里（3000）、5 公里（5000）或 10 公里（10000）');
  return 0;
}

export function haversineMeters(a, b) {
  if (!a || !b || !Number.isFinite(a.lat) || !Number.isFinite(a.lng) || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return null;
  const rad = Math.PI / 180;
  const lat1 = a.lat * rad, lat2 = b.lat * rad;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, h))));
}

function offsetPoint(origin, meters, bearingRad) {
  const angle = meters / EARTH_RADIUS_METERS;
  const phi = origin.lat * Math.PI / 180;
  const lat2 = Math.asin(Math.sin(phi) * Math.cos(angle) + Math.cos(phi) * Math.sin(angle) * Math.cos(bearingRad));
  const lng2 = origin.lng * Math.PI / 180 + Math.atan2(
    Math.sin(bearingRad) * Math.sin(angle) * Math.cos(phi),
    Math.cos(angle) - Math.sin(phi) * Math.sin(lat2),
  );
  return {
    lat: Math.round((lat2 * 180 / Math.PI) * 1e6) / 1e6,
    lng: Math.round((((lng2 * 180 / Math.PI) + 540) % 360 - 180) * 1e6) / 1e6,
    offsetMeters: Math.round(meters),
  };
}

export function buildSearchPoints(origin, radiusMeters = 0) {
  const center = { lat: Number(origin.lat), lng: Number(origin.lng), offsetMeters: 0 };
  const radius = normalizeSearchRadius(radiusMeters);
  const points = [center];
  const addRing = (distance, count, startDeg = 0) => {
    for (let i = 0; i < count; i++) {
      points.push(offsetPoint(center, distance, (startDeg + i * (360 / count)) * Math.PI / 180));
    }
  };
  if (radius === 3000) addRing(1800, 4, 0);
  else if (radius === 5000) addRing(3000, 8, 0);
  else if (radius === 10000) {
    addRing(3500, 6, 0);
    addRing(7000, 12, 15);
  }
  return points;
}

function extractPoint(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const sources = [obj.location, obj.store?.location, obj.store, obj];
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const lat = number(src.lat ?? src.latitude ?? src.shopLat ?? src.shopLatitude);
    const lng = number(src.lng ?? src.lon ?? src.longitude ?? src.shopLng ?? src.shopLon ?? src.shopLongitude);
    if (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)) {
      return { lat, lng };
    }
  }
  return null;
}

function resolveRowDistance(rawDistance, itemPoint, queryOrigin, pointOffsetMeters) {
  if (queryOrigin && itemPoint) {
    const exact = haversineMeters(queryOrigin, itemPoint);
    if (exact != null) return exact;
  }
  const parsed = parseDistanceMeters(rawDistance);
  if (parsed == null) return null;
  return pointOffsetMeters > 0 ? Math.round(Math.hypot(parsed, pointOffsetMeters)) : parsed;
}
export function normalizeXiaochanFilters(input, { strict = false } = {}) {
  if (input == null) return { onlyGrabbableNow: false, subCategories: [] };
  if (typeof input !== 'object' || Array.isArray(input)) {
    if (strict) throw new Error('小蚕筛选参数格式无效');
    return { onlyGrabbableNow: false, subCategories: [] };
  }
  if (strict && input.onlyGrabbableNow !== undefined && typeof input.onlyGrabbableNow !== 'boolean') {
    throw new Error('「仅拉此刻可抢」开关参数须为布尔值');
  }
  const onlyGrabbableNow = input.onlyGrabbableNow === true;
  const subCategories = [];
  if (input.subCategories !== undefined) {
    if (!Array.isArray(input.subCategories)) {
      if (strict) throw new Error('品类筛选参数须为数组');
    } else {
      const seen = new Set();
      for (const item of input.subCategories) {
        const n = typeof item === 'number' && Number.isInteger(item) ? item : null;
        if (n == null || !XIAOCHAN_SUB_CATEGORY_IDS.includes(n)) {
          if (strict) throw new Error('品类筛选仅支持小吃（4）、饮品（10）和面包甜点（3）');
          continue;
        }
        if (!seen.has(n)) { seen.add(n); subCategories.push(n); }
      }
    }
  }
  return { onlyGrabbableNow, subCategories };
}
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
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s·・、，,。._/\\|—-]+/g, '');
export function normalizeUiPrefs(input, { partial = false } = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  if (!partial || Object.hasOwn(src, 'theme')) {
    if (src.theme === 'dark' || src.theme === 'light') out.theme = src.theme;
    else if (!partial) out.theme = 'light';
  }
  if (!partial || Object.hasOwn(src, 'favorites')) {
    if (Array.isArray(src.favorites)) {
      const seen = new Set();
      const list = [];
      for (const item of src.favorites) {
        if (typeof item !== 'string') continue;
        const key = normalize(item);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        list.push(key);
        if (list.length >= 300) break;
      }
      out.favorites = list;
    } else if (!partial) {
      out.favorites = [];
    }
  }
  if (!partial || Object.hasOwn(src, 'savedSearches')) {
    if (Array.isArray(src.savedSearches)) {
      const seen = new Set();
      const list = [];
      for (const item of src.savedSearches) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed || trimmed.length > 80 || seen.has(trimmed)) continue;
        seen.add(trimmed);
        list.push(trimmed);
        if (list.length >= 16) break;
      }
      out.savedSearches = list;
    } else if (!partial) {
      out.savedSearches = [];
    }
  }
  if (!partial || Object.hasOwn(src, 'searchRadiusMeters')) {
    if (!partial) {
      out.searchRadiusMeters = normalizeSearchRadius(src.searchRadiusMeters);
    } else {
      try { out.searchRadiusMeters = normalizeSearchRadius(src.searchRadiusMeters, { strict: true }); } catch { /* ignore invalid value in partial mode */ }
    }
  }
  return out;
}
const number = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const id = value => typeof value === 'string' ? value.trim() && value.trim() !== '0' ? value.trim() : null : Number.isSafeInteger(value) && value > 0 ? String(value) : null;
// 金额只接受明确的数值或非空数字字符串；布尔值、对象不能被隐式转换为返现。
const amount = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? number(value) : null;
// 0 是明确无名额；负数、空值、布尔值或畸形值均是未知，不据此剔除活动。
const inventory = value => amount(value) != null && amount(value) >= 0 ? amount(value) : null;
const inventoryState = value => inventory(value) === 0 ? 'sold_out' : inventory(value) == null ? 'unknown' : 'reported_remaining';
const escape = value => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const upstreamMessage = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[A-Za-z0-9+/_=-]{24,}/g, '<REDACTED>').replace(/\s+/g, ' ').trim().slice(0, 160);

const cleanAddress = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : null;

const parseDistanceMeters = value => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  const kmMatch = /^(?:约)?(\d+(?:\.\d+)?)(?:km|公里|千米)$/.exec(s);
  if (kmMatch) { const v = Number(kmMatch[1]); return Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : null; }
  const mMatch = /^(?:约)?(\d+(?:\.\d+)?)(?:m|米)$/.exec(s);
  if (mMatch) { const v = Number(mMatch[1]); return Number.isFinite(v) && v >= 0 ? Math.round(v) : null; }
  const v = Number(s);
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
};

// 只接纳接口明确返回的活动时刻；营业时间、缺失值和相同时刻不推断成全天。
function activityTime(row) {
  const clock = (value, end = false) => {
    if (typeof value !== 'string' || !/^\d{1,2}:\d{2}$/.test(value)) return null;
    const [hour, minute] = value.split(':').map(Number);
    if (minute > 59 || hour > 23 && !(end && hour === 24 && minute === 0)) return null;
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  };
  const start = clock(row.start_time_hour), end = clock(row.end_time_hour, true);
  return start && end && start !== end ? { start, end, overnight: end < start, timeZone: 'Asia/Shanghai' } : null;
}

function fullRows(items, { origin = null } = {}) {
  return items.filter(p => Number(p.meituan_status) === 1 && p.store?.name
    && !isFlashPurchase({ name: p.store.name })
    && amount(p.meituan_user_rebate) > 0).map(p => {
      const point = extractPoint(p);
      const offsetMeters = Number.isFinite(p._queryOffsetMeters) ? p._queryOffsetMeters : 0;
      const distanceMeters = resolveRowDistance(p.store.distance ?? p.distance ?? p.delivery_distance, point, origin, offsetMeters);
      return {
        name: p.store.name, source: 'xiaochan',
        xiaochanStoreId: id(p.store.store_id), // 不能和 wm_poi_id 跨命名空间比较。
        meituanPoiId: id(p.meituan_poi_id ?? p.store.meituan_poi_id ?? p.store.wm_poi_id),
        promotionId: id(p.promotion_id),
        distanceMeters,
        ...(point ? { lat: point.lat, lng: point.lng } : {}),
        address: cleanAddress(p.store.address ?? p.address),
        rebateType: amount(p.meituan_order_money) > 0 ? 'threshold' : 'fixed',
        minPay: amount(p.meituan_order_money) > 0 ? Number(p.meituan_order_money) / 100 : null,
        productName: typeof p.store_product?.name === 'string' ? p.store_product.name.trim() : null,
        rebate: Number(p.meituan_user_rebate) / 100,
        inventory: inventory(p.meituan_left_number), inventoryState: inventoryState(p.meituan_left_number),
        activityTime: activityTime(p),
        condition: ({ 99: '无需评价', 2: '图文评价' })[p.rebate_condition] ?? `条件码 ${p.rebate_condition ?? '未知'}`,
      };
    });
}

function ratioCondition(a) {
  if (a.rebate_condition != null && a.rebate_condition !== '') {
    const rc = Number(a.rebate_condition);
    if (rc === 99) return '无需评价';
    if (rc === 2) return '图文评价';
    if (rc === 1) return '文字评价';
    if (rc === 6) return '图片评价';
    if (rc === 0) return '需核对评价要求';
    return `条件码 ${a.rebate_condition}`;
  }
  return ({ 1: '无需评价', 2: '图文评价' })[a.plan_activity_type] ?? `条件码 ${a.plan_activity_type ?? '未知'}`;
}

function ratioRows(items, { origin = null } = {}) {
  return items.filter(p => p.name && !isFlashPurchase({ name: p.name })).flatMap(p => {
    const point = extractPoint(p);
    const offsetMeters = Number.isFinite(p._queryOffsetMeters) ? p._queryOffsetMeters : 0;
    const distanceMeters = resolveRowDistance(p.delivery_distance ?? p.distance, point, origin, offsetMeters);
    return (p.plan_activity_info_list ?? [])
      .filter(a => amount(a.ratio) > 0)
      .map(a => ({
        name: p.name, source: 'xiaochan', meituanPoiId: id(p.wm_poi_id), eventId: id(a.poi_event_id),
        distanceMeters,
        ...(point ? { lat: point.lat, lng: point.lng } : {}),
        address: cleanAddress(p.address ?? p.poi_address),
        ratioRaw: Number(a.ratio),
        ratioPercent: Number(a.ratio) / 100, // 参考客户端：原值 600 -> 显示 6%，不是 600%。
        userRatioPercent: number(a.user_ratio) == null ? null : Number(a.user_ratio) / 100,
        userMaxCashback: number(a.user_max_commission) == null ? null : Number(a.user_max_commission) / 100,
        maxCashback: number(a.max_commission) == null ? null : Number(a.max_commission) / 100,
        inventory: inventory(a.inventory), inventoryState: inventoryState(a.inventory),
        activityTime: activityTime(a),
        condition: ratioCondition(a),
      }));
  });
}

// 只有同命名空间的可靠 ID 才能连通。各平台内部 ID 仅在各自命名空间内使用。
const identityTokens = row => [id(row.meituanPoiId) ? `mt:${id(row.meituanPoiId)}` : null,
  row.source === 'waimai' && id(row.waimaiStoreId) ? `wm:${id(row.waimaiStoreId)}` : null,
  row.source === 'xiaoxiao' && id(row.xiaoxiaoStoreId) ? `xx:${id(row.xiaoxiaoStoreId)}` : null,
  row.source === 'xiaochan' && id(row.xiaochanStoreId) ? `xc:${id(row.xiaochanStoreId)}` : null].filter(Boolean);
function storeKeys(rows) {
  // 若一条内部 ID 链指向多个美团分店，整条内部链不作同店证据，避免传递误合并。
  const build = ignored => {
    const parent = new Map();
    const root = key => { if (!parent.has(key)) parent.set(key, key); let r = key; while (parent.get(r) !== r) r = parent.get(r); while (parent.get(key) !== r) { const next = parent.get(key); parent.set(key, r); key = next; } return r; };
    for (const row of rows) { const tokens = identityTokens(row).filter(t => !ignored.has(t)); for (const t of tokens) parent.set(root(t), root(tokens[0])); }
    return { parent, root };
  };
  const first = build(new Set()), components = new Map(), ignored = new Set();
  for (const token of first.parent.keys()) { const r = first.root(token); if (!components.has(r)) components.set(r, []); components.get(r).push(token); }
  for (const tokens of components.values()) if (tokens.filter(t => t.startsWith('mt:')).length > 1) for (const t of tokens) if (!t.startsWith('mt:')) ignored.add(t);
  const { root } = build(ignored);
  return row => { const tokens = identityTokens(row).filter(t => !ignored.has(t)); return tokens.length ? root(tokens[0]) : `name:${row.source}:${normalize(row.name)}`; };
}
function countUniqueStores(rows) {
  if (!rows.length) return 0;
  const keyOf = storeKeys(rows);
  const keys = new Set();
  for (const row of rows) keys.add(keyOf(row));
  return keys.size;
}
function groupStores(rows, keyOf = storeKeys(rows)) {
  const stores = new Map();
  const seenActivities = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!stores.has(key)) {
      stores.set(key, { name: row.name, meituanPoiId: id(row.meituanPoiId), distanceMeters: row.distanceMeters ?? null, address: cleanAddress(row.address), activities: [] });
      seenActivities.set(key, new Set());
    }
    const store = stores.get(key);
    store.meituanPoiId ??= id(row.meituanPoiId);
    if (Number.isFinite(row.distanceMeters) && (store.distanceMeters == null || row.distanceMeters < store.distanceMeters)) {
      store.distanceMeters = row.distanceMeters;
    }
    if (!store.address) {
      const addr = cleanAddress(row.address);
      if (addr) store.address = addr;
    }
    const rowSig = JSON.stringify(row);
    const seen = seenActivities.get(key);
    if (!seen.has(rowSig)) {
      seen.add(rowSig);
      store.activities.push(row);
    }
  }
  return [...stores.values()];
}

export function compare(fullItems, ratioItems, channelActivities = {}, options = {}) {
  const origin = options?.location && Number.isFinite(Number(options.location.lat)) && Number.isFinite(Number(options.location.lng))
    ? { lat: Number(options.location.lat), lng: Number(options.location.lng) }
    : null;
  const radiusMeters = normalizeSearchRadius(options?.searchRadiusMeters ?? 0);
  const cleanExtra = rows => (rows ?? []).filter(a => a && a.name && !isFlashPurchase(a));
  const fullRowsAll = [...fullRows(fullItems, { origin }), ...cleanExtra(channelActivities.full)];
  const ratioRowsAll = [...ratioRows(ratioItems, { origin }), ...cleanExtra(channelActivities.ratio)];
  const keyOf = storeKeys([...fullRowsAll, ...ratioRowsAll]);
  const allFullStores = groupStores(fullRowsAll, keyOf);
  const allRatioStores = groupStores(ratioRowsAll, keyOf);
  const withinFullRadius = store => radiusMeters <= 0
    || (Number.isFinite(store.distanceMeters) && store.distanceMeters <= radiusMeters)
    || (store.distanceMeters == null && store.activities.length > 0 && store.activities.every(a => a.source !== 'xiaochan'));
  const centerRatioKeys = radiusMeters > 0
    ? new Set(ratioRows((ratioItems ?? []).filter(p => !(p?._queryOffsetMeters > 0)), { origin }).map(keyOf))
    : null;
  const withinRatioRadius = store => {
    if (radiusMeters <= 0) return true;
    if (Number.isFinite(store.distanceMeters)) return store.distanceMeters <= radiusMeters;
    if (store.activities.length > 0 && store.activities.every(a => a.source !== 'xiaochan')) return true;
    // MeituanShangjinGetPoiList 不返回门店坐标或距离：
    // 若能与满返侧配对（同 ID 或完整同名且无 ID 冲突），按配对满返门店的实测距离判定是否在范围内；
    // 未配对的比例返门店仅保留中心点拉取结果，避免无坐标的周边补搜点引入超距误报。
    const ratioKey = keyOf(store.activities[0]);
    const pairedFullDistances = [];
    for (const full of allFullStores) {
      if (!Number.isFinite(full.distanceMeters)) continue;
      if (full.meituanPoiId && store.meituanPoiId && full.meituanPoiId !== store.meituanPoiId) continue;
      const fullKey = keyOf(full.activities[0]);
      const exact = fullKey === ratioKey && !fullKey.startsWith('name:');
      if (exact || matchCrossPlatformCandidate(full.name, store.name).matched) {
        pairedFullDistances.push(full.distanceMeters);
      }
    }
    if (pairedFullDistances.length > 0) return pairedFullDistances.some(d => d <= radiusMeters);
    return centerRatioKeys.has(ratioKey);
  };
  const fullStores = allFullStores.filter(withinFullRadius);
  const ratioStores = allRatioStores.filter(withinRatioRadius);
  const matches = [], candidates = [];
  for (const full of fullStores) for (const ratio of ratioStores) {
    const conflicting = full.meituanPoiId && ratio.meituanPoiId && full.meituanPoiId !== ratio.meituanPoiId;
    if (conflicting) continue;
    const exact = keyOf(full.activities[0]) === keyOf(ratio.activities[0]) && !keyOf(full.activities[0]).startsWith('name:');
    const pair = { full, ratio, combinations: [...new Set(full.activities.flatMap(f => ratio.activities.map(r => `${f.source}×${r.source}`)))] };
    if (exact) {
      matches.push({ ...pair, confirmed: true, basis: full.meituanPoiId && ratio.meituanPoiId ? '相同美团门店 ID' : '相同来源门店 ID（美团活动）' });
      continue;
    }
    const candidate = matchCrossPlatformCandidate(full.name, ratio.name);
    if (candidate.matched) {
      candidates.push({
        ...pair,
        confirmed: false,
        basis: candidate.basis,
      });
    }
  }
  return {
    counts: { fullStores: fullStores.length, ratioStores: ratioStores.length, confirmed: matches.length, candidatePairs: candidates.length },
    matches, candidates, fullStores, ratioStores,
  };
}

function identity() {
  const silk = getConfig('XC_SILK_ID') ?? '0';
  const user = getConfig('XC_USER_ID') ?? '0';
  for (const [name, value] of [['XC_SILK_ID', silk], ['XC_USER_ID', user]]) {
    if (!/^(0|[1-9][0-9]{0,11})$/.test(value)) throw Object.assign(new Error(`${name} 必须是最多 12 位的本人数字 ID，不能是 token`), { code: 'XIAOCHAN_CONFIG_INVALID' });
  }
  if ((silk === '0') !== (user === '0')) throw Object.assign(new Error('新版身份字段须同时提供本人的 XC_SILK_ID 与 XC_USER_ID；单个编号不代表完整登录态'), { code: 'XIAOCHAN_CONFIG_INVALID' });
  return { silk, user, mode: silk === '0' ? 'anonymous' : 'own-identifiers-unverified' };
}

function headers(service, method, city, auth, sessionId) {
  const ts = String(Date.now());
  const random = randomUUID().replaceAll('-', '');
  // 跟随上游：前4位 + 本人 silk ID + 随机片段，总长16；身份为0即匿名。
  const nonce = random.slice(0, 4) + auth.silk + random.slice(4, 16 - auth.silk.length);
  return {
    'x-City': String(city ?? 0), 'X-Garen': ts, 'X-Nami': nonce,
    'X-Ashe': md5(md5(`${service}.${method}`.toLowerCase()) + ts + nonce),
    'X-Platform': 'mini', version: VERSION, 'X-Version': VERSION, 'X-App-Sr': '20',
    'x-Teemo': auth.silk, 'x-Vayne': auth.user, 'X-Session-Id': sessionId,
    'X-Model': 'microsoft microsoft', 'x-Annie': 'XC',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf254173b) XWEB/19027',
    servername: service, methodname: method,
    // 与参考 3eb3bd3 的格式保持一致；旧固定值在本机 A/B 对照中触发 WAF。
    Referer: `https://servicewechat.com/wx52ae${random.slice(-8)}/965/page-frame.html`, 'Content-Type': 'application/json',
  };
}

// 满返 feed 的 source=1/2 均有确定金额活动；仍须 store_platform=1，未知来源不猜测。
function feedItems(items, kind, { onInvalid } = {}) {
  if (items.some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('feed_items 含非对象项，需核对响应结构');
  if (kind === 'ratio') {
    const rows = items.filter(p => Number(p.source) === 5);
    if (rows.some(p => !p.name || !Array.isArray(p.plan_activity_info_list))) throw new Error('比例返 feed 缺少 name 或 plan_activity_info_list，不能当成空名单');
    return rows;
  }
  const selected = items.filter(p => [1, 2].includes(Number(p.source)) && Number(p.store_platform) === 1);
  // 用户口径：返现金额明确即纳入；无可用实付门槛时是固定返，不用商品价补门槛。
  const rows = selected;
  const invalid = rows.filter(p => !p.store?.name || amount(p.user_rebate) == null);
  if (invalid.length) {
    if (!onInvalid) throw new Error('满返 feed 缺少门店或金额字段，不能当成空名单');
    onInvalid(invalid.length, invalid.map(p => ({
      storeName: typeof p.store?.name === 'string' && p.store.name ? p.store.name.slice(0, 160) : '门店名称未返回',
      missingFields: [!p.store?.name ? '门店名称' : null, amount(p.user_rebate) == null ? '返现金额' : null].filter(Boolean),
      rebate: amount(p.user_rebate) == null ? null : Number(p.user_rebate) / 100,
    })));
  }
  return rows.map(p => ({
    ...p, store: { ...p.store, store_id: p.store?.id }, meituan_status: 1,
    meituan_order_money: p.order_money, meituan_user_rebate: p.user_rebate, meituan_left_number: p.left_number,
  }));
}

async function call(service, method, body, city, auth, listKey = 'feed_items', sessionId, signal) {
  const timeoutSignal = AbortSignal.timeout(20000);
  const combinedSignal = signal ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : signal) : timeoutSignal;
  const response = await fetch('https://gw.xiaocantech.com/rpc', {
    method: 'POST', headers: headers(service, method, city, auth, sessionId), body: JSON.stringify(body), signal: combinedSignal,
  });
  const text = await response.text();
  if (!response.ok) {
    const wafBlocked = response.status === 403;
    const error = new Error(`HTTP ${response.status}${wafBlocked ? '：被上游 WAF 拦截；未获取到活动数据，已停止本轮网关请求' : '：上游请求失败'}`);
    error.code = wafBlocked ? 'UPSTREAM_WAF' : 'UPSTREAM_HTTP';
    error.httpStatus = response.status;
    throw error;
  }
  let json;
  try { json = JSON.parse(text); } catch { throw new Error('上游未返回 JSON；未获取到活动数据'); }
  if (json.status?.code != null && Number(json.status.code) !== 0) {
    const code = Number(json.status.code), reason = upstreamMessage(json.status.msg);
    const authRequired = /登录|登陆|鉴权|login|unauth|token/i.test(reason);
    throw Object.assign(new Error(authRequired ? '上游要求登录或身份校验，已停止本轮网关请求' : `上游业务错误 ${code}，已停止本类别`), { code: authRequired ? 'UPSTREAM_AUTH' : 'UPSTREAM_BUSINESS', upstreamCode: code, ...(!authRequired && reason ? { upstreamMessage: reason } : {}) });
  }
  if (!Array.isArray(json[listKey])) throw new Error(`上游缺少 ${listKey} 数组，响应结构需要重新核对`);
  return json;
}

export async function queryLive(pages = 20, { location, log = console.log, pause = sleep, xiaochanFilters, searchRadiusMeters = 0, signal } = {}) {
  if (!Number.isInteger(pages) || pages < 1 || pages > 20) throw new Error('页数必须为 1 到 20 的整数');
  const filters = normalizeXiaochanFilters(xiaochanFilters, { strict: true });
  const radiusMeters = normalizeSearchRadius(searchRadiusMeters, { strict: true });
  let addr = location;
  if (!addr) {
    addr = await readLegacyLocation();
  }
  if (!addr || !Number.isFinite(Number(addr.lat)) || !Number.isFinite(Number(addr.lng)) || !Number.isFinite(Number(addr.adcode))) throw Object.assign(new Error('旧项目没有有效的已选地址；请先在旧项目选地址，或通过 XC_CONFIG 指定相同格式配置'), { code: 'XIAOCHAN_CONFIG_INVALID' });
  const auth = identity();
  const origin = { lat: Number(addr.lat), lng: Number(addr.lng) };
  const points = buildSearchPoints(origin, radiusMeters);
  const activeFilterParts = [
    ...(filters.onlyGrabbableNow ? ['仅拉此刻可抢（已开抢且有余量）'] : []),
    ...(filters.subCategories.length ? [`品类：${filters.subCategories.map(c => XIAOCHAN_SUB_CATEGORY_LABELS[c]).join('、')}`] : []),
  ];
  const radiusDesc = radiusMeters > 0 ? `周边 ${radiusMeters / 1000} 公里多点扩搜（共 ${points.length} 点，仅小蚕）` : '';
  log((auth.mode === 'anonymous' ? '满返 feed＋比例返专用接口；匿名查询（不代表已登录），本轮最多各查询 ' + pages + ' 页' : '满返 feed＋比例返专用接口；仅使用本地提供的本人标识，完整登录态仍未验证') + (radiusDesc ? `；${radiusDesc}` : '') + (activeFilterParts.length ? `；小蚕满返筛选：${activeFilterParts.join('，')}。` : '。'));
  const full = [], ratio = [], errors = [], coverage = [];
  const fullCategoryFilter = [
    'rebate_type:1',
    ...(filters.subCategories.length ? [`store_sub_categories:[${filters.subCategories.join(',')}]`] : []),
    ...(filters.onlyGrabbableNow ? ['quick_filters:[1]'] : []),
  ].join(', ');
  const pagination = Object.fromEntries(['full', 'ratio'].map(kind => [kind, {
    plannedPages: pages, plannedPoints: points.length, completedPoints: 0, requests: 0, uniquePages: 0, duplicatePages: 0,
    rawItems: 0, classifiedItems: 0, eligibleActivities: 0, filteredActivities: 0, schemaRejectedItems: 0, excludedProductItems: 0, retries: 0, stores: 0,
    retainedSoldOut: 0, retainedUnknownInventory: 0, pages: [], stopReason: 'not_requested', partial: true,
    ordering: 'upstream_unverified', platformFilter: kind === 'full' ? 'store_platforms:[1] + local store_platform:1' : 'meituan_endpoint', categoryFilter: kind === 'full' ? fullCategoryFilter : 'meituan_ratio_endpoint',
    ...(kind === 'full' ? { xiaochanFilters: filters } : {}),
  }]));
  coverage.push('小蚕满返使用 feed、rebate_type:1、store_platforms:[1] 并本地校验美团；比例返使用美团赏金列表接口（MeituanShangjinGetPoiList，接口不返回门店距离与地址，重合门店距离以满返侧为准）。sort:1 的距离语义及平台筛选效果未核实，未做本地重排冒充距离优先。');
  if (radiusMeters > 0) {
    coverage.push(`本次已开启小蚕周边 ${radiusMeters / 1000} 公里多点扩搜（中心点 + ${points.length - 1} 个周边补搜点，补搜点满返最多 4 页、比例返最多 2 页）；仅保留距离明确在 ${radiusMeters / 1000} 公里以内的门店，晓晓与歪麦仍仅按原地址单点处理。`);
  }
  if (activeFilterParts.length) {
    coverage.push(`本次小蚕满返已启用上游筛选：${activeFilterParts.join('；')}（仅作用于小蚕满返，不影响比例返、晓晓与歪麦）。`);
  }
  const seenPagesByKind = { full: new Set(), ratio: new Set() };
  const accumulatedRowsByKind = { full: [], ratio: [] };
  let gatewayBlocked = false;
  let userStopped = false;
  for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
    if (signal?.aborted) { userStopped = true; break; }
    const pt = points[pointIndex];
    // 满返分页依赖会话上下文；每个坐标点使用独立会话，点内翻页保持同一会话。
    const sessionId = randomUUID();
    const pointTag = points.length > 1 ? `（第 ${pointIndex + 1}/${points.length} 点${pointIndex === 0 ? '·中心' : '·周边'}）` : '';
    for (const kind of ['full', 'ratio']) {
      if (signal?.aborted) { userStopped = true; break; }
      const pointMaxPages = pointIndex === 0 ? pages : Math.min(pages, kind === 'full' ? 4 : 2);
      let pagePvId = null, stopped = false, noProgressPages = 0;
      const seenPages = seenPagesByKind[kind];
      const accumulatedRows = accumulatedRowsByKind[kind];
      const output = kind === 'full' ? full : ratio;
      const stats = pagination[kind];
      if (pointIndex === 0) stats.stopReason = 'page_limit';
      for (let page = 0; page < pointMaxPages; page++) {
        if (signal?.aborted) { userStopped = true; stopped = true; break; }
        try {
          log(`${kind === 'full' ? '小蚕美团实付满返' : '小蚕美团比例返'}${pointTag}：查询第 ${page + 1} 页…`);
          const listKey = kind === 'full' ? 'feed_items' : 'poi_list';
          const service = kind === 'full' ? FEED_SERVICE : RATIO_SERVICE;
          const method = kind === 'full' ? FEED_METHOD : RATIO_METHOD;
          const body = kind === 'full' ? {
            lat: pt.lat, lon: pt.lng, number: PAGE_SIZE, silk_id: Number(auth.silk),
            sort: 1, offset: page * PAGE_SIZE, app_id: '20', scene: 1, is_show_mt: true,
            page_pv_id: pagePvId, rebate_type: 1, store_platforms: [1],
            ...(filters.onlyGrabbableNow ? { quick_filters: [1] } : {}),
            ...(filters.subCategories.length ? { store_sub_categories: filters.subCategories } : {}),
          } : {
            lat: pt.lat, lng: pt.lng, silk_id: Number(auth.silk),
            page_pv_id: pagePvId ?? '', sort_type: 0, search_word: '', app_id: 10,
          };
          const pageStarted = Date.now();
          let retryCount = 0;
          let json;
          while (true) {
            if (signal?.aborted) { userStopped = true; break; }
            stats.requests++;
            try {
              json = await call(service, method, body, Number(addr.adcode), auth, listKey, sessionId, signal);
              break;
            } catch (e) {
              if (signal?.aborted || e?.name === 'AbortError') { userStopped = true; break; }
              const retryableInternalError = kind === 'ratio' && e.code === 'UPSTREAM_BUSINESS'
                && e.upstreamCode === 1 && e.upstreamMessage === '内部错误' && retryCount === 0;
              if (!retryableInternalError) throw e;
              retryCount++;
              coverage.push(`ratio${pointTag} 第 ${page + 1} 次请求返回内部错误，等待后重试同一游标`);
              await pause(1200, signal);
            }
          }
          if (userStopped) { stopped = true; break; }
          const items = json[listKey];
          const pageKey = `${pointIndex}:${JSON.stringify(items)}`;
          const duplicateContent = seenPages.has(pageKey);
          let schemaRejectedItems = 0;
          const convertedRaw = kind === 'full' ? feedItems(items, kind, {
            onInvalid: (count, invalidItems) => {
              schemaRejectedItems = count;
              const detail = invalidItems.map(item => `${item.storeName}：缺少${item.missingFields.join('、')}${item.rebate == null ? '' : `（已知返现 ¥${item.rebate}）`}`).join('；');
              errors.push({
                source: kind, code: 'INVALID_FEED_ITEMS', items: invalidItems,
                message: `${pointTag ? pointTag + ' ' : ''}第 ${page + 1} 次响应有 ${count} 条活动信息不全，未纳入比对。${detail}。其余名单仍可查看，重合结论可能漏项。`,
              });
            },
          }) : items;
          const converted = pt.offsetMeters > 0
            ? convertedRaw.map(item => (item && typeof item === 'object' ? { ...item, _queryOffsetMeters: pt.offsetMeters } : item))
            : convertedRaw;
          if (kind === 'ratio' && converted.some(p => !p || !p.name || !Array.isArray(p.plan_activity_info_list))) throw new Error('比例返列表缺少 name 或 plan_activity_info_list，不能当成空名单');
          const rows = kind === 'full' ? fullRows(converted, { origin }) : ratioRows(converted, { origin });
          const activityCount = kind === 'full' ? converted.length : converted.reduce((sum, p) => sum + p.plan_activity_info_list.length, 0);
          const previousStores = stats.stores;
          if (duplicateContent) stats.duplicatePages++;
          else {
            seenPages.add(pageKey);
            stats.uniquePages++;
            output.push(...converted);
            if (rows.length) {
              accumulatedRows.push(...rows);
              stats.stores = countUniqueStores(accumulatedRows);
            }
          }
          const next = id(json.page_pv_id);
          const pageStats = {
            request: stats.requests, durationMs: Date.now() - pageStarted, rawItems: items.length, classifiedItems: converted.length,
            eligibleActivities: rows.length, filteredActivities: activityCount - rows.length, schemaRejectedItems, excludedProductItems: 0,
            newStores: stats.stores - previousStores, totalStores: stats.stores, duplicateContent,
            cursorPresent: next !== null, cursorChanged: next !== null && next !== pagePvId,
            retainedSoldOut: rows.filter(r => r.inventoryState === 'sold_out').length, retainedUnknownInventory: rows.filter(r => r.inventoryState === 'unknown').length, retries: retryCount,
          };
          stats.pages.push(pageStats);
          stats.retries += retryCount;
          for (const key of ['rawItems', 'classifiedItems', 'eligibleActivities', 'filteredActivities', 'schemaRejectedItems', 'excludedProductItems', 'retainedSoldOut', 'retainedUnknownInventory']) stats[key] += pageStats[key];
          coverage.push(`${kind}${pointTag} 第${page + 1}次：原始 ${items.length} 条，识别 ${converted.length} 条本类记录，有效活动 ${rows.length} 条，过滤 ${pageStats.filteredActivities} 条；新增 ${pageStats.newStores} 家，累计 ${stats.stores} 家${duplicateContent ? '；内容重复，已去重' : ''}`);
          pagePvId = next;
          if (json.has_more === false || json.hasMore === false) { if (pointIndex === 0) stats.stopReason = 'upstream_end'; stopped = true; break; }
          if (!items.length) {
            if (pointIndex === 0) stats.stopReason = 'empty_page';
            coverage.push(`${kind}${pointTag}：接口返回空页，停止翻页；不保证全量`); stopped = true; break;
          }
          if (kind === 'full' && items.length < PAGE_SIZE) {
            if (pointIndex === 0) stats.stopReason = 'short_page';
            coverage.push(`full${pointTag}：本页不足 ${PAGE_SIZE} 条，停止翻页；不保证全量`); stopped = true; break;
          }
          if (kind === 'ratio' && !next) {
            if (pointIndex === 0) stats.stopReason = 'missing_cursor';
            coverage.push(`ratio${pointTag}：接口未提供下一页游标，停止翻页`); stopped = true; break;
          }
          noProgressPages = pageStats.newStores === 0 ? noProgressPages + 1 : 0;
          if (noProgressPages >= 2) {
            if (pointIndex === 0) stats.stopReason = 'no_progress';
            coverage.push(`${kind}${pointTag}：连续两次无新增门店，停止本点；不代表已全量`); stopped = true; break;
          }
        } catch (e) {
          if (signal?.aborted || e?.name === 'AbortError') { userStopped = true; stopped = true; break; }
          errors.push({ source: kind, message: e.message, ...(e.code ? { code: e.code } : {}), ...(e.httpStatus ? { httpStatus: e.httpStatus } : {}), ...(Number.isSafeInteger(e.upstreamCode) ? { upstreamCode: e.upstreamCode } : {}), ...(e.upstreamMessage ? { upstreamMessage: e.upstreamMessage } : {}) });
          const reason = e.code === 'UPSTREAM_WAF' ? 'waf' : e.code === 'UPSTREAM_AUTH' || [401, 403].includes(e.httpStatus) ? 'auth_required' : 'error';
          if (pointIndex === 0 || ['waf', 'auth_required'].includes(reason)) stats.stopReason = reason;
          gatewayBlocked = ['waf', 'auth_required'].includes(reason);
          stopped = true;
          break;
        }
        if (page < pointMaxPages - 1 && !signal?.aborted) await pause(800, signal);
      }
      if (!userStopped) stats.completedPoints++;
      if (pointIndex === 0) {
        coverage.push(`${kind}：计划最多 ${pages} 页，实际请求 ${stats.requests} 次，取得 ${stats.uniquePages} 个不同内容页，${stats.duplicatePages} 个重复响应，累计新增 ${stats.stores} 家${stopped ? '' : '，达到本次页数上限'}；不保证全量`);
      }
      if (gatewayBlocked) {
        if (pointIndex === 0 && kind === 'full') {
          pagination.ratio.stopReason = stats.stopReason;
          errors.push({ source: 'ratio', code: stats.stopReason === 'waf' ? 'SKIPPED_UPSTREAM_WAF' : 'SKIPPED_UPSTREAM_AUTH', message: '未请求：共享网关已拦截或要求身份校验，本轮停止，不代表比例返名单为空' });
          coverage.push('ratio：未请求，因共享网关拦截或要求身份校验而跳过；重合结论未验证');
        }
        break;
      }
      if (userStopped) break;
      if (kind === 'full' && !signal?.aborted) await pause(800, signal);
    }
    if (gatewayBlocked || userStopped) break;
    if (pointIndex < points.length - 1 && !signal?.aborted) await pause(500, signal);
  }
  if (userStopped) {
    for (const stats of Object.values(pagination)) {
      if (!['waf', 'auth_required', 'error'].includes(stats.stopReason)) stats.stopReason = 'user_stopped';
    }
    coverage.push('用户主动停止了本轮扩搜，已保留停止前获取到的全部门店与活动。');
  }
  for (const stats of Object.values(pagination)) stats.partial = stats.schemaRejectedItems > 0 || !['upstream_end', 'empty_page'].includes(stats.stopReason);
  return {
    source: 'live', full, ratio, errors, coverage, pagination,
    searchRadiusMeters: radiusMeters,
    userStopped,
    wafBlocked: Boolean(gatewayBlocked && (pagination.full.stopReason === 'waf' || pagination.ratio.stopReason === 'waf')),
    xiaochanRequests: pagination.full.requests + pagination.ratio.requests,
    protocol: { fullMethod: FEED_METHOD, ratioMethod: RATIO_METHOD, version: VERSION, identityMode: auth.mode, fullFilters: filters, searchRadiusMeters: radiusMeters, plannedPoints: points.length },
  };
}

export function validateInput(input) {
  if (!input || typeof input !== 'object') throw new Error('输入必须是包含 full 与 ratio 的对象');
  const get = (kind, legacyKeys) => {
    const response = input[kind];
    if (response?.status?.code != null && Number(response.status.code) !== 0) throw new Error(`${kind} 输入是业务失败响应，不能进行有效比对`);
    if (Array.isArray(response?.feed_items)) return feedItems(response.feed_items, kind);
    for (const key of legacyKeys) if (Array.isArray(response?.[key])) return response[key];
    throw new Error(`输入 ${kind} 必须有新版 feed_items 或 ${legacyKeys.join(' / ')} 数组，不能把错误响应当成空名单`);
  };
  return { full: get('full', ['promotion_list']), ratio: get('ratio', ['poi_list', 'list']) };
}

export function htmlReport(report) {
  const displayTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'medium', hour12: false }).format(new Date(report.generatedAt)) + '（北京时间）';
  const inventoryText = a => a.inventory === 0 ? '明确无名额（保留比对）' : a.inventory == null || a.inventory < 0 ? '名额未知' : `接口余量 ${escape(a.inventory)}（资格未核实）`;
  const timeText = a => a.activityTime ? '活动时段（北京时间）' + escape(a.activityTime.start) + '–' + (a.activityTime.overnight ? '次日 ' : '') + escape(a.activityTime.end) : '活动时段未提供';
  const sourceTag = a => ({ xiaochan: '小蚕', xiaoxiao: '晓晓', waimai: '歪麦' })[a?.source] ?? '小蚕';
  const ratioText = a => `[${sourceTag(a)}] ${inventoryText(a)} · 接口比例 ${escape(a.ratioPercent)}% / 封顶 ${escape(a.maxCashback)} 元（${escape(a.condition)}）；${timeText(a)}${a.userRatioPercent == null ? '' : '<br>用户比例字段 ' + escape(a.userRatioPercent) + '% / 用户封顶字段 ' + escape(a.userMaxCashback) + ' 元'}`;
  const fullText = a => `[${sourceTag(a)}] ` + inventoryText(a) + ' · ' + (a.rebateType === 'fixed' || a.minPay == null
    ? `固定返 ${escape(a.rebate)} 元（实付门槛未明确）`
    : `满 ${escape(a.minPay)} 返 ${escape(a.rebate)} 元`) + (a.productName ? ` · 指定商品：${escape(a.productName)}` : '') + `（${escape(a.condition)}）；${timeText(a)}`;
  const listTable = (stores, kind) => `<details><summary>查看本次${kind === 'full' ? '满返' : '比例返'}名单（${stores.length} 家）</summary><table border="1" cellpadding="8"><thead><tr><th>完整店名</th><th>美团门店 ID</th><th>活动</th></tr></thead><tbody>${stores.map(s => '<tr><td>' + escape(s.name) + '</td><td>' + escape(s.meituanPoiId) + '</td><td>' + s.activities.map(a => kind === 'full' ? fullText(a) : ratioText(a)).join('<br>') + '</td></tr>').join('') || '<tr><td colspan="3">本次无可展示数据，请先检查采集状态。</td></tr>'}</tbody></table></details>`;
  const pairRows = rows => rows.map(({ basis, full, ratio }) => `<tr><td>${escape(full.name)}</td><td>${full.activities.map(fullText).join('<br>')}</td><td>${escape(ratio.name)}<br>门店 ID：${escape(ratio.meituanPoiId)}</td><td>${ratio.activities.map(ratioText).join('<br>')}</td><td>${escape(basis)}</td></tr>`).join('');
  const table = rows => `<table border="1" cellpadding="8"><thead><tr><th>满返店名</th><th>实付满返</th><th>比例返店名</th><th>比例返活动</th><th>匹配依据</th></tr></thead><tbody>${pairRows(rows) || '<tr><td colspan="5">本次没有结果；请结合采集状态判断，不代表附近没有重合商家。</td></tr>'}</tbody></table>`;
  const state = ({ blocked: '采集失败，真实重合结论未验证', partial: '采集不完整，只能查看部分样本', sample_overlap: '本次样本存在同 ID 重合', candidates_only: '只有完整同名候选，尚无同 ID 证明', no_overlap_in_sample: '本次样本未发现重合', demo: '演示数据：仅验证脚本逻辑，不是真实店铺' })[report.status];
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>三平台重合验证报告</title><body><h1>小蚕 × 晓晓 × 歪麦 叠加重合报告</h1><p><strong>${escape(state)}</strong></p><p>来源：${escape(report.source)}；生成时间：${escape(displayTime)}</p><p>满返 ${report.counts.fullStores} 家；比例返 ${report.counts.ratioStores} 家；同 ID 重合 ${report.counts.confirmed} 家；跨平台/同名候选 ${report.counts.candidatePairs} 对。</p>${report.errors.map(e => `<p><strong>${escape(e.source)}：${escape(e.message)}</strong></p>`).join('')}<h2>可靠门店 ID 证明同店</h2>${table(report.matches)}<h2>跨平台/同名候选，需要人工核对</h2>${table(report.candidates)}<h2>本次采集名单</h2>${listTable(report.fullStores, 'full')}${listTable(report.ratioStores, 'ratio')}<h2>验证边界</h2><ul>${report.notes.map(n => `<li>${escape(n)}</li>`).join('')}</ul><p>详细两侧名单及活动字段见同目录 JSON。此报告不下单、不报名、不证明返现可叠加。</p></body></html>`;
}

const ALLOWED_SOURCES = new Set(['xiaochan', 'xiaoxiao', 'waimai']);
const normalizeExtraRows = rows => (rows ?? []).filter(a => a && (a.source == null || ALLOWED_SOURCES.has(a.source))).map(a => ({ ...a, source: a.source ?? 'xiaochan' }));
const PAGINATION_KEYS = ['full', 'ratio', 'xiaoxiao', 'waimai'];

export function buildReport(data) {
  const searchRadiusMeters = normalizeSearchRadius(data.searchRadiusMeters ?? data.protocol?.searchRadiusMeters ?? 0);
  const result = compare(
    data.full ?? [],
    data.ratio ?? [],
    { full: normalizeExtraRows(data.channelActivities?.full), ratio: normalizeExtraRows(data.channelActivities?.ratio) },
    { location: data.location, searchRadiusMeters },
  );
  const errors = (data.errors ?? []).filter(Boolean);
  const status = data.source === 'demo' ? 'demo' : (errors.length || data.userStopped) ? (result.counts.fullStores || result.counts.ratioStores ? 'partial' : 'blocked')
    : result.matches.length ? 'sample_overlap' : result.candidates.length ? 'candidates_only' : 'no_overlap_in_sample';
  const report = {
    source: data.source,
    channel: 'multi',
    channels: ['xiaochan', 'xiaoxiao', 'waimai'],
    status,
    generatedAt: new Date().toISOString(),
    ...(data.pagination ? { pagination: Object.fromEntries(Object.entries(data.pagination).filter(([k]) => PAGINATION_KEYS.includes(k))) } : {}),
    ...(data.channelStatus ? { channelStatus: data.channelStatus } : {}),
    ...(data.protocol ? { protocol: data.protocol } : {}),
    ...result,
    errors,
    notes: [
      '三平台自由跨平台叠加：涵盖小蚕、晓晓优选、歪麦霸王餐的美团餐饮外卖满返（含固定返）与比例返，已自动过滤闪购与非美团活动。',
      '实付满返名单含固定返：返现金额明确但实付门槛未明确时仍纳入；不代表无门槛，指定商品和评价等条件仍需核对。',
      '同 ID 重合只证明两类名单存在同一门店，不代表可同时报名、叠加到账或当前时段可用。',
      '跨平台待核对候选仅接受规范化后完整店名完全一致的门店，不做相似度模糊猜测；已知美团 ID 不同绝不匹配。',
      '小蚕 store_id、晓晓 id、歪麦 id 与美团 wm_poi_id 属不同命名空间，互不跨源作 ID 确认。',
      '歪麦霸王餐内置 45 分钟持久化防封硬冷却（冷却期内直接复用同位置缓存，不发任何歪麦网络请求），且普通用户满返已自动扣除会员补偿差额。',
      '明确无名额（库存 0）和名额未知的活动均保留并参与匹配；余量不证明报名资格，缺失金额或门槛不补零。',
      '活动时段仅展示接口返回的开始及结束时刻，按北京时间标注；营业时间不代替活动时间。',
      ...(data.protocol ? ['小蚕满返：' + data.protocol.fullMethod + '；小蚕比例返：' + data.protocol.ratioMethod + '；版本：' + data.protocol.version + '；身份模式：' + data.protocol.identityMode + '。'] : []),
      ...(data.coverage ?? []),
    ],
  };
  return report;
}

// 历史兼容函数：保留导出供只读筛选小蚕场景使用。
export function projectXiaochanReport(report) {
  if (!report || report.channel === 'xiaochan') return report;
  const xiaochanOnly = rows => (rows ?? []).filter(a => a.source == null || a.source === 'xiaochan').map(a => ({ ...a, source: 'xiaochan' }));
  const rows = side => (report[side] ?? []).flatMap(store => xiaochanOnly((store.activities ?? []).map(a => ({ ...a, name: a.name ?? store.name }))));
  const projected = buildReport({
    source: report.source, full: [], ratio: [],
    channelActivities: { full: rows('fullStores'), ratio: rows('ratioStores') },
    errors: (report.errors ?? []).filter(e => e.source !== 'waimai' && e.source !== 'xiaoxiao'),
    pagination: report.pagination ? Object.fromEntries(Object.entries(report.pagination).filter(([k]) => ['full', 'ratio'].includes(k))) : undefined,
    protocol: report.protocol,
    coverage: ['历史名单已仅保留小蚕活动；旧缓存没有活动时间时显示未提供。'],
  });
  return { ...projected, channel: 'xiaochan', ...(['partial', 'blocked'].includes(report.status) ? { status: report.status } : {}), generatedAt: report.generatedAt, context: report.context, legacyProjection: true };
}

export function projectXiaochanSnapshot(snapshot) {
  if (!snapshot) return snapshot;
  return snapshot;
}

export async function demoReport() {
  const input = await readResourceJson('demo-input.json');
  return buildReport({ ...validateInput(input), source: 'demo', errors: [], coverage: ['演示数据完全虚构，不请求真实接口，也不替换真实查询缓存。'] });
}

export async function searchLocations(keyword) {
  if (typeof keyword !== 'string' || keyword.trim().length < 2 || keyword.length > 80) throw Object.assign(Error('搜索词需为 2–80 个字符'), { status: 400 });
  const auth = identity(), method = 'SilkwormLbsService.Suggestion';
  const response = await fetch('https://gw.xiaocantech.com/rpc', { method: 'POST', headers: headers('SilkwormLbs', method, null, auth, randomUUID()), body: JSON.stringify({ silk_id: Number(auth.silk), keyword: keyword.trim(), region: '', page_size: 20, page: 1, app_id: 20 }), signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Object.assign(Error('地址搜索上游不可用，请稍后重试或手动填写'), { status: 502 });
  const json = await response.json(); if (Number(json.status?.code) !== 0) throw Object.assign(Error('地址搜索失败'), { status: 502 });
  const rows = typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
  if (!Array.isArray(rows)) throw Object.assign(Error('地址搜索响应结构不符'), { status: 502 });
  return rows.slice(0, 20).map(a => ({ label: String(a.title ?? '').slice(0, 60), address: String(a.address ?? '').slice(0, 160), lat: Number(a.location?.lat), lng: Number(a.location?.lng), adcode: Number(a.adcode), city: typeof a.city === 'string' ? a.city.trim().slice(0, 40) : undefined, coordinateSystem: 'GCJ-02' })).filter(a => a.label && Number.isFinite(a.lat) && Number.isFinite(a.lng) && a.adcode >= 100000);
}
