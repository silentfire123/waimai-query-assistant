const pickNumbers=(obj,keys)=>Object.fromEntries(keys.filter(k=>Number.isFinite(obj?.[k])).map(k=>[k,obj[k]]));
const statsKeys=['plannedPages','plannedPoints','completedPoints','requests','retries','uniquePages','duplicatePages','rawItems','classifiedItems','eligibleActivities','filteredActivities','schemaRejectedItems','excludedProductItems','excludedOtherPlatform','excludedSoldOut','excludedUnknownType','retainedSoldOut','retainedUnknownInventory','fullStores','ratioStores','stores'];
const pageKeys=['request','rawItems','classifiedItems','eligibleActivities','filteredActivities','schemaRejectedItems','excludedProductItems','excludedOtherPlatform','excludedSoldOut','excludedUnknownType','retainedSoldOut','retainedUnknownInventory','newStores','newActivities','totalStores','durationMs','retries'];
const knownSources=new Set(['full','ratio','xiaoxiao','waimai','query']);
const stops=new Set(['upstream_end','page_limit','empty_page','short_page','missing_cursor','no_progress','distance_limit','cooldown_cached','cooldown_skipped','token_missing','waf','error','auth_required','not_requested','user_stopped']);
const knownCodes=new Set(['UPSTREAM_HTTP','UPSTREAM_BUSINESS','UPSTREAM_AUTH','SKIPPED_UPSTREAM_AUTH','UPSTREAM_WAF','SKIPPED_UPSTREAM_WAF','INVALID_FEED_ITEMS','XIAOCHAN_UNAVAILABLE','XIAOCHAN_TIMEOUT','XIAOCHAN_CONFIG_INVALID','XX_AUTH_EXPIRED','XX_UNAVAILABLE','XX_DECRYPT_ERROR','WM_AUTH_EXPIRED','WM_UNAVAILABLE','WM_DECRYPT_ERROR']);
const knownSubCategories=new Set([4,10,3]);
const knownRadius=new Set([0,3000,5000,10000]);
const pickXiaochanFilters=f=>f&&typeof f==='object'&&!Array.isArray(f)?{onlyGrabbableNow:f.onlyGrabbableNow===true,subCategories:Array.isArray(f.subCategories)?[...new Set(f.subCategories.filter(n=>Number.isInteger(n)&&knownSubCategories.has(n)))]:[]}:undefined;
export function diagnosticSummary(input) {
 const xiaochanFilters=pickXiaochanFilters(input.xiaochanFilters);
 const searchRadiusMeters=Number.isInteger(input.searchRadiusMeters)&&knownRadius.has(input.searchRadiusMeters)?input.searchRadiusMeters:undefined;
 return {queryId:input.queryId,codeVersion:input.codeVersion,pages:input.pages,durationMs:input.durationMs,...(searchRadiusMeters!=null?{searchRadiusMeters}:{}),...(xiaochanFilters?{xiaochanFilters}:{}),config:Object.fromEntries(['hasAmapKey','publicMode','hasXiaoxiaoToken','hasWaimaiToken'].filter(k=>typeof input.config?.[k]==='boolean').map(k=>[k,input.config[k]])),
  timings:pickNumbers(input.timings,['xiaochanMs','xiaoxiaoMs','waimaiMs','totalMs']),status:input.status,
  pagination:Object.fromEntries(Object.entries(input.pagination??{}).filter(([k])=>knownSources.has(k)).map(([k,s])=>[k,{...pickNumbers(s,statsKeys),...(typeof s.partial==='boolean'?{partial:s.partial}:{}),stopReason:stops.has(s.stopReason)?s.stopReason:'unknown',pages:(Array.isArray(s.pages)?s.pages:[]).slice(0,20).map(p=>pickNumbers(p,pageKeys))}])),
  errors:(input.errors??[]).slice(0,30).map(e=>({source:knownSources.has(e.source)?e.source:'query',...pickNumbers(e,['upstreamCode']),code:knownCodes.has(e.code)?e.code:'QUERY_ERROR'}))};
}
