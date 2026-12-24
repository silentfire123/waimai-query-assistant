// 跨平台门店完整同名匹配与闪购过滤核心（纯 JS，Node 与 Android 共用）。
// 仅保留「规范化后完整店名完全一致」的待核对候选判断与闪购过滤，不做相似度模糊猜测。

const FLASH_KEYWORDS = ['闪购', '淘宝闪购', '美团闪购', '即时零售', '淘鲜达'];

export function canonicalName(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s·・•、，,。._/\\|—-]+/g, '');
}

export function isFlashPurchase(info) {
  if (!info || typeof info !== 'object') return false;
  const fields = [info.name, info.platformName, info.storeCategory, info.condition, info.platformAbbr];
  return fields.some(f => typeof f === 'string' && FLASH_KEYWORDS.some(k => f.includes(k)));
}

/**
 * 严格按规范化后的完整店名判断是否作为待核对候选。
 * 返回 { matched, exactName, basis? }。
 */
export function matchCrossPlatformCandidate(name1, name2) {
  if (!name1 || !name2) return { matched: false, exactName: false };
  const c1 = canonicalName(name1), c2 = canonicalName(name2);
  if (!c1 || !c2 || c1 !== c2) return { matched: false, exactName: false };
  return {
    matched: true,
    exactName: true,
    basis: '完整店名相同，待核对门店',
  };
}
