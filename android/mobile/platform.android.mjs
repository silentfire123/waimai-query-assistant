// Only APK-owned pages can access this bridge. No arbitrary URLs or file paths.
const native=globalThis.AndroidNative;
const pending=new Map();let sequence=0;
const abortError=()=>Object.assign(new Error('请求已取消'),{name:'AbortError'});
globalThis.__nativeResult=(id,result)=>{const item=pending.get(id);if(!item)return;pending.delete(id);clearTimeout(item.timer);item.cleanup?.();result.ok?item.resolve(result.value):item.reject(new Error(result.error||'手机操作失败，请重试'));};
export function nativeCall(operation,value={},{signal}={}) {
 if(signal?.aborted)return Promise.reject(abortError());
 return new Promise((resolve,reject)=>{
  const id=String(++sequence);
  let onAbort=null;
  const cleanup=()=>{if(onAbort&&signal)signal.removeEventListener?.('abort',onAbort);};
  const timer=setTimeout(()=>{pending.delete(id);cleanup();reject(Error('手机操作超时，请重试'));},operation==='export'?180000:60000);
  if(signal){
   onAbort=()=>{if(!pending.has(id))return;pending.delete(id);clearTimeout(timer);cleanup();if(operation==='http'){try{native?.cancelHttp?.(id);}catch{}}reject(abortError());};
   signal.addEventListener?.('abort',onAbort,{once:true});
  }
  pending.set(id,{resolve,reject,timer,cleanup});
  try{native.call(id,operation,JSON.stringify(value));}catch(error){clearTimeout(timer);pending.delete(id);cleanup();reject(error);}
 });
}
const unwrapCrypto=(raw,label)=>{const res=JSON.parse(raw||'{}');if(!res.ok)throw Error(res.error||label+'失败');return res.value;};
export const md5=value=>native.md5(String(value));
export const sha256Hex=value=>native.sha256(String(value));
export const aesCbcDecryptBase64=(cipherBase64,keyUtf8,ivUtf8)=>unwrapCrypto(native.aesCbcDecrypt(String(cipherBase64),String(keyUtf8),String(ivUtf8)),'AES-CBC解密');
export const aesEcbEncryptBase64=(plainUtf8,keyUtf8)=>unwrapCrypto(native.aesEcbEncrypt(String(plainUtf8),String(keyUtf8)),'AES-ECB加密');
export const aesEcbDecryptBase64=(cipherBase64,keyUtf8)=>unwrapCrypto(native.aesEcbDecrypt(String(cipherBase64),String(keyUtf8)),'AES-ECB解密');
export const rsaEncryptBase64=(plainUtf8,publicKeyPem)=>unwrapCrypto(native.rsaEncrypt(String(plainUtf8),String(publicKeyPem)),'RSA加密');
export const rsaDecryptBase64=(cipherBase64,privateKeyPem)=>unwrapCrypto(native.rsaDecrypt(String(cipherBase64),String(privateKeyPem)),'RSA解密');
export const randomUUID=()=>native.uuid();
export const getConfig=key=>JSON.parse(native.config())[key];
export const isVpnActive=()=>{try{return typeof native?.isVpnActive==='function'&&Boolean(native.isVpnActive());}catch{return false;}};
export const storage={read:()=>JSON.parse(native.readState()),write:value=>{const error=native.writeState(JSON.stringify(value));if(error)throw Error(error);}};
export async function readLegacyLocation(){throw Error('手机不读取电脑旧配置，请搜索地址或手动设置位置');}
export async function readResourceJson(name){if(!['cities.json','demo-input.json'].includes(name))throw Error('未知资源');const r=await globalThis.fetch('/'+name);if(!r.ok)throw Error('手机内置资源读取失败');return r.json();}
export async function fetchUpstream(url,options={}) {
 if(options.signal?.aborted)throw abortError();
 const result=await nativeCall('http',{url:String(url),method:options.method||'GET',headers:options.headers||{},body:options.body||''},{signal:options.signal});
 return {ok:result.status>=200&&result.status<300,status:result.status,text:async()=>result.body,json:async()=>JSON.parse(result.body),headers:{get:name=>result.headers?.[name.toLowerCase()]??null}};
}
export const setKeepScreenOn=enabled=>{try{if(typeof native?.setKeepScreenOn==='function')native.setKeepScreenOn(Boolean(enabled));}catch{}};
