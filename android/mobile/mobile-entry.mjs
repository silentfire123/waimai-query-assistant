import {createMobileApp} from './api-engine.mjs';
import {storage,randomUUID,nativeCall,isVpnActive} from './platform.mjs';
import {codeVersion} from './version.mjs';
try {
 globalThis.mobileApp=createMobileApp({storage,uuid:randomUUID,codeVersion,isVpnActive});
 globalThis.mobileApp.isVpnActive=isVpnActive;
 globalThis.mobileApp.locate=()=>nativeCall('locate');
 globalThis.mobileApp.exportDiagnostic=data=>nativeCall('export',{data});
 globalThis.mobileApp.copyText=text=>nativeCall('copy',{text});
 globalThis.mobileApp.openSettings=async()=>{if(globalThis.mobileApp.isBusy())throw Error('正在查询，请结束后修改凭证');await nativeCall('settings');};
 document.getElementById('import-location').hidden=true;
 const credForm=document.getElementById('credentials-form');if(credForm)credForm.hidden=true;
 const settings=document.createElement('button');settings.className='text-button';settings.textContent='手机设置';settings.type='button';settings.onclick=async()=>{if(globalThis.mobileApp.isBusy()){document.getElementById('message').hidden=false;document.getElementById('message').textContent='正在查询，请结束后修改凭证';return;}try{await nativeCall('settings');await globalThis.mobileAppRefresh?.();}catch(error){document.getElementById('message').hidden=false;document.getElementById('message').textContent=error.message;}};document.querySelector('.top').append(settings);
 document.querySelector('.local').textContent='手机独立版';
 document.getElementById('message').textContent='正在读取手机本地数据…';
 document.querySelector('footer span').textContent='位置、令牌与结果仅保存在本机 · 联网查询 · 不自动下单';
 document.getElementById('location-help').textContent='一键获取成功即保存；也可搜索附近小区或道路，选中后保存。不需要地图 Key 或手填坐标。';
 document.querySelector('#location-form .fields').hidden=true;
 const saveLocation=document.querySelector('#location-form button[type=submit]');saveLocation.textContent='保存所选地址';saveLocation.disabled=true;
 await import('/app.js');
} catch(error) {const message=document.getElementById('message');message.hidden=false;message.textContent='手机初始化失败：'+error.message+'。请重新打开应用；若缓存损坏，可在安卓应用设置中清除数据（会删除位置、名单和凭证）。';}
