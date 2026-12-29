import { queryLive } from './core.mjs';
import { queryXiaoxiao } from './xiaoxiao.mjs';
import { queryWaimai, WAIMAI_COOLDOWN_MS } from './waimai.mjs';
import { getConfig } from './platform.mjs';

function resolveBool(explicit, tokenValue, envKey) {
  if (typeof explicit === 'boolean') return explicit;
  if (typeof tokenValue === 'string' && tokenValue.trim()) return true;
  const cfg = getConfig(envKey);
  return cfg === true || cfg === 'true' || cfg === '1' || (typeof cfg === 'string' && cfg.trim().length > 0 && envKey.endsWith('_TOKEN'));
}

export async function collectAll(pages = 20, options = {}) {
  const clock = options.clock ?? Date.now;
  const started = clock();
  const log = options.log ?? (() => {});

  const activeLogs = new Map();
  const emitProgress = () => {
    const parts = ['xiaochan', 'xiaoxiao', 'waimai'].map(k => activeLogs.get(k)).filter(Boolean);
    if (parts.length) log(parts.join(' | '));
  };
  const channelLog = key => message => {
    if (message) {
      activeLogs.set(key, message);
      emitProgress();
    }
  };

  const xxToken = typeof options.tokens?.xiaoxiao === 'string' ? options.tokens.xiaoxiao : (typeof getConfig('XX_TOKEN') === 'string' ? getConfig('XX_TOKEN') : '');
  const hasXiaoxiaoToken = resolveBool(options.hasXiaoxiaoToken, xxToken, 'HAS_XX_TOKEN');
  const wmToken = typeof options.tokens?.waimai === 'string' ? options.tokens.waimai : (typeof getConfig('WM_TOKEN') === 'string' ? getConfig('WM_TOKEN') : '');
  const hasWaimaiToken = resolveBool(options.hasWaimaiToken, wmToken, 'HAS_WM_TOKEN');

  // 三渠道分属不同域名，并发执行；单渠道内部仍保持顺序分页与停顿
  const [xcRun, xxRun, wmRun] = await Promise.all([
    (async () => {
      const xcStarted = clock();
      let xc;
      try {
        xc = await queryLive(pages, { ...options, log: channelLog('xiaochan') });
      } catch (error) {
        const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        const isConfigInvalid = error?.code === 'XIAOCHAN_CONFIG_INVALID';
        const code = isTimeout ? 'XIAOCHAN_TIMEOUT' : isConfigInvalid ? 'XIAOCHAN_CONFIG_INVALID' : 'XIAOCHAN_UNAVAILABLE';
        const message = isTimeout ? '小蚕请求超时，请稍后重试' : isConfigInvalid && typeof error?.message === 'string' && error.message ? error.message : '小蚕配置或请求失败，请检查位置及本人身份配置';
        const errorName = !isTimeout && !isConfigInvalid && typeof error?.name === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.name) ? error.name : undefined;
        xc = {
          source: 'live', full: [], ratio: [],
          errors: ['full', 'ratio'].map(source => ({ source, code, message, ...(errorName ? { errorName } : {}) })),
          coverage: [],
          pagination: Object.fromEntries(['full', 'ratio'].map(k => [k, { plannedPages: pages, requests: 0, stores: 0, uniquePages: 0, duplicatePages: 0, pages: [], stopReason: 'error', partial: true }])),
          wafBlocked: false,
          xiaochanRequests: 0,
        };
      } finally {
        activeLogs.delete('xiaochan');
      }
      return { xc, ms: clock() - xcStarted };
    })(),
    (async () => {
      const xxStarted = clock();
      let xx;
      try {
        xx = options.signal?.aborted
          ? { full: [], ratio: [], errors: [], coverage: ['晓晓优选：用户已停止查询，未再发起请求'], pagination: { plannedPages: 0, requests: 0, stores: 0, fullStores: 0, ratioStores: 0, stopReason: 'user_stopped', partial: true, pages: [] } }
          : await queryXiaoxiao({
            location: options.location,
            token: xxToken,
            hasToken: hasXiaoxiaoToken,
            maxPages: Math.min(10, pages),
            log: channelLog('xiaoxiao'),
            pause: options.pause,
            fetchFn: options.fetchFn,
            decrypt: options.decryptXiaoxiao,
            signal: options.signal,
          });
      } finally {
        activeLogs.delete('xiaoxiao');
      }
      return { xx, ms: clock() - xxStarted };
    })(),
    (async () => {
      const wmStarted = clock();
      let wm;
      try {
        wm = options.signal?.aborted
          ? { full: [], ratio: [], errors: [], coverage: ['歪麦霸王餐：用户已停止查询，未再发起请求'], pagination: { plannedPages: 0, requests: 0, stores: 0, fullStores: 0, ratioStores: 0, stopReason: 'user_stopped', partial: true, pages: [] }, nextCache: options.waimaiCache ?? null, cooldownInfo: null }
          : await queryWaimai({
            location: options.location,
            locationKey: options.locationKey ?? null,
            token: wmToken,
            hasToken: hasWaimaiToken,
            tokenFingerprint: options.waimaiTokenFingerprint ?? (typeof getConfig('WM_TOKEN_FP') === 'string' ? getConfig('WM_TOKEN_FP') : ''),
            cache: options.waimaiCache ?? null,
            cooldownMs: options.waimaiCooldownMs ?? WAIMAI_COOLDOWN_MS,
            maxPages: 3,
            clock,
            log: channelLog('waimai'),
            pause: options.pause,
            fetchFn: options.fetchFn,
            cryptoOps: options.waimaiCryptoOps,
            signal: options.signal,
          });
      } finally {
        activeLogs.delete('waimai');
      }
      return { wm, ms: clock() - wmStarted };
    })(),
  ]);

  const { xc, ms: xiaochanMs } = xcRun;
  const { xx, ms: xiaoxiaoMs } = xxRun;
  const { wm, ms: waimaiMs } = wmRun;

  const totalMs = clock() - started;
  const extraFull = [...xx.full, ...wm.full];
  const extraRatio = [...xx.ratio, ...wm.ratio];
  const pagination = {
    ...(xc.pagination ?? {}),
    ...(hasXiaoxiaoToken || xx.pagination.requests > 0 ? { xiaoxiao: xx.pagination } : {}),
    ...(hasWaimaiToken || wm.pagination.requests > 0 || wm.cooldownInfo?.status?.startsWith('cooldown_') ? { waimai: wm.pagination } : {}),
  };

  return {
    ...xc,
    location: options.location,
    userStopped: Boolean(xc.userStopped || options.signal?.aborted),
    wafBlocked: Boolean(xc.wafBlocked),
    xiaochanRequests: xc.xiaochanRequests ?? 0,
    ...(extraFull.length || extraRatio.length ? { channelActivities: { full: extraFull, ratio: extraRatio } } : {}),
    errors: [...(xc.errors ?? []), ...xx.errors, ...wm.errors],
    coverage: [...(xc.coverage ?? []), ...xx.coverage, ...wm.coverage],
    pagination,
    waimaiCache: wm.nextCache,
    channelStatus: {
      xiaochan: { enabled: true },
      xiaoxiao: { configured: hasXiaoxiaoToken, stopReason: xx.pagination.stopReason, fullStores: xx.pagination.fullStores, ratioStores: xx.pagination.ratioStores },
      waimai: { configured: hasWaimaiToken, stopReason: wm.pagination.stopReason, fullStores: wm.pagination.fullStores, ratioStores: wm.pagination.ratioStores, ...(wm.cooldownInfo ?? {}) },
    },
    timings: {
      xiaochanMs,
      ...(hasXiaoxiaoToken ? { xiaoxiaoMs } : {}),
      ...(hasWaimaiToken ? { waimaiMs } : {}),
      totalMs,
    },
  };
}
