import {createMobileApp} from './api-engine.mjs';
import {storage,randomUUID,nativeCall,isVpnActive,setKeepScreenOn} from './platform.mjs';
import {codeVersion} from './version.mjs';
try {
 globalThis.mobileApp=createMobileApp({storage,uuid:randomUUID,codeVersion,isVpnActive});
 globalThis.mobileApp.isVpnActive=isVpnActive;
 globalThis.mobileApp.locate=()=>nativeCall('locate');
 globalThis.mobileApp.exportDiagnostic=data=>nativeCall('export',{data});
 globalThis.mobileApp.copyText=text=>nativeCall('copy',{text});
 globalThis.mobileApp.openMeituan=({name,meituanPoiId}={})=>nativeCall('openMeituan',{name,meituanPoiId:meituanPoiId??''});
 globalThis.mobileApp.openXiaochan=({name}={})=>nativeCall('openXiaochan',{name:name??''});
 globalThis.mobileApp.openWechat=({name}={})=>nativeCall('openWechat',{name:name??''});
 globalThis.mobileApp.setKeepScreenOn=enabled=>{if(typeof setKeepScreenOn==='function')setKeepScreenOn(Boolean(enabled));};
 const openNativeSettings=async()=>{
  if(globalThis.mobileApp.isBusy()){const m=document.getElementById('message');if(m){m.hidden=false;m.textContent='正在查询，请结束后修改凭证';}return;}
  try{await nativeCall('settings');await globalThis.mobileAppRefresh?.();}
  catch(error){const m=document.getElementById('message');if(m){m.hidden=false;m.textContent=error.message;}}
 };
 globalThis.mobileApp.openSettings=async()=>{if(globalThis.mobileApp.isBusy())throw Error('正在查询，请结束后修改凭证');await nativeCall('settings');};
 document.documentElement?.classList?.add?.('apk-compact');
 const hide=el=>{if(el)el.hidden=true;};
 hide(document.getElementById('import-location'));
 hide(document.getElementById('credentials-form'));
 hide(document.getElementById('edit-credentials'));
 hide(document.getElementById('location-detail'));
 hide(document.querySelector('.intro'));
 hide(document.querySelector('.local'));
 const settings=document.createElement('button');
 settings.className='text-button top-settings';
 settings.textContent='设置';
 settings.type='button';
 settings.setAttribute?.('aria-label','手机设置与渠道令牌');
 settings.onclick=openNativeSettings;
 document.querySelector('.top')?.append?.(settings);
 const channelsBar=document.getElementById('channels-bar');
 if(channelsBar){
  const xcPill=channelsBar.querySelector?.('.channel-pill');
  if(xcPill)xcPill.textContent='小蚕 · 就绪';
  channelsBar.setAttribute?.('role','button');
  channelsBar.setAttribute?.('tabindex','0');
  channelsBar.setAttribute?.('title','点击配置渠道令牌');
  channelsBar.addEventListener?.('click',openNativeSettings);
  channelsBar.addEventListener?.('keydown',e=>{if(e?.key==='Enter'||e?.key===' '){e.preventDefault?.();openNativeSettings();}});
 }
 const queryPanel=document.querySelector('.query-panel');
 const xiaochanFilters=document.querySelector('.xiaochan-filters');
 const pagesControl=document.querySelector('.query-actions .pages');
 const radiusControl=document.querySelector('.query-actions .search-radius');
 const queryActions=document.querySelector('.query-actions');
 if(queryPanel&&queryActions&&typeof queryPanel.insertBefore==='function'&&(xiaochanFilters||pagesControl||radiusControl)){
  const optionsDetails=document.createElement('details');
  optionsDetails.id='mobile-query-options';
  optionsDetails.className='mobile-query-options';
  const summary=document.createElement('summary');
  const titleSpan=document.createElement('span');
  titleSpan.className='mqo-title';
  titleSpan.textContent='查询选项';
  const summaryBadge=document.createElement('span');
  summaryBadge.id='mobile-options-summary';
  summaryBadge.className='filter-badge';
  summaryBadge.textContent='默认全部 · 20页';
  summary.append(titleSpan,summaryBadge);
  const body=document.createElement('div');
  body.className='mobile-options-body';
  if(xiaochanFilters){
   const resetBtn=document.getElementById('reset-xiaochan-filters');
   const controls=xiaochanFilters.querySelector?.('.xiaochan-filters-controls');
   if(resetBtn&&controls)controls.append(resetBtn);
   hide(xiaochanFilters.querySelector?.('.xiaochan-filters-head'));
   hide(xiaochanFilters.querySelector?.('.xiaochan-filters-help'));
   body.append(xiaochanFilters);
  }
  if(pagesControl)body.append(pagesControl);
  if(radiusControl)body.append(radiusControl);
  optionsDetails.append(summary,body);
  queryPanel.insertBefore(optionsDetails,queryActions);
  const limitsWrap=queryActions.querySelector?.('.query-limits');
  hide(limitsWrap);
  const panelHelp=queryPanel.querySelector?.(':scope > p.form-help');
  hide(panelHelp);
 }
 const resultsSection=document.querySelector('.results');
 if(resultsSection&&typeof resultsSection.insertBefore==='function'){
  const moreDetails=document.createElement('details');
  moreDetails.id='mobile-more-tools';
  moreDetails.className='mobile-more-tools';
  const moreSummary=document.createElement('summary');
  moreSummary.textContent='更多工具与说明';
  const moreBody=document.createElement('div');
  moreBody.className='mobile-more-body';
  const actionsRow=document.createElement('div');
  actionsRow.className='mobile-more-actions';
  const demoBtn=document.getElementById('demo');
  const diagLink=document.getElementById('export-diagnostic');
  if(diagLink)diagLink.textContent='导出诊断';
  if(demoBtn)actionsRow.append(demoBtn);
  if(diagLink)actionsRow.append(diagLink);
  moreBody.append(actionsRow);
  const coverage=document.getElementById('coverage');
  const queryId=document.getElementById('query-id');
  if(coverage)moreBody.append(coverage);
  if(queryId)moreBody.append(queryId);
  moreDetails.append(moreSummary,moreBody);
  resultsSection.append(moreDetails);
 }
 document.getElementById('message').textContent='正在读取手机本地数据…';
 const footerP=document.querySelector('footer p');
 if(footerP)footerP.textContent='试算不代表可叠加或必到账，以平台小程序为准 · 数据仅存本机';
 const footerSpan=document.querySelector('footer span');
 if(footerSpan){footerSpan.textContent='位置、令牌与结果仅保存在本机 · 联网查询 · 不自动下单';footerSpan.hidden=true;}
 document.getElementById('location-help').textContent='一键获取成功即保存；也可搜索附近小区或道路，选中后保存。不需要地图 Key 或手填坐标。';
 document.querySelector('#location-form .fields').hidden=true;
 const saveLocation=document.querySelector('#location-form button[type=submit]');saveLocation.textContent='保存所选地址';saveLocation.disabled=true;
 await import('/app.js');
} catch(error) {const message=document.getElementById('message');message.hidden=false;message.textContent='手机初始化失败：'+error.message+'。请重新打开应用；若缓存损坏，可在安卓应用设置中清除数据（会删除位置、名单和凭证）。';}
