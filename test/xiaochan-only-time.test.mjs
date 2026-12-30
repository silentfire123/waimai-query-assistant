import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,buildReport,projectXiaochanReport} from '../core.mjs';
import {collectAll} from '../collector.mjs';
import {createMobileApp} from '../android/mobile/api-engine.mjs';

const full=(time={})=>({meituan_status:1,store:{name:'合成时段店',store_id:'x1',opening_hours:'00:00-23:59'},meituan_poi_id:'mt1',meituan_user_rebate:1000,meituan_order_money:2000,...time});
const ratio=(time={})=>({name:'合成时段店',wm_poi_id:'mt1',plan_activity_info_list:[{ratio:1200,max_commission:800,...time}]});
const location={label:'合成测试点',lat:30,lng:110,adcode:110101};

test('活动时段来自活动字段，规范化时刻并保留跨午夜和24:00',()=>{
  for(const [start,end,overnight] of [['9:00','22:30',false],['22:00','02:00',true],['00:00','24:00',false]]){
    const r=compare([full({start_time_hour:start,end_time_hour:end})],[ratio({start_time_hour:start,end_time_hour:end})]);
    for(const side of ['fullStores','ratioStores'])assert.deepEqual(r[side][0].activities[0].activityTime,{start:start.padStart(5,'0'),end,overnight,timeZone:'Asia/Shanghai'});
  }
});

test('营业时间不冒充活动时间，缺失、非法和歧义时段保持未知',()=>{
  for(const time of [{},{start_time_hour:'10:00'},{start_time_hour:'24:00',end_time_hour:'25:00'},{start_time_hour:'10:60',end_time_hour:'12:00'},{start_time_hour:'00:00',end_time_hour:'00:00'},{start_time_hour:true,end_time_hour:'12:00'},{start_time_hour:'<script>',end_time_hour:'12:00'}]){
    assert.equal(compare([full(time)],[]).fullStores[0].activities[0].activityTime,null);
  }
  assert.equal(compare([], [{...ratio(),start_time_hour:'00:00',end_time_hour:'24:00'}]).ratioStores[0].activities[0].activityTime,null,'比例返不继承门店层时段');
});

test('未配置晓晓/歪麦令牌时采集只请求小蚕，不向晓晓或歪麦发请求',async t=>{
  const seen=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://gw.xiaocantech.com/rpc');seen.push(options.headers.methodname);
    return Response.json(options.headers.methodname==='FusionService.GetFeedPromotions'?{feed_items:[]}:{poi_list:[]});
  });
  const r=await collectAll(10,{location,log:()=>{},pause:async()=>{},hasXiaoxiaoToken:false,hasWaimaiToken:false});
  assert.deepEqual(seen,['FusionService.GetFeedPromotions','SilkwormRcsService.MeituanShangjinGetPoiList']);
  assert.deepEqual(Object.keys(r.pagination),['full','ratio']);
  assert.equal(r.channelStatus.xiaoxiao.stopReason,'token_missing');
  assert.equal(r.channelStatus.waimai.stopReason,'token_missing');
});

function mixedReport(){
  const x={source:'xiaochan',name:'合成同名店',xiaochanStoreId:'x1',rebate:10,minPay:20};
  const w={source:'waimai',name:'合成同名店',meituanPoiId:'mt1',rebate:30,minPay:40};
  return {source:'live',status:'partial',generatedAt:'2026-11-01T00:00:00Z',context:{locationKey:'old'},errors:[{source:'waimai',message:'wm error'}],pagination:{waimai:{stores:4},full:{stores:1}},...compare([],[],{full:[x,w],ratio:[{...w,ratioPercent:20,maxCashback:20}]})};
}

test('projectXiaochanReport 兼容函数仍能只投影小蚕且不改源对象',()=>{
  const old=mixedReport(),copy=structuredClone(old),r=projectXiaochanReport(old);
  assert.deepEqual(old,copy);assert.deepEqual(r.counts,{fullStores:1,ratioStores:0,confirmed:0,candidatePairs:0});
  assert.equal(r.status,'partial');assert.equal(r.generatedAt,old.generatedAt);assert.equal(r.context.locationKey,'old');
  assert.equal(r.fullStores[0].activities[0].rebate,10);assert.equal(r.pagination.waimai,undefined);assert.deepEqual(r.errors,[]);
  assert.equal(r.legacyProjection,true);assert.equal(projectXiaochanReport(r),r);
});

test('手机读取、失败和重启保留多平台缓存不丢失',async()=>{
  let saved={version:1,location,snapshot:{report:mixedReport(),attempt:null}},writes=0;
  const deps={storage:{read:()=>structuredClone(saved),write:v=>{writes++;saved=structuredClone(v);}},uuid:()=> 'test-only',codeVersion:'test',cooldownMs:0,collect:async()=>{throw Error('synthetic failure');}};
  const app=createMobileApp(deps),initial=await app.request('/api/state');assert.equal(writes,0);assert.equal(initial.report.counts.ratioStores,1);
  await app.request('/api/query',{pages:10,locationKey:initial.locationKey});
  for(let i=0;i<30&&(await app.request('/api/state')).busy;i++)await new Promise(r=>setImmediate(r));
  const next=await app.request('/api/state');assert.equal(next.attempt.status,'blocked');assert.deepEqual(next.report,initial.report);
  assert.deepEqual((await createMobileApp(deps).request('/api/state')).report,next.report);
});

test('新报告接纳三平台活动、分页与错误',()=>{
  const r=buildReport({source:'live',full:[full()],ratio:[ratio()],errors:[{source:'waimai',code:'WM_AUTH_EXPIRED',message:'token 失效'}],coverage:['歪麦测试说明'],pagination:{full:{stores:1},waimai:{stores:2}},channelActivities:{full:[{source:'xiaoxiao',name:'晓晓独占店',xiaoxiaoStoreId:'xx1',rebate:8,minPay:20}]}});
  assert.equal(r.channel,'multi');assert.equal(r.status,'partial');assert.equal(r.counts.fullStores,2);assert.equal(r.errors.length,1);assert.equal(r.pagination.waimai.stores,2);
});
