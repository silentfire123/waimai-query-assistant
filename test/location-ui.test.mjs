import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createMobileApp} from '../android/mobile/api-engine.mjs';
import {calculate,bestCombination} from '../web/calculator.mjs';

function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
const candidate={label:'合成测试点',lat:39.9103,lng:116.4038,adcode:110101,city:'北京市'};
const gps={lat:39.908823,lng:116.39747,address:'合成测试路',city:'北京市'};
async function page({locate=async()=>gps,search=async()=>[candidate],stored={},write=()=>{},collect=async()=>{throw Error('Unexpected query');},desktop=false,initialStateDelay=Promise.resolve(),isVpnActive=()=>false}={}){
 let now=10000,saved=structuredClone(stored),searches=0,queries=0;const timers=[];
 const elements=new Map();
 class Element {
  constructor(id=''){this.id=id;this.hidden=false;this.disabled=false;this.value='';this.textContent='';this.innerHTML='';this.className='';this.children=[];this.events={};this.attributes={};this.dataset={};this.firstChild={textContent:''};this.open=false;}
  addEventListener(type,fn){(this.events[type]??=[]).push(fn);}
  setAttribute(key,value){this.attributes[key]=value;}
  querySelector(selector){return element(this.id+':'+selector);}
  replaceChildren(...values){this.children=values;}
  append(...values){this.children.push(...values);}
  focus(){}
  closest(selector){return selector==='button'&&this.type==='button'?this:null;}
  async fire(type,event={}){for(const fn of this.events[type]??[])await fn({target:this,currentTarget:this,preventDefault(){},...event});if(this['on'+type])await this['on'+type]({target:this,currentTarget:this,preventDefault(){},...event});}
  async click(){if(this.disabled)return;await this.fire('click');if(this.parent)await this.parent.fire('click',{target:this});}
 }
 function element(id){if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id);}
 element('pages').value='10';
 const form=element('location-form');form.hidden=true;form.elements=Object.fromEntries(['label','lat','lng','adcode','city','coordinateSystem'].map(k=>[k,new Element(k)]));form.elements.coordinateSystem.value='GCJ-02';
 const save=form.querySelector('button[type=submit]');
 const selectors={'.top':element('top'),'.local':element('local'),'footer span':element('footer-span'),'#location-form .fields':element('fields'),'#location-form button[type=submit]':save};
 const document={getElementById:element,querySelector:s=>selectors[s]??element(s),querySelectorAll:()=>[],createElement:()=>new Element()};
 const append=element('address-results').append.bind(element('address-results'));element('address-results').append=(...children)=>{for(const child of children)child.parent=element('address-results');append(...children);};
 const storage={read:()=>structuredClone(saved),write:v=>{write(v);saved=structuredClone(v);}};
 const engine=options=>createMobileApp({...options,clock:()=>now,search:async keyword=>{searches++;return search(keyword);},collect:async()=>{queries++;return collect();}});
 class FakeDate extends Date {static now(){return now;}}
 const context=vm.createContext({document,createMobileApp:engine,storage,randomUUID:()=> 'synthetic-id',codeVersion:'test',getConfig:()=>false,isVpnActive,nativeCall:operation=>operation==='locate'?locate():Promise.reject(Error('Unexpected native operation')),calculate,bestCombination,Date:FakeDate,structuredClone,setInterval:fn=>{timers.push(fn);},setTimeout,clearTimeout,FormData:class {constructor(value){this.value=value;}[Symbol.iterator](){return Object.entries(this.value.elements).map(([k,v])=>[k,v.value])[Symbol.iterator]();}}});
 const source=await fs.readFile(new URL('../web/app.js',import.meta.url),'utf8');
 context.loadPage=()=>vm.runInContext(source.split(String.fromCharCode(10)).filter(line=>!line.startsWith('import ')).join(String.fromCharCode(10)),context);
 const entry=await fs.readFile(new URL('../android/mobile/mobile-entry.mjs',import.meta.url),'utf8');
 let app;
 if(desktop){
  app=engine({storage,uuid:()=> 'synthetic-id',codeVersion:'test'});let first=true;
  context.fetch=async(route,options)=>{if(first&&route==='/api/state'){first=false;await initialStateDelay;}try{return {ok:true,json:async()=>app.request(route,options?.body?JSON.parse(options.body):undefined)};}catch(error){return {ok:false,json:async()=>({error:error.message})};}};
  context.loadPage();
 }else await vm.runInContext('(async()=>{'+entry.split(String.fromCharCode(10)).filter(line=>!line.startsWith('import ')).join(String.fromCharCode(10)).replace("await import('/app.js')",'await loadPage()')+'})()',context);
 app??=context.mobileApp;
 const flush=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};await flush();
 return {element,save,flush,advance:async ms=>{now+=ms;for(const tick of timers)tick();await flush();},state:()=>app.request('/api/state'),counts:()=>({searches,queries}),submit:()=>form.fire('submit'),snapshot:()=>structuredClone(saved),refresh:async()=>{await element('retry-connect').click();await flush();}};
}

test('手机界面：原生定位等待时禁止搜索，定位成功自动保存且不查询',async()=>{
 const position=deferred();const p=await page({locate:()=>position.promise});
 await p.element('edit-location').click();await p.element('locate-once').click();
 assert.equal(p.element('search-address').disabled,true,'定位等待时搜索必须不可点击');
 await p.element('search-address').click();assert.equal(p.counts().searches,0);
 position.resolve(gps);await p.flush();for(let i=0;i<50&&p.element('locate-once').disabled;i++)await new Promise(resolve=>setTimeout(resolve,2));
 assert.match((await p.state()).location.label,/当前位置/);assert.equal(p.counts().queries,0);
 await p.advance(1600);assert.equal(p.element('search-address').disabled,false);
});

test('手机界面：搜索成功可立即选点并保存，冷却只限制再次搜索或定位',async()=>{
 const p=await page();await p.element('edit-location').click();p.element('address-keyword').value='合成测试点';
 await p.element('search-address').click();
 const option=p.element('address-results').children[0];assert.ok(option);
 assert.equal(option.disabled,false,'选择候选地址不应被接口冷却阻塞');
 await option.click();assert.equal(p.save.disabled,false);
 await p.submit();assert.equal((await p.state()).location.label,candidate.label);assert.equal(p.counts().queries,0);
});

function partialSnapshot(id='synthetic-query'){
 const context={queryId:id,locationLabel:'合成位置',pages:10};
 const attempt={status:'partial',generatedAt:'2026-11-07T00:00:00.000Z',context,errors:[{source:'ratio',message:'合成渠道鉴权失败',upstreamCode:4000010}]};
 const report={source:'live',status:'partial',generatedAt:attempt.generatedAt,context,notes:[],matches:[],candidates:[],fullStores:[],ratioStores:[],counts:{confirmed:0,candidatePairs:0,fullStores:0,ratioStores:0}};
 return {version:1,snapshot:{report,attempt}};
}
test('结果提示：黄色提醒与绿色范围默认收起，摘要保留不完整和历史位置风险',async()=>{
 const p=await page({stored:partialSnapshot()});
 assert.match(p.element('attempt-summary').textContent,/部分.*不完整/);
 assert.equal(p.element('attempt-details').open,false);
 assert.equal(p.element('attempt-details').hidden,false);
 assert.equal(p.element('scope-note').open,false);
 assert.match(p.element('scope-summary').textContent,/历史结果/);
 assert.match(p.element('attempt-detail').textContent,/4000010/);
 assert.match(p.element('scope-detail').textContent,/部分名单/);
});


test('结果提示：新查询完全失败保留旧名单时，绿色范围也重新收起',async()=>{
 const stored=partialSnapshot();stored.location=candidate;
 const p=await page({stored});
 p.element('scope-note').open=true;p.element('attempt-details').open=true;
 await p.element('query').click();await p.flush();await p.refresh();
 assert.equal((await p.state()).attempt.status,'blocked');
 assert.equal(p.element('scope-note').open,false,'每次新查询都应重置范围折叠状态，即使没有新名单');
 assert.equal(p.element('attempt-details').hidden,true);
 assert.equal(p.element('attempt-critical').hidden,false);
 assert.match(p.element('attempt-critical').textContent,/查询失败/);
});


test('手机界面：搜索等待时禁止定位和查询，失败后保留已选地址仍可保存',async()=>{
 let requests=0;const response=deferred();const p=await page({search:()=>++requests===1?[candidate]:response.promise});
 await p.element('edit-location').click();p.element('address-keyword').value='合成地址';
 await p.element('search-address').click();await p.element('address-results').children[0].click();await p.advance(1600);
 const pending=p.element('search-address').click();
 assert.equal(p.element('locate-once').disabled,true);assert.equal(p.element('query').disabled,true);assert.equal(p.save.disabled,true);
 response.reject(Error('合成网络失败'));await pending;
 assert.equal(p.save.disabled,false);assert.match(p.element('location-status').textContent,/重新搜索/);
 await p.submit();assert.equal((await p.state()).location.label,candidate.label);
 const restored=await page({stored:p.snapshot()});assert.equal((await restored.state()).location.label,candidate.label);
});

test('手机界面：定位未授权保留旧位置，等待后搜索选点可恢复保存',async()=>{
 const old={...candidate,label:'合成原有地址'};const p=await page({stored:{version:1,location:old},locate:async()=>{throw Error('合成定位未授权');}});
 await p.element('edit-location').click();await p.element('locate-once').click();await p.flush();
 assert.equal((await p.state()).location.label,old.label);assert.match(p.element('location-status').textContent,/未授权/);
 await p.advance(1600);p.element('address-keyword').value='合成附近小区';await p.element('search-address').click();
 await p.element('address-results').children[0].click();await p.submit();assert.equal((await p.state()).location.label,candidate.label);
});

test('手机界面：空搜索或零结果不允许保存，重试成功可立即选点保存',async()=>{
 let results=[];const p=await page({search:async()=>results});await p.element('edit-location').click();
 await p.element('search-address').click();assert.equal(p.save.disabled,true);await p.submit();assert.equal((await p.state()).location,null);
 await p.advance(1600);p.element('address-keyword').value='合成不存在地址';await p.element('search-address').click();
 assert.equal(p.save.disabled,true);assert.match(p.element('location-status').textContent,/没有找到/);
 await p.advance(1600);results=[candidate];await p.element('search-address').click();await p.element('address-results').children[0].click();
 await p.submit();assert.equal((await p.state()).location.label,candidate.label);
});

test('手机界面：保存失败直接显示错误，保留旧位置且可以再次保存',async()=>{
 let fail=true;const old={...candidate,label:'合成原有位置'};const p=await page({stored:{version:1,location:old},write:()=>{if(fail)throw Error('合成磁盘已满');}});
 await p.element('edit-location').click();p.element('address-keyword').value='合成地址';await p.element('search-address').click();
 await p.element('address-results').children[0].click();await p.submit();assert.equal((await p.state()).location.label,old.label);
 assert.match(p.element('message').textContent,/磁盘已满/);assert.equal(p.element('message').hidden,false);assert.equal(p.save.disabled,false);
 fail=false;await p.submit();assert.equal((await p.state()).location.label,candidate.label);
});

test('结果提示：同次查询刷新保留黄色和绿色展开状态',async()=>{
 const p=await page({stored:partialSnapshot()});p.element('attempt-details').open=true;p.element('scope-note').open=true;
 await p.refresh();assert.equal(p.element('attempt-details').open,true);assert.equal(p.element('scope-note').open,true);
});


test('手机界面：操作进度不能替换搜索和自动保存的使用说明',async()=>{
 const p=await page();await p.element('edit-location').click();
 assert.match(p.element('location-help').textContent,/一键获取成功即保存/);
 assert.equal(p.element('location-operation').hidden,true);
});


test('电脑版界面：首次状态读取前不能启动位置操作，连接成功后可搜索',async()=>{
 const gate=deferred();const p=await page({desktop:true,initialStateDelay:gate.promise});
 await p.element('edit-location').click();p.element('address-keyword').value='合成地址';
 await p.element('search-address').click();assert.equal(p.counts().searches,0);
 gate.resolve();await p.flush();await p.element('search-address').click();assert.equal(p.counts().searches,1);
 assert.equal(p.element('locate-once').disabled,false);assert.equal(p.element('edit-location').disabled,false);
});

test('结果提示：新查询进行中展开绿色提示，完成后同次查询继续保持展开',async()=>{
 const stored=partialSnapshot();stored.location=candidate;const collected=deferred();const p=await page({stored,collect:()=>collected.promise});
 p.element('scope-note').open=true;await p.element('query').click();assert.equal(p.element('scope-note').open,false);
 p.element('scope-note').open=true;collected.resolve({source:'live',full:[],ratio:[],coverage:[],errors:[{source:'ratio',message:'合成网络错误'}],channelActivities:{full:[{name:'合成饭店',meituanPoiId:'synthetic-1',source:'xiaochan',rebate:5,minPay:20}],ratio:[]}});
 await p.flush();await p.refresh();assert.equal((await p.state()).attempt.status,'partial');
 assert.equal(p.element('scope-note').open,true,'同次查询完成不能再次重置用户已展开的提示');
});

test('完全失败的本次统计默认折叠在详情区且不混为旧结果统计，保留历史位置提示',async()=>{
 const stored=partialSnapshot();stored.snapshot.attempt.status='blocked';stored.snapshot.attempt.generatedAt='2026-11-07T00:01:00.000Z';stored.snapshot.attempt.pagination={full:{plannedPages:20,requests:1,stores:0,partial:true,stopReason:'auth_required'},ratio:{plannedPages:20,requests:0,stores:0,partial:true,stopReason:'auth_required'}};
 const p=await page({stored});assert.equal(p.element('attempt-critical').hidden,false);const headline=p.element('attempt-critical').textContent;assert.ok(!headline.includes('计划最多 20 页'));assert.match(headline,/鉴权失败/);assert.match(headline,/历史名单/);assert.equal(p.element('attempt-details').hidden,false);assert.equal(p.element('attempt-details').open,false);assert.match(p.element('attempt-summary').textContent,/错误详情与请求统计/);const detail=p.element('attempt-detail').textContent;assert.match(detail,/计划最多 20 页 \/ 实际请求 0 次/);assert.ok(!detail.includes('歪麦'));assert.match(detail,/要求登录/);assert.match(detail,/历史名单/);assert.match(p.element('scope-summary').textContent,/历史结果/);
});

test('WAF 403 提示：检测到当前开启 VPN 时给出明确关闭/直连引导，冗长统计默认收起',async()=>{
 const stored=partialSnapshot();
 stored.snapshot.attempt={status:'blocked',generatedAt:'2026-12-21T02:59:00.000Z',context:{queryId:'waf-1',locationLabel:'合成位置',pages:20},vpnActive:true,errors:[{source:'full',code:'UPSTREAM_WAF',httpStatus:403,message:'HTTP 403：被上游 WAF 拦截；未获取到活动数据，已停止本轮网关请求'},{source:'ratio',code:'SKIPPED_UPSTREAM_WAF',message:'未请求：共享网关已拦截或要求身份校验，本轮停止，不代表比例返名单为空'}],pagination:{full:{plannedPages:20,requests:1,stores:0,partial:true,stopReason:'waf'},ratio:{plannedPages:20,requests:0,stores:0,partial:true,stopReason:'waf'}}};
 const p=await page({stored,isVpnActive:()=>true});
 const headline=p.element('attempt-critical').textContent;
 assert.equal(p.element('attempt-critical').hidden,false);
 assert.match(headline,/检测到当前已开启 VPN/);
 assert.match(headline,/gw\.xiaocantech\.com/);
 assert.match(headline,/历史名单/);
 assert.ok(!headline.includes('计划最多 20 页'));
 assert.equal(p.element('attempt-details').hidden,false);
 assert.equal(p.element('attempt-details').open,false);
 assert.match(p.element('attempt-summary').textContent,/错误详情与请求统计/);
 assert.match(p.element('attempt-detail').textContent,/计划最多 20 页 \/ 实际请求 1 次/);
 assert.match(p.element('attempt-detail').textContent,/比例返/);
});

test('WAF 403 提示：查询时开着 VPN 但目前已关闭、以及桌面端无 VPN 均给出对应提醒',async()=>{
 const base=partialSnapshot();
 base.snapshot.attempt={status:'blocked',generatedAt:'2026-12-21T02:59:00.000Z',context:{queryId:'waf-2',locationLabel:'合成位置',pages:20},vpnActive:true,errors:[{source:'full',code:'UPSTREAM_WAF',httpStatus:403,message:'HTTP 403：被上游 WAF 拦截'}],pagination:{full:{plannedPages:20,requests:1,stores:0,partial:true,stopReason:'waf'}}};
 const turnedOff=await page({stored:base,isVpnActive:()=>false});
 assert.match(turnedOff.element('attempt-critical').textContent,/检测到本次查询时已开启 VPN/);
 assert.equal(turnedOff.element('attempt-details').open,false);

 const noVpn=structuredClone(base);delete noVpn.snapshot.attempt.vpnActive;
 const desktopPage=await page({stored:noVpn,desktop:true});
 assert.match(desktopPage.element('attempt-critical').textContent,/如开启了 VPN 或代理/);
 assert.equal(desktopPage.element('attempt-details').hidden,false);
 assert.equal(desktopPage.element('attempt-details').open,false);
});

test('查询前 VPN 防呆弹窗：开启 VPN 时拦截确认，取消不发请求，勾选本次打开不再提醒后同会话放行',async()=>{
 const okData={source:'live',full:[],ratio:[],coverage:[],errors:[],channelActivities:{full:[{name:'合成饭店',meituanPoiId:'vpn-ok-1',source:'xiaochan',rebate:5,minPay:20}],ratio:[]}};
 let vpnOn=true;
 const p=await page({stored:{version:1,location:candidate},isVpnActive:()=>vpnOn,collect:async()=>okData});
 assert.equal(p.element('vpn-confirm-modal').hidden,true,'初始弹窗应隐藏');

 // 1. 开启 VPN 点击查询 -> 弹出确认框，尚未发请求
 const firstClick=p.element('query').click();
 assert.equal(p.element('vpn-confirm-modal').hidden,false,'开启 VPN 点查询应弹出确认框');
 assert.equal(p.counts().queries,0,'确认前不得请求上游');
 // 即使勾选了不再提醒但点取消，也不应吞掉下次提醒
 p.element('vpn-confirm-skip').checked=true;
 await p.element('vpn-confirm-cancel').click();
 await firstClick;
 assert.equal(p.element('vpn-confirm-modal').hidden,true);
 assert.equal(p.counts().queries,0,'点取消后不得发请求');

 // 2. 再次点击查询 -> 弹窗重新出现且复选框重置为未勾选；点继续查询（不勾选）放行本次
 const secondClick=p.element('query').click();
 assert.equal(p.element('vpn-confirm-modal').hidden,false,'取消后再次查询仍应弹出提醒');
 assert.equal(p.element('vpn-confirm-skip').checked,false,'每次打开弹窗应重置不再提醒勾选');
 await p.element('vpn-confirm-proceed').click();
 await secondClick;
 await p.flush();
 await p.refresh();
 assert.equal(p.counts().queries,1,'确认继续后应正常执行查询');

 // 3. 冷却过后再次查询 -> 因未勾选不再提醒，仍应弹窗；此次勾选「本次打开不再提醒」并继续
 await p.advance(10500);
 const thirdClick=p.element('query').click();
 assert.equal(p.element('vpn-confirm-modal').hidden,false);
 p.element('vpn-confirm-skip').checked=true;
 await p.element('vpn-confirm-proceed').click();
 await thirdClick;
 await p.flush();
 await p.refresh();
 assert.equal(p.counts().queries,2);

 // 4. 同会话再查一次 -> 已记住本次打开不再提醒，直接查询不弹窗
 await p.advance(10500);
 await p.element('query').click();
 assert.equal(p.element('vpn-confirm-modal').hidden,true,'勾选本次打开不再提醒后同会话不再弹窗');
 await p.flush();
 await p.refresh();
 assert.equal(p.counts().queries,3);

 // 5. 关闭 VPN 时直接查询不弹窗
 const pOff=await page({stored:{version:1,location:candidate},isVpnActive:()=>false,collect:async()=>okData});
 await pOff.element('query').click();
 assert.equal(pOff.element('vpn-confirm-modal').hidden,true);
 await pOff.flush();
 assert.equal(pOff.counts().queries,1);

 // 6. HTML 静态锚点确认
 const html=await fs.readFile(new URL('../web/index.html',import.meta.url),'utf8');
 assert.match(html,/id="vpn-confirm-modal"/);
 assert.match(html,/id="vpn-confirm-skip"/);
 assert.match(html,/本次打开不再提醒/);
 assert.match(html,/id="vpn-confirm-cancel"/);
 assert.match(html,/id="vpn-confirm-proceed"/);
});
