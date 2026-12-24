const valid = v => typeof v === 'number' && Number.isFinite(v) && Number.isSafeInteger(Math.round(v*100)) && v >= 0;
const cents = v => Math.round(v * 100);
export function calculate(full, ratio, pay) {
  pay ??= full.minPay;
  if (![pay,full.rebate,ratio.ratioPercent,ratio.maxCashback].every(valid)) return {status:'needs_input',message:'请填写订单实付、返现金额、比例及封顶；未知值不按零计算'};
  if (valid(full.minPay) && cents(pay) < cents(full.minPay)) return {status:'below_threshold',message:'订单实付未达到所选满返门槛'};
  const fullRebate = full.rebate;
  const ratioRebate = Math.min(cents(pay * ratio.ratioPercent / 100), cents(ratio.maxCashback));
  return {status:'ok',pay,fullRebate,ratioRebate:ratioRebate / 100,net:(cents(pay)-cents(fullRebate)-ratioRebate)/100};
}
export function bestCombination(full, ratio, pay) {
  const options = full.flatMap((f, fullIndex) => ratio.map((r, ratioIndex) => ({...calculate(f,r,pay),fullIndex,ratioIndex})));
  return options.filter(o=>o.status==='ok').sort((a,b)=>a.net-b.net)[0] ?? options[0] ?? null;
}
function toMinutes(clock) {
  if (typeof clock !== 'string') return null;
  if (clock === '24:00') return 1440;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function fromMinutes(total) {
  if (total === 1440) return '24:00';
  const h = Math.floor(total / 60), m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export function overlapTimeRange(fullAct, ratioAct) {
  const a = fullAct?.activityTime, b = ratioAct?.activityTime;
  if (!a || !b || a.overnight || b.overnight) return null;
  const s1 = toMinutes(a.start), e1 = toMinutes(a.end), s2 = toMinutes(b.start), e2 = toMinutes(b.end);
  if ([s1, e1, s2, e2].some(v => v == null) || e1 <= s1 || e2 <= s2) return null;
  const start = Math.max(s1, s2), end = Math.min(e1, e2);
  return start < end ? `${fromMinutes(start)}–${fromMinutes(end)}` : '时段无重叠';
}
