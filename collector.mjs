import {queryLive} from './core.mjs';
export async function collectAll(pages=20,options={}) {
  const started=Date.now();
  let xc;
  try {xc=await queryLive(pages,options);}catch(error){
    const isTimeout=error?.name==='TimeoutError'||error?.name==='AbortError';
    const isConfigInvalid=error?.code==='XIAOCHAN_CONFIG_INVALID';
    const code=isTimeout?'XIAOCHAN_TIMEOUT':isConfigInvalid?'XIAOCHAN_CONFIG_INVALID':'XIAOCHAN_UNAVAILABLE';
    const message=isTimeout?'小蚕请求超时，请稍后重试':isConfigInvalid&&typeof error?.message==='string'&&error.message?error.message:'小蚕配置或请求失败，请检查位置及本人身份配置';
    const errorName=!isTimeout&&!isConfigInvalid&&typeof error?.name==='string'&&/^[A-Za-z0-9_]{1,40}$/.test(error.name)?error.name:undefined;
    xc={source:'live',full:[],ratio:[],errors:['full','ratio'].map(source=>({source,code,message,...(errorName?{errorName}:{})})),coverage:[],pagination:Object.fromEntries(['full','ratio'].map(k=>[k,{plannedPages:pages,requests:0,stores:0,uniquePages:0,duplicatePages:0,pages:[],stopReason:'error',partial:true}]))};
  }
  const elapsed=Date.now()-started;
  return {...xc,timings:{xiaochanMs:elapsed,totalMs:elapsed}};
}
