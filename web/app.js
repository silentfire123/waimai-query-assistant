import {calculate,bestCombination,overlapTimeRange} from '/calculator.mjs';
'use strict';
const $ = id => document.getElementById(id);
function applyTheme(theme) {
  if (typeof document === 'undefined') return;
  const root = document?.documentElement;
  const toggle = $('theme-toggle');
  const dark = theme === 'dark';
  if (root?.dataset) root.dataset.theme = dark ? 'dark' : 'light';
  else root?.setAttribute?.('data-theme', dark ? 'dark' : 'light');
  try { globalThis.AndroidNative?.setTheme?.(dark ? 'dark' : 'light'); } catch {}
  if (toggle) {
    toggle.setAttribute?.('aria-pressed', String(dark));
    const label = dark ? '切换到浅色模式' : '切换到暗色模式';
    toggle.setAttribute?.('aria-label', label);
    toggle.setAttribute?.('title', label);
  }
}
function initTheme() {
  if (typeof document === 'undefined') return;
  const root = document?.documentElement;
  const toggle = $('theme-toggle');
  let saved = '';
  try { saved = globalThis.localStorage?.getItem?.('waimai-theme') || ''; } catch {}
  const initial = saved === 'dark' || saved === 'light'
    ? saved
    : (root?.dataset?.theme === 'dark' ? 'dark' : 'light');
  applyTheme(initial);
  toggle?.addEventListener?.('click', () => {
    const next = root?.dataset?.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { globalThis.localStorage?.setItem?.('waimai-theme', next); } catch {}
    typeof persistUiPrefsPatch === 'function' && persistUiPrefsPatch({ theme: next });
  });
}
initTheme();
const esc = v => String(v ?? '—').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const money = v => Number.isFinite(v) ? Number(v).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '待核对';
const time = v => v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + ' 北京时间' : '未知时间';
let state = null, demo = null, tab = 'overlap', polling = false, localError = '', connected = false;
let locationOperation = '', locationReadyAt = 0, locationCandidate = false;
let scopeNoticeKey, attemptNoticeKey;
const XC_CATEGORY_LABELS = { 4: '小吃', 10: '饮品', 3: '面包甜点' };
const selectedXcCategories = new Set();
function currentXiaochanFilters() {
  return {
    onlyGrabbableNow: Boolean($('xc-only-grabbable')?.checked),
    subCategories: [4, 10, 3].filter(id => selectedXcCategories.has(id)),
  };
}
function describeXiaochanFilters(filters) {
  if (!filters || typeof filters !== 'object') return '';
  const parts = [];
  if (filters.onlyGrabbableNow) parts.push('仅拉此刻可抢（已开抢且有余量）');
  if (Array.isArray(filters.subCategories) && filters.subCategories.length) {
    const names = filters.subCategories.map(id => XC_CATEGORY_LABELS[id]).filter(Boolean);
    if (names.length) parts.push('品类：' + names.join('、'));
  }
  return parts.join('；');
}
function renderXiaochanFilters() {
  const busy = Boolean(state?.busy);
  const onlyToggle = $('xc-only-grabbable');
  if (onlyToggle) onlyToggle.disabled = busy;
  const buttons = typeof document?.querySelectorAll === 'function' ? document.querySelectorAll('[data-xc-category]') : [];
  buttons.forEach(button => {
    const id = Number(button.dataset?.xcCategory);
    const active = selectedXcCategories.has(id);
    button.disabled = busy;
    button.className = active ? 'filter-chip is-active' : 'filter-chip';
    button.setAttribute('aria-pressed', String(active));
  });
  const f = currentXiaochanFilters();
  const count = Number(f.onlyGrabbableNow) + f.subCategories.length;
  const badge = $('xiaochan-filter-badge');
  if (badge) {
    const labels = [
      ...(f.onlyGrabbableNow ? ['此刻可抢'] : []),
      ...f.subCategories.map(id => XC_CATEGORY_LABELS[id]).filter(Boolean),
    ];
    badge.textContent = count ? `已选 ${count} 项 · ${labels.join(' / ')}` : '默认全部';
    badge.className = count ? 'filter-badge is-active' : 'filter-badge';
  }
  const reset = $('reset-xiaochan-filters');
  if (reset) {
    reset.hidden = count === 0;
    reset.disabled = busy;
  }
  const mobileSummary = $('mobile-options-summary');
  if (mobileSummary) {
    const pagesVal = $('pages')?.value || '20';
    const radiusVal = Number($('search-radius')?.value || 0);
    const radiusTag = radiusVal > 0 ? ` · ${radiusVal / 1000}km` : '';
    const labels = [
      ...(f.onlyGrabbableNow ? ['此刻可抢'] : []),
      ...f.subCategories.map(id => XC_CATEGORY_LABELS[id]).filter(Boolean),
    ];
    mobileSummary.textContent = (count ? labels.join(' / ') : '默认全部') + ` · ${pagesVal}页${radiusTag}`;
    mobileSummary.className = (count || radiusVal > 0) ? 'filter-badge is-active' : 'filter-badge';
  }
}
async function api(route, value) {
  if (globalThis.mobileApp) return globalThis.mobileApp.request(route, value);
  const response = await fetch(route, value === undefined ? {} : { method:'POST', headers:{'Content-Type':'application/json', 'X-CSRF-Token':state?.csrfToken ?? ''}, body:JSON.stringify(value) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败，请稍后再试');
  return data;
}
let prefsSynced = false;
function persistUiPrefsPatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  if (typeof api !== 'function') return;
  if (!connected && !globalThis.mobileApp) return;
  api('/api/prefs', patch).then(res => { if (state && res?.prefs) state.prefs = res.prefs; }).catch(() => {});
}
function message(text, error = false) {
  $('message').hidden = !text; $('message').textContent = text; $('message').className = error ? 'error' : '';
}
const emptyIcon = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="19" cy="22" r="12"/><circle cx="29" cy="22" r="12"/><path d="M19 36v6m10-6v6"/></svg>';
const sourceName=a=>({xiaochan:'小蚕',xiaoxiao:'晓晓',waimai:'歪麦'})[a?.source] ?? '小蚕';
const sourceBadge=a=>{const src=a?.source==='xiaoxiao'||a?.source==='waimai'?a.source:'xiaochan';return `<span class="source-pill source-${src}">${sourceName(a)}</span>`;};
const inventoryText=a=>globalThis.mobileApp
  ? (a.inventory===0?'无名额':a.inventory==null || a.inventory<0?'名额未知':`余量 ${money(a.inventory)}`)
  : (a.inventory===0?'明确无名额（保留比对）':a.inventory==null || a.inventory<0?'名额未知':`接口余量 ${money(a.inventory)}（资格未核实）`);
const confirmedMatch=m=>m.confirmed===true || m.basis==='相同美团门店 ID';
function activityTimeText(a) {
  const value=a.activityTime;
  if(!value||value.timeZone!=='Asia/Shanghai'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.start)||!/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(value.end)||value.start===value.end)return globalThis.mobileApp?'时段未提供':'活动时段未提供';
  return `${globalThis.mobileApp?'时段 ':'活动时段（北京时间）'}${value.start}–${value.end<value.start?'次日 ':''}${value.end}`;
}
function fullActivities(store) {
  return store.activities.map(a => `<li><p class="activity-rule">${sourceBadge(a)} ${a.rebate == null ? '返现金额待填写' : a.rebateType === 'fixed' || a.minPay == null
    ? `固定返 <strong>¥${money(a.rebate)}</strong> · 实付门槛未明确`
    : `实付满 <strong>¥${money(a.minPay)}</strong> 返 <strong>¥${money(a.rebate)}</strong>`}${a.productName ? ` · 指定商品：${esc(a.productName)}` : ''}</p><p class="activity-time">${esc(activityTimeText(a))}</p><p class="activity-detail">${esc(a.condition)} · ${inventoryText(a)}</p></li>`).join('');
}
function ratioActivities(store) {
  return store.activities.map(a => `<li><p class="activity-rule">${sourceBadge(a)} 接口比例 <strong>${money(a.ratioPercent)}%</strong>${a.maxCashback == null ? '' : ` · 接口封顶 ¥${money(a.maxCashback)}`}${a.userRatioPercent == null ? '' : ` · 用户字段 ${money(a.userRatioPercent)}%`}${a.userMaxCashback == null ? '' : ` · 用户封顶 ¥${money(a.userMaxCashback)}`}</p><p class="activity-time">${esc(activityTimeText(a))}</p><p class="activity-detail">${esc(a.condition)} · ${inventoryText(a)}</p></li>`).join('');
}
function activityGroup(store,kind) {
  const title=kind==='full'?'满返 / 固定返':'比例返',render=kind==='full'?fullActivities:ratioActivities;
  const first={...store,activities:store.activities.slice(0,1)},rest={...store,activities:store.activities.slice(1)};
  return `<section class="activity-group" aria-label="${title}"><h4>${title}<span>${store.activities.length} 条活动</span></h4><ul class="activities">${render(first)}</ul>${rest.activities.length?`<details class="more-activities"><summary>展开其余 ${rest.activities.length} 条${title}活动</summary><ul class="activities">${render(rest)}</ul></details>`:''}</section>`;
}
function freeMealBadge(match) {
  if (typeof bestCombination !== 'function') return '';
  const best = bestCombination(match.full.activities, match.ratio.activities);
  if (!best || best.status !== 'ok' || best.net > 0) return '';
  return best.net < 0
    ? `<span class="badge free-meal">0 元免单 · 倒赚 ¥${money(Math.abs(best.net))}</span>`
    : '<span class="badge free-meal">0 元免单</span>';
}
const FAR_DISTANCE_METERS = 3000;
const DISTANCE_MISMATCH_METERS = 1000;
const FAVORITES_STORAGE_KEY = 'waimai-favorites';
const SAVED_SEARCHES_KEY = 'waimai-saved-searches';
const SEARCH_RADIUS_KEY = 'waimai-search-radius';
let memoryFavorites = null;
let memorySavedSearches = null;

function normFavoriteKey(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/[\s·・、，,。._/\\|—-]+/g, '');
}
function loadFavoritesSet() {
  if (memoryFavorites instanceof Set) return memoryFavorites;
  const set = new Set();
  try {
    const raw = globalThis.localStorage?.getItem?.(FAVORITES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const key = typeof item === 'string' ? normFavoriteKey(item) : normFavoriteKey(item?.key ?? item?.name);
          if (key) set.add(key);
        }
      }
    }
  } catch {}
  memoryFavorites = set;
  return set;
}
function persistFavoritesSet(set) {
  memoryFavorites = set;
  const list = [...set].slice(0, 300);
  try { globalThis.localStorage?.setItem?.(FAVORITES_STORAGE_KEY, JSON.stringify(list)); } catch {}
  typeof persistUiPrefsPatch === 'function' && persistUiPrefsPatch({ favorites: list });
}
function favoriteKeysFor(store, match) {
  const keys = [];
  const add = name => { const k = normFavoriteKey(name); if (k && !keys.includes(k)) keys.push(k); };
  add(store?.name);
  if (match?.ratio?.name) add(match.ratio.name);
  return keys;
}
function isFavoriteStore(store, match) {
  const set = loadFavoritesSet();
  return favoriteKeysFor(store, match).some(k => set.has(k));
}
function toggleFavoriteKey(rawKey) {
  const key = normFavoriteKey(rawKey);
  if (!key) return false;
  const set = loadFavoritesSet();
  const next = !set.has(key);
  if (next) set.add(key);
  else set.delete(key);
  persistFavoritesSet(set);
  return next;
}
function isNoReviewActivity(a) {
  const cond = String(a?.condition ?? '');
  return cond.includes('无需评价') || cond.includes('无需品鉴意见') || cond.includes('无需反馈')
    || cond.includes('免评价') || cond.includes('免评') || cond.includes('免反馈')
    || cond.includes('不用评价') || cond.includes('不评价');
}
function isSoldOutActivity(a) {
  return a?.inventoryState === 'sold_out' || a?.inventory === 0;
}
function parseSearchQuery(raw) {
  const include = [], exclude = [];
  const tokens = String(raw ?? '').split(/[,，、|]+/).map(s => s.trim()).filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith('!') || token.startsWith('！')) {
      const term = token.slice(1).trim().normalize('NFKC').toLowerCase();
      if (term) exclude.push(term);
    } else {
      const term = token.normalize('NFKC').toLowerCase();
      if (term) include.push(term);
    }
  }
  return { include, exclude, active: include.length > 0 || exclude.length > 0 };
}
function matchesSearchQuery(names, parsed) {
  if (!parsed.active) return true;
  const normalized = names.filter(Boolean).map(n => String(n).normalize('NFKC').toLowerCase());
  if (parsed.exclude.some(term => normalized.some(name => name.includes(term)))) return false;
  if (!parsed.include.length) return true;
  return parsed.include.some(term => normalized.some(name => name.includes(term)));
}
function netSortScore(store, match, kind) {
  if (match) {
    if (typeof bestCombination !== 'function') return Infinity;
    const best = bestCombination(match.full.activities, match.ratio.activities);
    return best && best.status === 'ok' && Number.isFinite(best.net) ? best.net : Infinity;
  }
  if (kind === 'full') {
    let best = Infinity;
    for (const a of store.activities || []) {
      if (Number.isFinite(a?.minPay) && Number.isFinite(a?.rebate)) {
        const diff = a.minPay - a.rebate;
        if (diff < best) best = diff;
      }
    }
    return best;
  }
  if (kind === 'ratio') {
    let best = -Infinity;
    for (const a of store.activities || []) {
      if (Number.isFinite(a?.ratioPercent) && a.ratioPercent > best) best = a.ratioPercent;
    }
    return best > -Infinity ? -best : Infinity;
  }
  return Infinity;
}
function rateSortScore(store, match, kind) {
  if (match) {
    let best = -Infinity;
    for (const a of match.ratio.activities || []) {
      if (Number.isFinite(a?.ratioPercent) && a.ratioPercent > best) best = a.ratioPercent;
    }
    return best;
  }
  if (kind === 'full') {
    let best = -Infinity;
    for (const a of store.activities || []) {
      if (Number.isFinite(a?.minPay) && a.minPay > 0 && Number.isFinite(a?.rebate)) {
        const pct = (a.rebate / a.minPay) * 100;
        if (pct > best) best = pct;
      }
    }
    return best;
  }
  if (kind === 'ratio') {
    let best = -Infinity;
    for (const a of store.activities || []) {
      if (Number.isFinite(a?.ratioPercent) && a.ratioPercent > best) best = a.ratioPercent;
    }
    return best;
  }
  return -Infinity;
}
function validDistance(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}
function sideDistance(side) {
  const direct = validDistance(side?.distanceMeters);
  if (direct != null) return direct;
  if (!Array.isArray(side?.activities)) return null;
  for (const act of side.activities) {
    const d = validDistance(act?.distanceMeters);
    if (d != null) return d;
  }
  return null;
}
function sideAddress(side) {
  if (typeof side?.address === 'string' && side.address.trim()) return side.address.trim();
  if (!Array.isArray(side?.activities)) return '';
  for (const act of side.activities) {
    if (typeof act?.address === 'string' && act.address.trim()) return act.address.trim();
  }
  return '';
}
function resolveDistanceInfo(store, match) {
  const fullMeters = match ? sideDistance(match.full) : sideDistance(store);
  const ratioMeters = match ? sideDistance(match.ratio) : null;
  const meters = fullMeters != null && ratioMeters != null
    ? Math.min(fullMeters, ratioMeters)
    : (fullMeters ?? ratioMeters ?? null);
  const diffTooLarge = fullMeters != null && ratioMeters != null && Math.abs(fullMeters - ratioMeters) > DISTANCE_MISMATCH_METERS;
  const address = match ? (sideAddress(match.full) || sideAddress(match.ratio) || sideAddress(store)) : sideAddress(store);
  return { meters, fullMeters, ratioMeters, diffTooLarge, address };
}
function formatDistance(meters) {
  if (meters == null) return '';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1).replace(/\.0$/, '')}km`;
  return `${meters}m`;
}
function extractBranchHint(name) {
  const match = /[（(]([^（）()]{1,24})[）)]\s*$/.exec(String(name ?? '').trim());
  return match ? match[1].trim() : '';
}
function distanceWarningMarkup(store, info) {
  const blocks = [];
  if (info.diffTooLarge) {
    blocks.push(`<p class="distance-warning is-mismatch">满返距 ${formatDistance(info.fullMeters)} · 比例返距 ${formatDistance(info.ratioMeters)}，两侧距离差较大，请核对是否为同一门店。</p>`);
  }
  if (info.meters != null && info.meters > FAR_DISTANCE_METERS) {
    const distText = formatDistance(info.meters);
    if (info.address) {
      blocks.push(`<div class="distance-warning"><span>当前店铺距离约 <strong>${distText}</strong>，距离过远，小蚕 App/小程序可能无法显示。建议将定位改为「<strong>${esc(info.address)}</strong>」附近后再搜。</span><button type="button" class="copy-store-address" data-copy-address="${esc(info.address)}" aria-label="复制建议地址 ${esc(info.address)}">复制建议地址</button></div>`);
    } else {
      const branch = extractBranchHint(store.name);
      const hint = branch
        ? `建议参考店名位置「<strong>${esc(branch)}</strong>」切换定位后再搜。`
        : '建议将定位切换到该门店附近后再搜。';
      blocks.push(`<div class="distance-warning"><span>当前店铺距离约 <strong>${distText}</strong>，距离过远，小蚕 App/小程序可能无法显示。${hint}</span></div>`);
    }
  }
  return blocks.join('');
}
function storePoiId(store, match) {
  const raw = store?.meituanPoiId ?? match?.full?.meituanPoiId ?? match?.ratio?.meituanPoiId ?? '';
  const text = String(raw).trim();
  return /^[1-9]\d{0,20}$/.test(text) ? text : '';
}
function row(store, kind, match, index) {
  const showBasis = match && (!globalThis.mobileApp || !confirmedMatch(match));
  const freeBadge = match ? freeMealBadge(match) : '';
  const distInfo = resolveDistanceInfo(store, match);
  const isFar = distInfo.meters != null && distInfo.meters > FAR_DISTANCE_METERS;
  const distBadge = distInfo.meters != null
    ? `<span class="badge distance-badge${isFar ? ' is-far' : ''}">距 ${formatDistance(distInfo.meters)}</span>`
    : '<span class="badge distance-badge is-unknown">距离未知</span>';
  const badges = match
    ? `<div class="badge-row"><span class="badge ${confirmedMatch(match) ? '' : 'candidate'}">${confirmedMatch(match) ? '同 ID 重合' : '待核对候选'}</span>${freeBadge}${distBadge}</div>`
    : `<div class="badge-row">${distBadge}</div>`;
  const rowActivities = match
    ? [...(match.full?.activities || []), ...(match.ratio?.activities || [])]
    : (store?.activities || []);
  const hasXiaochan = !rowActivities.length || rowActivities.some(a => !a?.source || a.source === 'xiaochan');
  const hasWechat = rowActivities.some(a => a?.source === 'xiaoxiao' || a?.source === 'waimai');
  const poiId = storePoiId(store, match);
  const openBtn = globalThis.mobileApp
    ? `<button type="button" class="open-meituan" data-open-name="${esc(store.name)}"${poiId ? ` data-open-poi="${esc(poiId)}"` : ''} aria-label="去美团打开 ${esc(store.name)}">去美团</button>`
    : '';
  const openXiaochanBtn = globalThis.mobileApp && hasXiaochan
    ? `<button type="button" class="open-xiaochan" data-open-xiaochan-name="${esc(store.name)}" aria-label="去小蚕打开 ${esc(store.name)}">去小蚕</button>`
    : '';
  const openWechatBtn = globalThis.mobileApp && hasWechat
    ? `<button type="button" class="open-wechat" data-open-wechat-name="${esc(store.name)}" aria-label="复制店名去微信搜索 ${esc(store.name)}">去微信</button>`
    : '';
  const copyLabel = globalThis.mobileApp ? '复制店名' : '复制';
  const favKey = normFavoriteKey(store.name);
  const isFav = isFavoriteStore(store, match);
  const favBtn = `<button type="button" class="fav-store${isFav ? ' is-fav' : ''}" data-fav-key="${esc(favKey)}" data-fav-name="${esc(store.name)}" aria-pressed="${isFav}" aria-label="${isFav ? '取消收藏' : '收藏'} ${esc(store.name)}" title="${isFav ? '取消收藏' : '收藏常吃门店'}">${isFav ? '★' : '☆'}</button>`;
  const distWarning = distanceWarningMarkup(store, distInfo);
  return `<article class="store${freeBadge ? ' is-free-card' : ''}${isFav ? ' is-fav-card' : ''}"><div>${badges}<div class="store-head"><h3>${esc(store.name)}</h3><div class="store-actions">${favBtn}${openBtn}${openXiaochanBtn}${openWechatBtn}<button type="button" class="copy-store-name" data-copy-name="${esc(store.name)}" aria-label="复制店名 ${esc(store.name)}">${copyLabel}</button></div></div>${showBasis?`<p class="form-help">${esc(match.basis)}</p>`:''}${distWarning}<div class="activity-groups">${match ? activityGroup(match.full,'full') + activityGroup(match.ratio,'ratio') : activityGroup(store,kind)}</div>${match ? calculatorMarkup(match,index) : ''}</div><span class="store-kind">${match ? '两类名单交集' : kind === 'full' ? '实付满返' : '比例返'}</span></article>`;
}
function renderList() {
  const profitWrap = $('only-profit-wrap');
  if (profitWrap) profitWrap.hidden = tab !== 'overlap';
  const report = demo || state?.report;
  const searchRaw = $('search')?.value?.trim?.() ?? '';
  const parsedSearch = parseSearchQuery(searchRaw);
  const saveSearchBtn = $('save-search');
  if (saveSearchBtn) saveSearchBtn.disabled = !searchRaw;
  const onlyAvailable = !!$('only-available')?.checked;
  const hideSoldOut = !!$('hide-sold-out')?.checked;
  const onlyNoReview = !!$('only-no-review')?.checked;
  const onlyProfit = !!$('only-profit')?.checked;
  const onlyFavorites = !!$('only-favorites')?.checked;
  const rawSort = $('sort-mode')?.value;
  const sortMode = ['distance', 'net_asc', 'rate_desc'].includes(rawSort) ? rawSort : 'default';
  const hasRemaining = a => a?.inventoryState === 'reported_remaining' || (a?.inventoryState == null && typeof a?.inventory === 'number' && Number.isFinite(a.inventory) && a.inventory > 0);
  const acceptsActivity = a => {
    if (onlyAvailable && !hasRemaining(a)) return false;
    if (hideSoldOut && isSoldOutActivity(a)) return false;
    if (onlyNoReview && !isNoReviewActivity(a)) return false;
    return true;
  };
  let rows = report ? tab === 'overlap' ? [...report.matches, ...report.candidates].map(m => ({ store:m.full, match:m })) : (tab === 'full' ? report.fullStores : report.ratioStores).map(store => ({ store })) : [];
  rows = rows.filter(({store, match}) => matchesSearchQuery([store?.name, match?.ratio?.name], parsedSearch));
  const searchedCount = rows.length;
  if (onlyFavorites) {
    rows = rows.filter(({store, match}) => isFavoriteStore(store, match));
  }
  if (onlyAvailable || hideSoldOut || onlyNoReview) {
    rows = rows.flatMap(({store, match}) => {
      if (match) {
        const fullActs = match.full.activities.filter(acceptsActivity);
        const ratioActs = match.ratio.activities.filter(acceptsActivity);
        if (!fullActs.length || !ratioActs.length) return [];
        const nextFull = { ...match.full, activities: fullActs }, nextRatio = { ...match.ratio, activities: ratioActs };
        return [{ store: nextFull, match: { ...match, full: nextFull, ratio: nextRatio } }];
      }
      const acts = store.activities.filter(acceptsActivity);
      return acts.length ? [{ store: { ...store, activities: acts } }] : [];
    });
  }
  if (onlyProfit && tab === 'overlap' && typeof bestCombination === 'function') {
    rows = rows.filter(({match}) => {
      if (!match) return false;
      const best = bestCombination(match.full.activities, match.ratio.activities);
      return Boolean(best && best.status === 'ok' && best.net <= 0);
    });
  }
  let missingDistanceCount = 0;
  let unrankedCount = 0;
  if (sortMode === 'distance' && rows.length) {
    const decorated = rows.map((item, idx) => {
      const dist = resolveDistanceInfo(item.store, item.match).meters;
      if (dist == null) missingDistanceCount++;
      return { item, idx, dist };
    });
    decorated.sort((a, b) => {
      if (a.dist != null && b.dist != null) return a.dist !== b.dist ? a.dist - b.dist : a.idx - b.idx;
      if (a.dist != null) return -1;
      if (b.dist != null) return 1;
      return a.idx - b.idx;
    });
    rows = decorated.map(entry => entry.item);
  } else if (sortMode === 'net_asc' && rows.length) {
    const decorated = rows.map((item, idx) => {
      const score = netSortScore(item.store, item.match, tab);
      if (!Number.isFinite(score)) unrankedCount++;
      return { item, idx, score };
    });
    decorated.sort((a, b) => {
      if (Number.isFinite(a.score) && Number.isFinite(b.score)) return a.score !== b.score ? a.score - b.score : a.idx - b.idx;
      if (Number.isFinite(a.score)) return -1;
      if (Number.isFinite(b.score)) return 1;
      return a.idx - b.idx;
    });
    rows = decorated.map(entry => entry.item);
  } else if (sortMode === 'rate_desc' && rows.length) {
    const decorated = rows.map((item, idx) => {
      const score = rateSortScore(item.store, item.match, tab);
      if (!Number.isFinite(score)) unrankedCount++;
      return { item, idx, score };
    });
    decorated.sort((a, b) => {
      if (Number.isFinite(a.score) && Number.isFinite(b.score)) return a.score !== b.score ? b.score - a.score : a.idx - b.idx;
      if (Number.isFinite(a.score)) return -1;
      if (Number.isFinite(b.score)) return 1;
      return a.idx - b.idx;
    });
    rows = decorated.map(entry => entry.item);
  }
  const hasFilter = onlyAvailable || hideSoldOut || onlyNoReview || (onlyProfit && tab === 'overlap') || onlyFavorites;
  const filterStatus = $('filter-status');
  if (filterStatus) {
    const active = Boolean(report && (hasFilter || sortMode !== 'default'));
    filterStatus.hidden = !active;
    if (active) {
      const parts = [];
      if (onlyAvailable && !hideSoldOut && !onlyNoReview && !onlyFavorites && !(onlyProfit && tab === 'overlap')) {
        parts.push(`已开启本地筛选：仅显示接口明确有余量（>0）的活动，不含明确无名额与名额未知（${rows.length} / ${searchedCount} 家）`);
      } else if (hasFilter) {
        const flags = [
          ...(onlyAvailable ? ['仅看有余量（>0）'] : []),
          ...(hideSoldOut ? ['隐藏已抢光'] : []),
          ...(onlyNoReview ? ['只看免评价'] : []),
          ...(onlyProfit && tab === 'overlap' ? ['只看 0 元/倒赚'] : []),
          ...(onlyFavorites ? ['只看收藏'] : []),
        ];
        parts.push(`已开启本地筛选（${flags.join(' + ')}）：当前符合 ${rows.length} / ${searchedCount} 家`);
      }
      if (sortMode === 'distance') parts.push(missingDistanceCount > 0 ? `已按距离由近到远排序（${missingDistanceCount} 家距离未知排在末尾）` : '已按距离由近到远排序');
      else if (sortMode === 'net_asc') parts.push(unrankedCount > 0 ? `已按到手最省钱排序（${unrankedCount} 家无法试算排在末尾）` : '已按到手最省钱排序');
      else if (sortMode === 'rate_desc') parts.push(unrankedCount > 0 ? `已按返现比例由高到低排序（${unrankedCount} 家缺比例排在末尾）` : '已按返现比例由高到低排序');
      filterStatus.textContent = parts.join('；') + '。';
    } else {
      filterStatus.textContent = '';
    }
  }
  if (rows.length) { $('result-list').innerHTML = rows.map(({store, match},index) => row(store, tab, match,index)).join(''); rows.forEach(({match},index)=>{if(match)bindCalculator(match,index);}); return; }
  let title = '从一个位置开始', detail = '设置位置后点击查询，或先查看演示。不会自动调用真实接口。';
  if (report) {
    if (onlyFavorites && searchedCount > 0) { title = '当前列表中没有已收藏的门店'; detail = '点卡片上的星标 ☆ 即可收藏常吃门店；取消勾选「只看收藏」可查看完整名单。'; }
    else if (onlyProfit && tab === 'overlap' && searchedCount > 0) { title = '当前筛选下没有 0 元免单或倒赚商家'; detail = '取消勾选「只看 0 元/倒赚」可查看其余可叠加的优惠商家。'; }
    else if (onlyNoReview && searchedCount > 0) { title = '当前筛选下没有明确免评价的商家'; detail = '「只看免评价」仅保留活动条件明确标注免评的门店（重合页需两边均免评）；取消勾选可查看全部。'; }
    else if (onlyAvailable && searchedCount > 0) { title = '当前筛选下没有明确有余量的商家'; detail = '「仅看有余量」仅保留接口明确返回余量大于 0 的活动，不含明确无名额与名额未知活动；取消勾选可查看完整名单。'; }
    else if (hideSoldOut && searchedCount > 0) { title = '当前筛选下活动均已抢光'; detail = '取消勾选「隐藏已抢光」可查看全部活动。'; }
    else if (parsedSearch.active) { title = '没有找到符合搜索条件的门店'; detail = '支持逗号分隔多词、感叹号排除词（如 奶茶,咖啡,!机场）；试试更短的关键词或切换名单。'; }
    else if (tab !== 'overlap') { title = '本次未取得有效名单'; detail = '请检查采集范围和错误信息；空名单不一定代表附近没有活动。'; }
    else if (report.status === 'partial' || report.status === 'blocked') { title = '采集不完整，暂不能判断重合'; detail = '仍可切换查看已取得的名单。上方提醒会说明未取得或未纳入的活动；无需因缺字段而反复查询。'; }
    else { title = '本次样本暂未发现重合'; detail = '不代表附近没有重合商家。可以查看两侧名单；分页覆盖和异名门店仍可能影响结果。'; }
  }
  $('result-list').innerHTML = `<div class="empty">${emptyIcon}<h3>${title}</h3><p>${detail}</p></div>`;
}
function renderChannelPills() {
  if (!state) return;
  const compact = Boolean(globalThis.mobileApp);
  const xcPill = $('pill-xiaochan');
  if (xcPill) {
    const waf = state.xiaochanWaf;
    const wafMin = waf?.active && waf.cooldownUntil > Date.now()
      ? Math.max(1, Math.ceil((waf.cooldownUntil - Date.now()) / 60000))
      : 0;
    if (wafMin > 0) {
      xcPill.textContent = compact ? `小蚕 · 403冷却${wafMin}分` : `小蚕 · 403 建议冷却（剩 ${wafMin} 分）`;
      xcPill.className = 'channel-pill is-cooldown';
    } else {
      xcPill.textContent = compact ? '小蚕 · 就绪' : '小蚕 · 免登录';
      xcPill.className = 'channel-pill is-ready';
    }
  }
  const xxPill = $('pill-xiaoxiao'), wmPill = $('pill-waimai');
  if (!xxPill || !wmPill) return;
  const hasXx = Boolean(state.credentials?.hasXiaoxiaoToken);
  const hasWm = Boolean(state.credentials?.hasWaimaiToken);
  xxPill.textContent = compact
    ? (hasXx ? '晓晓 · 已配' : '晓晓 · 未配')
    : (hasXx ? '晓晓 · 已配置令牌' : '晓晓 · 未配置令牌（跳过）');
  xxPill.className = hasXx ? 'channel-pill is-ready' : 'channel-pill';
  const cd = state.waimaiCooldown;
  const remainingMin = cd?.nextAllowedAt > Date.now() ? Math.max(1, Math.ceil((cd.nextAllowedAt - Date.now()) / 60000)) : 0;
  if (!hasWm) {
    wmPill.textContent = compact ? '歪麦 · 未配' : '歪麦 · 未配置令牌（跳过）';
    wmPill.className = 'channel-pill';
  } else if (remainingMin > 0) {
    wmPill.textContent = compact ? `歪麦 · 冷却${remainingMin}分` : `歪麦 · 45分防封冷却（剩 ${remainingMin} 分，复用缓存）`;
    wmPill.className = 'channel-pill is-cooldown';
  } else {
    wmPill.textContent = compact ? '歪麦 · 就绪' : '歪麦 · 已配置令牌（可拉取）';
    wmPill.className = 'channel-pill is-ready';
  }
  if ($('edit-credentials')) $('edit-credentials').disabled = !!state.busy;
}
function renderQueryControls() {
  const location = state.location;
  const wait = Math.max(0, Math.ceil((state.nextAllowedAt - Date.now()) / 1000));
  $('query').disabled = state.busy || !!locationOperation || wait > 0 || !location;
  $('query').firstChild.textContent = state.busy ? '正在查询…' : wait ? `${wait} 秒后可查询` : '查询重合商家';
  const stopBtn = $('stop-query');
  if (stopBtn) {
    stopBtn.hidden = !state.busy;
    if (!state.busy) stopBtn.disabled = false;
  }
  if ($('search-radius')) $('search-radius').disabled = !!state.busy;
  const waf = state.xiaochanWaf;
  const wafMin = !state.busy && wait === 0 && waf?.active && waf.cooldownUntil > Date.now()
    ? Math.max(1, Math.ceil((waf.cooldownUntil - Date.now()) / 60000))
    : 0;
  const wafReqs = Number(waf?.requestsBeforeBlock) || 0;
  $('query-hint').textContent = state.busy
    ? state.progress || '正在获取活动名单…'
    : wait
      ? '稍作等待，减少接口压力'
      : wafMin > 0
        ? `小蚕近期触发 403（上次发 ${wafReqs} 次请求），建议关闭 VPN、改单点或约 ${wafMin} 分钟后再试；仍可手动重试`
        : '手动查询 · 不会自动刷新接口';
  if (globalThis.mobileApp) $('query-hint').hidden = !state.busy && wait === 0 && wafMin === 0;
  renderChannelPills();
  renderXiaochanFilters();
}
function render() {
  if (!state) return;
  const report = demo || state.report;
  const location = state.location;
  $('location-name').textContent = location?.label || '尚未设置';
  $('location-detail').textContent = location ? `${location.lat}, ${location.lng} · ${location.adcode}` : globalThis.mobileApp ? '位置仅保存在这台手机' : '位置仅保存在这台电脑';
  $('edit-location').textContent = globalThis.mobileApp ? (location ? '修改' : '设置') : (location ? '修改位置' : '设置位置');
  $('edit-location').disabled = state.busy;
  $('import-location').disabled = state.busy;
  renderRecentLocations();
  renderLocationControls();
  $('pages').disabled = state.busy;
  renderQueryControls();
  $('result-meta').textContent = report ? `${report.source === 'demo' ? '虚构演示' : report.source === 'live' ? (globalThis.mobileApp ? '真实数据' : '真实接口数据') : '导入数据'} · ${globalThis.mobileApp ? time(report.generatedAt).replace(/ 北京时间$/, '') : time(report.generatedAt)}${report.context ? ' · ' + report.context.locationLabel : ''}` : '还没有查询结果';
  $('demo-banner').hidden = !demo;
  $('scope-note').hidden = !report || !!demo;
  if (report && !demo) {
    const stops = { upstream_end: '上游明确无下一页', page_limit: '达到本次请求上限，非全部商家', empty_page: '返回空页', short_page: '响应不足一页', missing_cursor: '未提供下一页游标', no_progress: '连续两次无新增门店', distance_limit: '超出 5km 配送半径自动停页', cooldown_cached: '45 分钟防封冷却复用缓存', cooldown_skipped: '45 分钟防封冷却跳过', token_missing: '未配置令牌跳过', waf: '上游拦截', auth_required:'要求登录或令牌失效', not_requested:'尚未请求', user_stopped:'已手动停止，保留已获取结果', error: '请求失败' };
    const channelLabel = { full: '小蚕满返', ratio: '小蚕比例返', xiaoxiao: '晓晓优选', waimai: '歪麦霸王餐' };
    const actual = report.pagination ? Object.entries(report.pagination).map(([kind, stats]) => {
      const label = channelLabel[kind] || kind;
      if (stats.stopReason === 'cooldown_cached') return `${label}：命中 45 分钟防封冷却，已复用上次缓存（满返 ${stats.fullStores ?? 0} 家 / 比例返 ${stats.ratioStores ?? 0} 家）`;
      if (stats.stopReason === 'cooldown_skipped' || stats.stopReason === 'token_missing') return `${label}：${stops[stats.stopReason]}`;
      const pointsText = stats.plannedPoints > 1 ? `，完成 ${stats.completedPoints ?? 0}/${stats.plannedPoints} 个扫描点` : '';
      return `${label}：请求 ${stats.requests} 次${pointsText}，取得 ${stats.stores} 家（${stops[stats.stopReason] || stats.stopReason || '停止原因未知'}）`;
    }).join('；') + '。' : '';
    const scopeKey = state.attempt?.context?.queryId ?? state.attempt?.generatedAt ?? report.context?.queryId ?? report.generatedAt;
    if (scopeNoticeKey !== scopeKey) { $('scope-note').open = false; scopeNoticeKey = scopeKey; }
    const filterSummary = describeXiaochanFilters(report.context?.xiaochanFilters);
    const radiusMeters = Number(report.context?.searchRadiusMeters || 0);
    const radiusSummary = radiusMeters > 0 ? `小蚕周边 ${radiusMeters / 1000} 公里多点扩搜` : '';
    $('scope-summary').textContent = !state.resultMatchesLocation ? '历史结果，与当前位置不同 · 采集范围与统计' : (filterSummary || radiusSummary) ? `采集范围与统计 · ${[radiusSummary, filterSummary ? '已启用小蚕上游筛选' : ''].filter(Boolean).join(' / ')}（有限样本）` : '采集范围与统计 · 有限样本，非全量';
    $('scope-detail').textContent = [!state.resultMatchesLocation ? '以下为历史结果，不对应当前设置的位置。重新查询后才会更新。' : '', radiusSummary ? `本次已开启${radiusSummary}，仅保留距离明确在 ${radiusMeters / 1000} 公里以内的门店；晓晓与歪麦仍保持单点。` : '', filterSummary ? `本次小蚕满返上游筛选：${filterSummary}（仅作用于小蚕满返，不代表未筛选全量）。` : '', report.status === 'partial' ? '本次取得了部分名单，重合结论可能漏项。具体原因见上方提醒。' : '这是一次有限样本，不保证全量；已自动过滤闪购与非美团活动。', actual, '歪麦内置 45 分钟防封硬冷却；时间未提供不代表全天有效。'].filter(Boolean).join(' ');
  }
  const attempt = state.attempt;
  const errors = !demo && attempt ? attempt.errors || [] : [];
  const partialAttempt = attempt?.status === 'partial' && !attempt?.persistenceError;
  $('attempt').className = partialAttempt ? 'notice warning' : 'notice error';
  $('attempt').setAttribute('role', partialAttempt ? 'status' : 'alert');
  $('attempt').hidden = !errors.length && !attempt?.persistenceError || !!demo;
  const attemptStats = attempt?.pagination ? Object.entries(attempt.pagination).map(([kind,s])=>`${({full:'小蚕满返',ratio:'小蚕比例返',xiaoxiao:'晓晓优选',waimai:'歪麦霸王餐'})[kind] || kind}：计划最多 ${s.plannedPages ?? '-'} 页 / 实际请求 ${s.requests} 次 / 有效门店 ${s.stores} 家 / ${s.partial?'部分样本':'上游已结束'} / 停止：${({waf:'上游拦截',auth_required:'要求登录或令牌失效',error:'请求失败',page_limit:'达到上限，非全量',empty_page:'空页',upstream_end:'上游明确结束',no_progress:'无新增',distance_limit:'超 5km 停页',cooldown_cached:'45分冷却复用缓存',cooldown_skipped:'45分冷却跳过',token_missing:'未配置令牌',missing_cursor:'缺少游标',short_page:'不足一页'})[s.stopReason] || s.stopReason}`).join('；') : '';
  const formatAttemptError = e => `${({full:'小蚕实付满返', ratio:'小蚕比例返', xiaoxiao:'晓晓优选', waimai:'歪麦霸王餐', query:'查询'})[e.source] || e.source}：${e.message}${e.upstreamCode ? `（上游业务码 ${e.upstreamCode}）` : ''}${e.upstreamMessage ? `：${e.upstreamMessage}` : ''}`;
  const keptHistory = errors.length && state.report && attempt?.generatedAt !== state.report.generatedAt;
  const attemptText = errors.map(formatAttemptError).join('；') + (attempt?.persistenceError ? '；' + attempt.persistenceError : '') + (keptHistory ? '。未覆盖上次结果，以下仍为历史名单。' : '');
  const fullAttemptDetail = [attemptText, attemptStats].filter(Boolean).join(' ');
  const isWafBlocked = !partialAttempt && (errors.some(e => e.code === 'UPSTREAM_WAF' || e.code === 'SKIPPED_UPSTREAM_WAF') || Object.values(attempt?.pagination || {}).some(s => s?.stopReason === 'waf'));
  const liveVpn = isLiveVpnActive();
  const recordedVpn = Boolean(attempt?.vpnActive);
  const primaryErrors = errors.filter(e => !String(e.code || '').startsWith('SKIPPED_'));
  let criticalSummary = '';
  if (!partialAttempt && (errors.length || attempt?.persistenceError)) {
    if (isWafBlocked) {
      const wafHint = liveVpn
        ? '检测到当前已开启 VPN，小蚕接口被上游 WAF 拦截（HTTP 403）。请关闭 VPN，或将 gw.xiaocantech.com 设为直连后重新查询。'
        : recordedVpn
          ? '检测到本次查询时已开启 VPN，小蚕接口被上游 WAF 拦截（HTTP 403）。请确认已关闭 VPN 或将 gw.xiaocantech.com 设为直连后重新查询。'
          : '小蚕接口被上游 WAF 拦截（HTTP 403）。如开启了 VPN 或代理，请先关闭（或将 gw.xiaocantech.com 设为直连）后重新查询。';
      criticalSummary = wafHint + (attempt?.persistenceError ? ' ' + attempt.persistenceError : '') + (keptHistory ? ' 未覆盖上次结果，以下仍为历史名单。' : '');
    } else {
      const shownErrors = (primaryErrors.length ? primaryErrors : errors).map(formatAttemptError).join('；');
      criticalSummary = shownErrors + (attempt?.persistenceError ? (shownErrors ? '；' : '') + attempt.persistenceError : '') + (keptHistory ? '。未覆盖上次结果，以下仍为历史名单。' : '');
    }
  }
  const hasExtraDetails = !partialAttempt && Boolean(fullAttemptDetail) && (Boolean(attemptStats) || isWafBlocked || primaryErrors.length !== errors.length);
  const attemptKey = attempt?.context?.queryId ?? attempt?.generatedAt;
  if (attemptNoticeKey !== attemptKey) { $('attempt-details').open = false; attemptNoticeKey = attemptKey; }
  $('attempt-summary').textContent = partialAttempt ? '部分渠道或活动查询异常，名单可能不完整' : '查看错误详情与请求统计';
  $('attempt-details').hidden = partialAttempt ? false : !hasExtraDetails;
  $('attempt-detail').textContent = (partialAttempt || hasExtraDetails) ? fullAttemptDetail : '';
  $('attempt-critical').hidden = !!partialAttempt;
  $('attempt-critical').textContent = partialAttempt ? '' : criticalSummary;
  $('query-id').textContent=state.attempt?.context?.queryId ? '查询编号 '+state.attempt.context.queryId+' · 代码版本 '+(state.codeVersion??'未知') : '代码版本 '+(state.codeVersion??'未知');
  const counts = report?.counts;
  $('query-summary').hidden=!report;
  if(report){
    const label=report.source==='demo'?'虚构演示':state.busy?'正在查询，以下为已保存名单':attempt?.status==='blocked'?'上次保存的名单':report.legacyProjection?'历史名单':'本次多平台名单';
    $('query-summary').textContent=globalThis.mobileApp
      ? `满返 ${counts.fullStores} 家 · 比例返 ${counts.ratioStores} 家 · 确认重合 ${counts.confirmed} 家 / ${counts.candidatePairs} 对待核对${report.status==='partial'?'（部分渠道异常）':''}`
      : label+'：满返 '+counts.fullStores+' 家，比例返 '+counts.ratioStores+' 家；确认重合 '+counts.confirmed+' 家，跨平台/同名待核对 '+counts.candidatePairs+' 对。'+(report.status==='partial'?'部分渠道异常，详见上方提醒。':'');
  }
  $('count-overlap').textContent = counts ? (globalThis.mobileApp ? (counts.candidatePairs ? `${counts.confirmed}+${counts.candidatePairs}` : String(counts.confirmed)) : `${counts.confirmed} 家确认 / ${counts.candidatePairs} 对待核对`) : '0';
  $('count-full').textContent = counts?.fullStores ?? 0;
  $('count-ratio').textContent = counts?.ratioStores ?? 0;
  $('coverage').hidden = !report;
  $('notes').innerHTML = report ? report.notes.map(n => `<li>${esc(n)}</li>`).join('') : '';
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
  renderList();
}
function syncPrefsFromState(prefs) {
  if (prefsSynced || !prefs || typeof prefs !== 'object') return;
  prefsSynced = true;
  const migration = {};
  let localTheme = '';
  try { localTheme = globalThis.localStorage?.getItem?.('waimai-theme') || ''; } catch {}
  if (prefs.theme === 'dark' || prefs.theme === 'light') {
    if (prefs.theme === 'light' && localTheme === 'dark') {
      applyTheme('dark');
      migration.theme = 'dark';
    } else {
      applyTheme(prefs.theme);
      try { globalThis.localStorage?.setItem?.('waimai-theme', prefs.theme); } catch {}
    }
  }
  const serverFavs = Array.isArray(prefs.favorites) ? prefs.favorites.map(normFavoriteKey).filter(Boolean) : [];
  if (serverFavs.length) {
    memoryFavorites = new Set(serverFavs);
    try { globalThis.localStorage?.setItem?.(FAVORITES_STORAGE_KEY, JSON.stringify([...memoryFavorites].slice(0, 300))); } catch {}
  } else {
    const localFavs = new Set();
    try {
      const raw = globalThis.localStorage?.getItem?.(FAVORITES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const key = typeof item === 'string' ? normFavoriteKey(item) : normFavoriteKey(item?.key ?? item?.name);
            if (key) localFavs.add(key);
          }
        }
      }
    } catch {}
    memoryFavorites = localFavs;
    if (localFavs.size) migration.favorites = [...localFavs].slice(0, 300);
  }
  const serverSearches = Array.isArray(prefs.savedSearches)
    ? prefs.savedSearches.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()).slice(0, 16)
    : [];
  if (serverSearches.length) {
    memorySavedSearches = serverSearches;
    try { globalThis.localStorage?.setItem?.(SAVED_SEARCHES_KEY, JSON.stringify(serverSearches)); } catch {}
  } else {
    let localSearches = [];
    try {
      const raw = globalThis.localStorage?.getItem?.(SAVED_SEARCHES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) localSearches = parsed.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()).slice(0, 16);
    } catch {}
    memorySavedSearches = localSearches;
    if (localSearches.length) migration.savedSearches = localSearches;
  }
  renderSavedSearches();
  const radiusEl = $('search-radius');
  const serverRadius = Number(prefs.searchRadiusMeters || 0);
  if (radiusEl && [0, 3000, 5000, 10000].includes(serverRadius)) {
    let localRadius = 0;
    try { localRadius = Number(globalThis.localStorage?.getItem?.(SEARCH_RADIUS_KEY) || 0); } catch {}
    if (serverRadius === 0 && [3000, 5000, 10000].includes(localRadius)) {
      radiusEl.value = String(localRadius);
      migration.searchRadiusMeters = localRadius;
    } else {
      radiusEl.value = String(serverRadius);
      try { globalThis.localStorage?.setItem?.(SEARCH_RADIUS_KEY, String(serverRadius)); } catch {}
    }
  }
  renderXiaochanFilters();
  if (Object.keys(migration).length) persistUiPrefsPatch(migration);
}
async function refresh() {
  try { state = await api('/api/state'); $('retry-connect').hidden=true; if(!connected){message('');connected=true;} if (localError) { message(globalThis.mobileApp ? '手机本地数据已恢复' : '本地服务已恢复'); localError = ''; } syncPrefsFromState(state?.prefs); render(); if (state.busy) poll(); }
  catch (e) { localError = e.message; $('retry-connect').hidden=false; message(globalThis.mobileApp ? '手机本地存储暂不可用，请稍后重试。' : '服务暂未连接，可能正在唤醒。请稍后点击重试；本地使用时请确认启动窗口仍在运行。', true); }
}
globalThis.mobileAppRefresh = refresh;
async function poll() {
  if (polling) return; polling = true;
  globalThis.mobileApp?.setKeepScreenOn?.(true);
  try {
    while (state?.busy) {
      await new Promise(r => setTimeout(r, 800));
      let status = null;
      try { status = await api('/api/status'); } catch { status = null; }
      if (status && typeof status.busy === 'boolean') {
        state = {
          ...state,
          busy: status.busy,
          progress: status.progress ?? state.progress,
          nextAllowedAt: status.nextAllowedAt ?? state.nextAllowedAt,
          ...(status.waimaiCooldown !== undefined ? { waimaiCooldown: status.waimaiCooldown } : {}),
          ...(status.xiaochanWaf !== undefined ? { xiaochanWaf: status.xiaochanWaf } : {}),
        };
        if (state.busy) {
          renderQueryControls();
        } else {
          state = await api('/api/state');
          render();
        }
      } else {
        state = await api('/api/state');
        if (state.busy) renderQueryControls(); else render();
      }
    }
    // 具体原因已显示在结果提醒中，不再叠加第二条通用报错。
    message(state.attempt?.errors?.length || state.attempt?.persistenceError ? '' : '查询完成，结果已保存在本机。');
  } catch { message(globalThis.mobileApp ? '查询状态读取失败，请稍后刷新查看；请保持应用在前台。' : '服务连接中断；查询可能仍在运行。刷新页面可恢复查看。', true); }
  finally { polling = false; globalThis.mobileApp?.setKeepScreenOn?.(false); }
}
$('edit-location').addEventListener('click', () => {
  $('location-form').hidden = !$('location-form').hidden;
  if (!$('location-form').hidden) { for (const key of ['label','lat','lng','adcode','city']) $('location-form').elements[key].value = state?.location?.[key] ?? ''; locationCandidate = false; $('address-results').replaceChildren(); (globalThis.mobileApp ? $('address-keyword') : $('location-form').elements.label).focus(); renderLocationControls(); }
});
$('cancel-location').onclick = () => { $('location-form').hidden = true; $('edit-location').focus(); };
$('location-form').addEventListener('submit', async event => {
  event.preventDefault(); if (state.busy || locationOperation || (globalThis.mobileApp && !locationCandidate)) return; const form = event.currentTarget; const value = Object.fromEntries(new FormData(form));
  try { state = await api('/api/location', value); form.hidden = true; message('位置已保存，仅用于后续查询。'); render(); $('query').focus(); }
  catch(e) { message(e.message, true); }
});
$('import-location').onclick = async () => {
  try { state = await api('/api/import-location', {}); $('location-form').hidden = true; message('已导入旧 PoC 位置，旧配置未修改。'); render(); }
  catch(e) { message(e.message, true); }
};
if ($('edit-credentials')) {
  $('edit-credentials').addEventListener('click', async () => {
    if (state?.busy) return;
    if (globalThis.mobileApp?.openSettings) {
      try { await globalThis.mobileApp.openSettings(); await refresh(); } catch (e) { message(e.message, true); }
      return;
    }
    const form = $('credentials-form');
    if (!form) return;
    form.hidden = !form.hidden;
    if (!form.hidden) { form.reset(); form.elements.xiaoxiaoToken?.focus(); }
  });
}
if ($('cancel-credentials')) $('cancel-credentials').onclick = () => { $('credentials-form').hidden = true; $('edit-credentials')?.focus(); };
if ($('credentials-form')) {
  $('credentials-form').addEventListener('submit', async event => {
    event.preventDefault(); if (state?.busy) return;
    const form = event.currentTarget;
    const payload = { xiaoxiaoToken: form.elements.xiaoxiaoToken.value, waimaiToken: form.elements.waimaiToken.value };
    try { state = await api('/api/credentials', payload); form.reset(); form.hidden = true; message('渠道令牌已加密/保存在本机，下次查询生效。'); render(); }
    catch (e) { message(e.message, true); }
  });
}
if ($('clear-xiaoxiao-token')) {
  $('clear-xiaoxiao-token').onclick = async () => {
    if (state?.busy) return;
    try { state = await api('/api/credentials', { clearXiaoxiao: true }); message('已清空晓晓令牌。'); render(); }
    catch (e) { message(e.message, true); }
  };
}
if ($('clear-waimai-token')) {
  $('clear-waimai-token').onclick = async () => {
    if (state?.busy) return;
    try { state = await api('/api/credentials', { clearWaimai: true }); message('已清空歪麦令牌。'); render(); }
    catch (e) { message(e.message, true); }
  };
}
let vpnConfirmDismissedSession = false, vpnConfirmResolver = null;
function isLiveVpnActive() {
  try { return Boolean(globalThis.mobileApp?.isVpnActive?.()); } catch { return false; }
}
function closeVpnConfirmModal(proceed) {
  const modal = $('vpn-confirm-modal');
  if (modal) modal.hidden = true;
  if (proceed && $('vpn-confirm-skip')?.checked) vpnConfirmDismissedSession = true;
  const resolve = vpnConfirmResolver;
  vpnConfirmResolver = null;
  resolve?.(Boolean(proceed));
}
function confirmQueryUnderVpn() {
  if (!isLiveVpnActive() || vpnConfirmDismissedSession) return Promise.resolve(true);
  const modal = $('vpn-confirm-modal'), proceedBtn = $('vpn-confirm-proceed'), cancelBtn = $('vpn-confirm-cancel');
  if (!modal || !proceedBtn || !cancelBtn) return Promise.resolve(true);
  if (vpnConfirmResolver) return Promise.resolve(false);
  if ($('vpn-confirm-skip')) $('vpn-confirm-skip').checked = false;
  modal.hidden = false;
  cancelBtn.focus?.();
  return new Promise(resolve => { vpnConfirmResolver = resolve; });
}
if ($('vpn-confirm-modal')) {
  $('vpn-confirm-modal').hidden = true;
  $('vpn-confirm-modal').addEventListener('click', event => {
    if (event?.target === $('vpn-confirm-modal')) closeVpnConfirmModal(false);
  });
}
if ($('vpn-confirm-cancel')) $('vpn-confirm-cancel').onclick = () => closeVpnConfirmModal(false);
if ($('vpn-confirm-proceed')) $('vpn-confirm-proceed').onclick = () => closeVpnConfirmModal(true);
if (typeof document?.addEventListener === 'function') {
  document.addEventListener('keydown', event => {
    if (event?.key === 'Escape' && vpnConfirmResolver) closeVpnConfirmModal(false);
  });
}
$('query').onclick = async () => {
  if (!state || state.busy || locationOperation || !state.location) return;
  if (isLiveVpnActive() && !vpnConfirmDismissedSession) {
    const confirmed = await confirmQueryUnderVpn();
    if (!confirmed || !state || state.busy || locationOperation || !state.location) return;
  }
  $('query').disabled = true; demo = null; message('');
  const searchRadiusMeters = Number($('search-radius')?.value || 0);
  globalThis.mobileApp?.setKeepScreenOn?.(true);
  try { state = await api('/api/query', { pages:Number($('pages').value), locationKey:state.locationKey, xiaochanFilters:currentXiaochanFilters(), ...(searchRadiusMeters > 0 ? { searchRadiusMeters } : {}) }); render(); poll(); }
  catch(e) { globalThis.mobileApp?.setKeepScreenOn?.(false); message(e.message, true); await refresh(); }
};
if ($('stop-query')) {
  $('stop-query').onclick = async () => {
    if (!state?.busy) return;
    $('stop-query').disabled = true;
    try { state = await api('/api/query/stop', {}); renderQueryControls(); }
    catch (e) { message(e.message, true); }
  };
}
function loadSavedSearches() {
  if (Array.isArray(memorySavedSearches)) return memorySavedSearches.slice(0, 16);
  try {
    const raw = globalThis.localStorage?.getItem?.(SAVED_SEARCHES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()).slice(0, 16) : [];
    memorySavedSearches = list;
    return list.slice(0, 16);
  } catch {
    memorySavedSearches = [];
    return [];
  }
}
function persistSavedSearches(list) {
  const next = Array.isArray(list) ? list.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()).slice(0, 16) : [];
  memorySavedSearches = next;
  try { globalThis.localStorage?.setItem?.(SAVED_SEARCHES_KEY, JSON.stringify(next)); } catch {}
  typeof persistUiPrefsPatch === 'function' && persistUiPrefsPatch({ savedSearches: next });
}
function renderSavedSearches() {
  const box = $('saved-searches'), listEl = $('saved-search-list');
  if (!box || !listEl) return;
  const items = loadSavedSearches();
  box.hidden = !items.length;
  listEl.replaceChildren();
  for (const term of items) {
    const chip = document.createElement('span');
    chip.className = 'recent-chip saved-chip';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'recent-pick';
    pick.textContent = term;
    pick.onclick = () => {
      if ($('search')) $('search').value = term;
      renderList();
    };
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'recent-delete';
    del.textContent = '×';
    del.setAttribute('aria-label', '删除常用搜索 ' + term);
    del.onclick = () => {
      persistSavedSearches(loadSavedSearches().filter(x => x !== term));
      renderSavedSearches();
    };
    chip.append(pick, del);
    listEl.append(chip);
  }
}
if ($('save-search')) {
  $('save-search').onclick = () => {
    const term = $('search')?.value?.trim?.() ?? '';
    if (!term) return;
    const next = [term, ...loadSavedSearches().filter(x => x !== term)].slice(0, 16);
    persistSavedSearches(next);
    renderSavedSearches();
    message('已保存常用搜索词「' + term + '」。');
  };
}
if ($('search-radius')) {
  try {
    const savedRadius = globalThis.localStorage?.getItem?.(SEARCH_RADIUS_KEY);
    if (savedRadius && ['0', '3000', '5000', '10000'].includes(savedRadius)) $('search-radius').value = savedRadius;
  } catch {}
  $('search-radius').addEventListener('change', () => {
    const val = Number($('search-radius').value || 0);
    try { globalThis.localStorage?.setItem?.(SEARCH_RADIUS_KEY, String(val)); } catch {}
    typeof persistUiPrefsPatch === 'function' && persistUiPrefsPatch({ searchRadiusMeters: val });
    renderXiaochanFilters();
  });
}
renderSavedSearches();
if ($('xc-only-grabbable')) $('xc-only-grabbable').addEventListener('change', renderXiaochanFilters);
if ($('pages')) $('pages').addEventListener('change', renderXiaochanFilters);
if (typeof document?.querySelectorAll === 'function') {
  document.querySelectorAll('[data-xc-category]').forEach(button => {
    button.onclick = () => {
      if (state?.busy) return;
      const id = Number(button.dataset?.xcCategory);
      if (![4, 10, 3].includes(id)) return;
      if (selectedXcCategories.has(id)) selectedXcCategories.delete(id);
      else selectedXcCategories.add(id);
      renderXiaochanFilters();
    };
  });
}
if ($('reset-xiaochan-filters')) {
  $('reset-xiaochan-filters').onclick = () => {
    if (state?.busy) return;
    if ($('xc-only-grabbable')) $('xc-only-grabbable').checked = false;
    selectedXcCategories.clear();
    renderXiaochanFilters();
  };
}
renderXiaochanFilters();
$('demo').onclick = async () => {
  try {
    demo = await api('/api/demo');
    $('search').value = '';
    message('');
    render();
    if (globalThis.mobileApp) {
      const more = $('mobile-more-tools');
      if (more) more.open = false;
      $('results-heading')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  } catch(e) { message(e.message, true); }
};
$('leave-demo').onclick = () => { demo = null; $('search').value = ''; render(); };
let searchDebounceTimer = null;
function currentTabRawCount() {
  const report = demo || state?.report;
  if (!report) return 0;
  if (tab === 'overlap') return (report.matches?.length ?? 0) + (report.candidates?.length ?? 0);
  return (tab === 'full' ? report.fullStores?.length : report.ratioStores?.length) ?? 0;
}
$('search').addEventListener('input', () => {
  if (searchDebounceTimer) { clearTimeout(searchDebounceTimer); searchDebounceTimer = null; }
  if (currentTabRawCount() < 80) {
    renderList();
  } else {
    searchDebounceTimer = setTimeout(() => { searchDebounceTimer = null; renderList(); }, 120);
  }
});
if ($('only-available')) $('only-available').addEventListener('change', renderList);
if ($('hide-sold-out')) $('hide-sold-out').addEventListener('change', renderList);
if ($('only-no-review')) $('only-no-review').addEventListener('change', renderList);
if ($('only-profit')) $('only-profit').addEventListener('change', renderList);
if ($('only-favorites')) $('only-favorites').addEventListener('change', renderList);
if ($('sort-mode')) $('sort-mode').addEventListener('change', renderList);
document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => { tab = button.dataset.tab; render(); });
setInterval(() => { if (!state) return; renderLocationControls(); if (!state.busy && (state.nextAllowedAt > Date.now() - 1500 || state.waimaiCooldown?.nextAllowedAt > Date.now() - 1500 || state.xiaochanWaf?.cooldownUntil > Date.now() - 1500)) renderQueryControls(); }, 250);
refresh();

function calculatorMarkup(match,index){
 const best=bestCombination(match.full.activities,match.ratio.activities);
 const options=(items,chosen,kind)=>items.map((a,i)=>`<option value="${i}"${i===chosen?' selected':''}>${i+1}. ${sourceName(a)} · ${kind==='ratio'?(a.ratioPercent==null?'比例待填写':money(a.ratioPercent)+'%')+' / 封顶¥'+money(a.maxCashback):(a.rebateType==='fixed'||a.minPay==null?'固定返¥'+money(a.rebate):'满¥'+money(a.minPay)+'返¥'+money(a.rebate))} · ${esc(a.condition??'条件未提供')} · ${inventoryText(a)}</option>`).join('');
 if (globalThis.mobileApp) {
  return `<section class="calculator calculator-compact" id="calc-${index}" aria-label="返后净支出计算器"><div class="calc-summary-row"><output class="net" aria-live="polite"></output></div><details class="calc-drawer"><summary class="calc-toggle">试算 / 改金额</summary><div class="calc-drawer-body"><label>订单实付（元）<input data-field="pay" type="number" min="0" step="0.01" inputmode="decimal" placeholder="请输入实际支付金额"></label><label>一份满返<select data-field="full">${options(match.full.activities,best?.fullIndex,'full')}</select></label><label>一份比例返<select data-field="ratio">${options(match.ratio.activities,best?.ratioIndex,'ratio')}</select></label><div class="manual-fields"><label>返现金额（元，缺失时填写）<input data-field="rebate" type="number" min="0" step="0.01" inputmode="decimal"></label><label>实付门槛（元，未知可留空）<input data-field="threshold" type="number" min="0" step="0.01" inputmode="decimal"></label><label>返现比例（%，缺失时填写）<input data-field="percent" type="number" min="0" step="0.01" inputmode="decimal"></label><label>封顶（元，缺失时填写）<input data-field="cap" type="number" min="0" step="0.01" inputmode="decimal"></label></div><div class="calc-drawer-foot"><button type="button" class="text-button" data-reset>恢复自动最优组合</button><p class="form-help">每次只算一份满返 + 一份比例返；无名额也参与试算，不代表可报名，不判断能否叠加。</p></div></div></details></section>`;
 }
 return `<section class="calculator" id="calc-${index}" aria-label="返后净支出计算器"><div class="calc-bar"><label class="calc-pay-field"><span>订单实付（元）</span><input data-field="pay" type="number" min="0" step="0.01" inputmode="decimal" placeholder="输入实付金额"></label><output class="net" aria-live="polite"></output></div><details><summary>切换活动 / 填写缺失值</summary><label>一份满返<select data-field="full">${options(match.full.activities,best?.fullIndex,'full')}</select></label><label>一份比例返<select data-field="ratio">${options(match.ratio.activities,best?.ratioIndex,'ratio')}</select></label><div class="manual-fields"><label>返现金额（元，缺失时填写）<input data-field="rebate" type="number" min="0" step="0.01" inputmode="decimal"></label><label>实付门槛（元，未知可留空）<input data-field="threshold" type="number" min="0" step="0.01" inputmode="decimal"></label><label>返现比例（%，缺失时填写）<input data-field="percent" type="number" min="0" step="0.01" inputmode="decimal"></label><label>封顶（元，缺失时填写）<input data-field="cap" type="number" min="0" step="0.01" inputmode="decimal"></label></div><button type="button" class="text-button" data-reset>恢复自动最优组合</button></details><p class="form-help">每次只算一份满返 + 一份比例返；无名额也参与金额试算，不代表可报名；不判断能否叠加，不保证到账。跨平台候选未确认是同一门店。</p></section>`;
}
function bindCalculator(match,index){
 const panel=$('calc-'+index),field=k=>panel.querySelector(`[data-field="${k}"]`);
 let automatic=true;const initial=bestCombination(match.full.activities,match.ratio.activities);
 const edits={full:new Map(),ratio:new Map()};
 const keys={full:{rebate:'rebate',threshold:'minPay'},ratio:{percent:'ratioPercent',cap:'maxCashback'}};
 const activity=(kind,i=Number(field(kind).value))=>({...match[kind].activities[i],...edits[kind].get(i)});
 if(initial?.pay!=null)field('pay').value=initial.pay;
 const value=k=>field(k).value.trim()===''?null:Number(field(k).value);
 const refill=(kind)=>{for(const side of kind?[kind]:['full','ratio']){const a=activity(side),raw=match[side].activities[Number(field(side).value)];for(const [k,property] of Object.entries(keys[side])){field(k).value=a[property]??'';field(k).disabled=raw[property]!=null;}}};
 function update(){
  const pay=value('pay');
  if(automatic){const full=match.full.activities.map((_,i)=>activity('full',i)),ratio=match.ratio.activities.map((_,i)=>activity('ratio',i));const best=bestCombination(full,ratio,pay??NaN);if(best){field('full').value=best.fullIndex;field('ratio').value=best.ratioIndex;}refill();}
  const fullAct=activity('full'),ratioAct=activity('ratio');
  const result=calculate(fullAct,ratioAct,pay??NaN);
  const commonTime=typeof overlapTimeRange==='function'?overlapTimeRange(fullAct,ratioAct):null;
  const freeHint=result.status==='ok'&&result.net<=0?(result.net<0?`（0 元免单 · 倒赚 ¥${money(Math.abs(result.net))}）`:'（0 元免单）'):'';
  const timeHint=commonTime?` · 公共时段 ${commonTime}`:'';
  const out=panel.querySelector('output');
  out.className=result.status==='ok'?(result.net<=0?'net is-free':'net'):'net is-pending';
  out.textContent=result.status==='ok'
   ? (globalThis.mobileApp
     ? `预计净支出 ¥${money(result.net)}${freeHint}（实付¥${money(result.pay)} − 满返¥${money(result.fullRebate)} − 比例返¥${money(result.ratioRebate)}）${timeHint}`
     : `返后预计净支出 ¥${money(result.net)}${freeHint} = 实付 ¥${money(result.pay)} − 满返 ¥${money(result.fullRebate)} − 比例返 ¥${money(result.ratioRebate)}${timeHint}`)
   : result.message;
 }
 field('pay').addEventListener('input',update);
 for(const kind of ['full','ratio'])field(kind).addEventListener('change',()=>{automatic=false;refill(kind);update();});
 for(const [kind,properties] of Object.entries(keys))for(const k of Object.keys(properties))field(k).addEventListener('input',()=>{automatic=false;edits[kind].set(Number(field(kind).value),Object.fromEntries(Object.entries(properties).map(([input,property])=>[property,value(input)])));update();});
 panel.querySelector('[data-reset]').onclick=()=>{automatic=true;update();};refill();update();
}

function renderLocationControls() {
 const wait = Math.max(0, Math.ceil((locationReadyAt - Date.now()) / 1000));
 const active = !!locationOperation, locked = !state || !!state.busy || active || wait > 0;
 $('search-address').disabled = locked;
 $('locate-once').disabled = locked;
 $('search-address').textContent = locationOperation === 'search' ? '正在搜索…' : '搜索选点';
 $('locate-once').textContent = locationOperation === 'locate' ? '正在定位…' : '获取当前位置（仅一次）';
 $('location-form').querySelector('button[type=submit]').disabled = !state || !!state.busy || active || (!!globalThis.mobileApp && !locationCandidate);
 $('address-results').children && Array.from($('address-results').children).forEach(button => { button.disabled = !!state?.busy || active; });
 if ($('recent-location-list')?.children) Array.from($('recent-location-list').children).forEach(chip => { if (chip.children) Array.from(chip.children).forEach(button => { button.disabled = !state || !!state.busy || active; }); });
 $('edit-location').disabled = !!state?.busy || active;
 const hint = $('location-operation');
 hint.hidden = !active && !wait;
 hint.textContent = active ? (locationOperation === 'locate' ? '正在获取并保存当前位置，请等待完成后再搜索。' : '正在搜索地址，请等待完成后再定位。') : wait ? wait + ' 秒后可再次搜索或定位；请选择候选地址后保存。' : '';
}
function beginLocationOperation(kind) {
 if (!state || state.busy || locationOperation || Date.now() < locationReadyAt) return false;
 locationOperation = kind; renderLocationControls(); renderQueryControls(); return true;
}
function finishLocationOperation() {
 locationOperation = '';
 if (globalThis.mobileApp) locationReadyAt = Date.now() + 1500;
 renderLocationControls(); renderQueryControls();
}
function previewLocation(location){
 if (locationOperation || state?.busy) return;
 const form=$('location-form');form.hidden=false;
 for(const key of ['label','lat','lng','adcode','city'])form.elements[key].value=location[key]??'';
 locationCandidate = true; renderLocationControls();
 $('location-status').textContent='请核对地址：'+location.label+'。确认后保存，再手动点击查询。';
}
$('search-address').onclick=async()=>{
 if (!beginLocationOperation('search')) return;
 $('location-status').textContent='正在搜索地址…';
 try{const data=await api('/api/location-search',{keyword:$('address-keyword').value});
  $('address-results').replaceChildren(); locationCandidate = false;
  $('location-status').textContent=data.locations.length?'请选择下方候选地址，再点击保存；不会自动查询活动。':'没有找到地址，请补充城市或附近小区、道路后重新搜索。';
  for(const location of data.locations){const b=document.createElement('button');b.type='button';b.className='address-option';b.textContent=location.label+' · '+(location.address??'');b.onclick=()=>previewLocation(location);$('address-results').append(b);}
 }catch(e){$('location-status').textContent=e.message+'；请稍后重新搜索，或选择已有候选地址后保存。';}
 finally{finishLocationOperation();}
};
$('locate-once').onclick=()=>{
 if (!beginLocationOperation('locate')) return;
 const status=$('location-status'),expectedLocationKey=state?.locationKey??null;
 if(!globalThis.mobileApp && !navigator.geolocation){status.textContent='浏览器不支持定位，请搜索地址选点。';finishLocationOperation();return;}
 status.textContent=globalThis.mobileApp?'等待手机定位授权，仅获取一次；不会自动查询活动。':'等待浏览器定位授权，仅获取一次；不会自动查询活动。';
 const getPosition = globalThis.mobileApp
  ? (success, failure) => globalThis.mobileApp.locate().then(coords=>success({coords}),failure)
  : (success, failure, options) => navigator.geolocation.getCurrentPosition(success, failure, options);
 getPosition(async position=>{
  try{
   if(globalThis.mobileApp){
    const coords=position.coords;await api('/api/location-current',{lat:coords.lat,lng:coords.lng,address:coords.address,city:coords.city,expectedLocationKey});
    locationCandidate = false; $('address-results').replaceChildren();
    await refresh();$('location-form').hidden=true;message('已获取并保存当前位置。');
   }else{const result=await api('/api/location-reverse',{lat:position.coords.latitude,lng:position.coords.longitude});locationOperation='';previewLocation(result.location);}
  }catch(e){if(globalThis.mobileApp){const coords=position.coords;$('address-keyword').value=(coords.address||coords.city||'').slice(0,80);status.textContent=e.message+(e.message.includes('原位置未更改')?'':'；可搜索附近小区或道路，原位置未更改。');}else status.textContent=e.message+' 可搜索地址纠正。';}
  finally{finishLocationOperation();}
 },error=>{status.textContent=(globalThis.mobileApp&&error?.message?error.message:'定位失败或未授权，请搜索地址选点。')+' 原位置未更改。';finishLocationOperation();},{enableHighAccuracy:true,timeout:15000,maximumAge:0});
};

$('retry-connect').onclick=()=>refresh();

$('export-diagnostic').addEventListener('click',async event=>{
 event.preventDefault();
 try{const data=await api('/api/diagnostics');if(globalThis.mobileApp){await globalThis.mobileApp.exportDiagnostic(data);message('诊断已保存到选择的位置。');return;}const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='diagnostic.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 catch(error){message(error.message,true);}
});

function renderRecentLocations() {
 const container = $('recent-locations'), list = $('recent-location-list');
 if (!container || !list) return;
 const items = Array.isArray(state?.recentLocations) ? state.recentLocations : [];
 container.hidden = !items.length;
 list.replaceChildren();
 const disabled = !state || !!state.busy || !!locationOperation;
 for (const item of items) {
  const active = item.locationKey != null && item.locationKey === state?.locationKey;
  const chip = document.createElement('span');
  chip.className = active ? 'recent-chip is-active' : 'recent-chip';
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'recent-pick';
  pick.textContent = item.label;
  pick.disabled = disabled;
  pick.setAttribute('aria-pressed', String(active));
  if (item.city) pick.setAttribute('title', item.label + ' · ' + item.city);
  pick.onclick = async () => {
   if (!state || state.busy || locationOperation || item.locationKey === state.locationKey) return;
   const payload = { label: item.label, lat: item.lat, lng: item.lng, adcode: item.adcode, ...(item.city ? { city: item.city } : {}) };
   try {
    state = await api('/api/location', payload);
    $('location-form').hidden = true;
    locationCandidate = false;
    $('address-results').replaceChildren();
    message('已切换到「' + item.label + '」，点击「查询重合商家」获取该位置活动。');
    render();
   } catch (e) { message(e.message, true); }
  };
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'recent-delete';
  del.textContent = '×';
  del.disabled = disabled;
  del.setAttribute('aria-label', '删除最近地址 ' + item.label);
  del.setAttribute('title', '从最近地址中移除');
  del.onclick = async () => {
   if (!state || state.busy || locationOperation) return;
   try {
    state = await api('/api/location-recent-delete', { locationKey: item.locationKey });
    message('已从最近地址中移除「' + item.label + '」。');
    render();
   } catch (e) { message(e.message, true); }
  };
  chip.append(pick, del);
  list.append(chip);
 }
}

let boundScrollRoot = null;
function getScrollContainer() {
 if (boundScrollRoot && typeof boundScrollRoot.scrollTop === 'number') return boundScrollRoot;
 const found = typeof document?.querySelector === 'function' ? document.querySelector('.dw-scroll-root') : null;
 if (found && typeof found.scrollTop === 'number') return found;
 return null;
}
function updateBackToTop() {
 const btn = $('back-to-top');
 if (!btn) return;
 const container = getScrollContainer();
 const top = container ? container.scrollTop : (typeof globalThis.scrollY === 'number' ? globalThis.scrollY : (document.documentElement?.scrollTop ?? 0));
 btn.hidden = top < 360;
}
globalThis.__bindScrollRoot = el => {
 if (!el || el === boundScrollRoot) return;
 boundScrollRoot = el;
 el.addEventListener?.('scroll', updateBackToTop, { passive: true });
 updateBackToTop();
};
if ($('back-to-top')) {
 $('back-to-top').onclick = () => {
  const container = getScrollContainer();
  if (container && typeof container.scrollTo === 'function') container.scrollTo({ top: 0, behavior: 'smooth' });
  else if (container) container.scrollTop = 0;
  else if (typeof globalThis.scrollTo === 'function') globalThis.scrollTo({ top: 0, behavior: 'smooth' });
 };
}
if (typeof globalThis.addEventListener === 'function') {
 globalThis.addEventListener('scroll', updateBackToTop, { passive: true });
 globalThis.addEventListener('dw-scroll-root-ready', () => { const r = getScrollContainer(); if (r) globalThis.__bindScrollRoot(r); });
 const initialRoot = getScrollContainer();
 if (initialRoot) globalThis.__bindScrollRoot(initialRoot);
 else updateBackToTop();
}
if (typeof document?.addEventListener === 'function') {
 document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state && !demo) render();
 });
}

async function copyTextToClipboard(text) {
 if (globalThis.mobileApp?.copyText) { await globalThis.mobileApp.copyText(text); return; }
 if (globalThis.navigator?.clipboard?.writeText) { await globalThis.navigator.clipboard.writeText(text); return; }
 if (typeof document.createElement === 'function' && document.body?.append && typeof document.execCommand === 'function') {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style && (area.style.position = 'fixed', area.style.opacity = '0');
  document.body.append(area);
  area.select?.();
  const ok = document.execCommand('copy');
  area.remove?.();
  if (ok) return;
 }
 throw new Error('当前环境不支持自动复制，请长按店名手动复制');
}

$('result-list')?.addEventListener('click', async event => {
 const target = event?.target;
 const favButton = typeof target?.closest === 'function' ? target.closest('.fav-store') : (target?.dataset?.favKey ? target : null);
 if (favButton?.dataset?.favKey) {
  const added = toggleFavoriteKey(favButton.dataset.favKey);
  const storeName = favButton.dataset.favName || '该门店';
  message(added ? `已收藏「${storeName}」（保存在本机）。` : `已取消收藏「${storeName}」。`);
  renderList();
  return;
 }
 const openButton = typeof target?.closest === 'function' ? target.closest('.open-meituan') : (target?.dataset?.openName ? target : null);
 if (openButton?.dataset?.openName) {
  if (!globalThis.mobileApp?.openMeituan) return;
  try {
   await globalThis.mobileApp.openMeituan({
    name: openButton.dataset.openName,
    meituanPoiId: openButton.dataset.openPoi || '',
   });
  } catch (e) {
   message(e?.message || '未能拉起美团客户端，请手动在美团中搜索店名。', true);
  }
  return;
 }
 const xiaochanButton = typeof target?.closest === 'function' ? target.closest('.open-xiaochan') : (target?.dataset?.openXiaochanName ? target : null);
 if (xiaochanButton?.dataset?.openXiaochanName) {
  if (!globalThis.mobileApp?.openXiaochan) return;
  try {
   await globalThis.mobileApp.openXiaochan({
    name: xiaochanButton.dataset.openXiaochanName,
   });
  } catch (e) {
   message(e?.message || '未能拉起小蚕 App，请手动打开小蚕搜索店名。', true);
  }
  return;
 }
 const wechatButton = typeof target?.closest === 'function' ? target.closest('.open-wechat') : (target?.dataset?.openWechatName ? target : null);
 if (wechatButton?.dataset?.openWechatName) {
  if (!globalThis.mobileApp?.openWechat) return;
  try {
   await globalThis.mobileApp.openWechat({
    name: wechatButton.dataset.openWechatName,
   });
  } catch (e) {
   message(e?.message || '未能拉起微信，请手动打开微信搜索店名。', true);
  }
  return;
 }
 const addrButton = typeof target?.closest === 'function' ? target.closest('.copy-store-address') : (target?.dataset?.copyAddress ? target : null);
 if (addrButton?.dataset?.copyAddress) {
  try {
   await copyTextToClipboard(addrButton.dataset.copyAddress);
   addrButton.textContent = '已复制';
   addrButton.className = 'copy-store-address is-copied';
   if (addrButton._copyTimer) clearTimeout(addrButton._copyTimer);
   addrButton._copyTimer = setTimeout(() => {
    addrButton.textContent = '复制建议地址';
    addrButton.className = 'copy-store-address';
    addrButton._copyTimer = null;
   }, 1800);
  } catch (e) {
   message(e?.message || '复制地址失败，请手动查看地址。', true);
  }
  return;
 }
 const button = typeof target?.closest === 'function' ? target.closest('.copy-store-name') : (target?.dataset?.copyName ? target : null);
 const name = button?.dataset?.copyName;
 if (!name) return;
 try {
  await copyTextToClipboard(name);
  button.textContent = '已复制';
  button.className = 'copy-store-name is-copied';
  if (button._copyTimer) clearTimeout(button._copyTimer);
  button._copyTimer = setTimeout(() => {
   button.textContent = globalThis.mobileApp ? '复制店名' : '复制';
   button.className = 'copy-store-name';
   button._copyTimer = null;
  }, 1800);
 } catch (e) {
  message(e?.message || '复制失败，请手动复制店名。', true);
 }
});
