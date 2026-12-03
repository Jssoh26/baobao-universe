importScripts('settings.js','life.js','ai.js','sync.js');
'use strict';
const FILES=XiaobaobaoConfig.files;
let registrationQueue=Promise.resolve(), lifeQueue=Promise.resolve(), bulkQueue=Promise.resolve();
let injectionCount=0;const injectionQueue=[],tabJobs=new Map();
function bounded(fn){return new Promise((resolve,reject)=>{injectionQueue.push({fn,resolve,reject});drain();});}
function drain(){while(injectionCount<4&&injectionQueue.length){const job=injectionQueue.shift();injectionCount++;Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{injectionCount--;drain();});}}
const safe = promise => promise.catch(()=>{});
function isWeb(url){try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)&&u.hostname!=='chromewebstore.google.com'&&!(u.hostname==='chrome.google.com'&&u.pathname.startsWith('/webstore'));}catch{return false;}}
function matchesOrigin(pattern,url){
 try{const u=new URL(url),m=pattern.match(/^(https?):\/\/(\*|\*\.[^/]+|[^/]+)\/\*$/);if(!m||u.protocol!==m[1]+':')return false;
 const h=m[2];return h==='*'||(h.startsWith('*.')?(u.hostname===h.slice(2)||u.hostname.endsWith('.'+h.slice(2))):u.hostname===h);
 }catch{return false;}
}
async function selectedOrigins(){
 const [stored,registered]=await Promise.all([chrome.storage.local.get('automaticOrigins'),chrome.scripting.getRegisteredContentScripts()]);
 let requested=stored.automaticOrigins;
 if(!Array.isArray(requested)){
  // Migrate prior automatic selection; pairing localhost alone is not auto-visit consent.
  requested=registered.find(s=>s.id==='xiaobaobao-approved')?.matches||[];
  requested=requested.filter(s=>/^https?:\/\//.test(s)&&!s.includes('127.0.0.1')&&!s.includes('localhost'));
  await chrome.storage.local.set({automaticOrigins:requested});
 }
 const approved=[];
 for(const p of requested.slice(0,100))if(typeof p==='string'&&/^https?:\/\//.test(p)&&await chrome.permissions.contains({origins:[p]}))approved.push(p);
 return approved;
}
function reconcile(){
 registrationQueue=registrationQueue.catch(()=>{}).then(async()=>{
  const matches=await selectedOrigins();const old=await chrome.scripting.getRegisteredContentScripts();
  const expected={id:'xiaobaobao-approved',matches,js:FILES,runAt:'document_idle',allFrames:false,persistAcrossSessions:true};
  if(old.length===1&&JSON.stringify(old[0].matches)===JSON.stringify(matches)&&JSON.stringify(old[0].js)===JSON.stringify(FILES))return matches;
  if(old.length)await chrome.scripting.unregisterContentScripts({ids:old.map(s=>s.id)});
  if(matches.length)await chrome.scripting.registerContentScripts([expected]);return matches;
 });return registrationQueue;
}
async function bringToTab(tab,origins){
 if(!tab||!Number.isInteger(tab.id)||tab.discarded||!isWeb(tab.url)||!origins.some(p=>matchesOrigin(p,tab.url)))return false;
 if(tabJobs.has(tab.id))return tabJobs.get(tab.id);
 const task=bounded(async()=>{try{await chrome.tabs.sendMessage(tab.id,{type:'xb',action:'restore'});return true;}catch{}try{await chrome.scripting.executeScript({target:{tabId:tab.id},files:FILES});return true;}catch{return false;}}).finally(()=>tabJobs.delete(tab.id));tabJobs.set(tab.id,task);return task;
}
function visitOpenTabs(){bulkQueue=bulkQueue.catch(()=>{}).then(visitOpenTabsImpl);return bulkQueue;}
async function visitOpenTabsImpl(){
 const settings=await chrome.storage.local.get({enabled:true});const origins=await selectedOrigins();
 if(!settings.enabled||!origins.length)return {shown:0,skipped:0};
 const tabs=await chrome.tabs.query({url:origins});let cursor=0,shown=0;
 // Bound simultaneous script injection rather than bursting into every open tab at once.
 await Promise.all(Array.from({length:Math.min(4,tabs.length)},async()=>{while(cursor<tabs.length){const tab=tabs[cursor++];if(await bringToTab(tab,origins))shown++;}}));
 return {shown,skipped:tabs.length-shown};
}
async function autoVisit(id){
 const {enabled=true}=await chrome.storage.local.get('enabled');if(!enabled)return;
 const origins=await selectedOrigins();if(!origins.length)return;
 try{const tab=await chrome.tabs.get(id);await bringToTab(tab,origins);}catch{}
}
async function initialize(){await reconcile();await visitOpenTabs();}
chrome.runtime.onInstalled.addListener(()=>safe(initialize()));
chrome.runtime.onStartup.addListener(()=>safe(initialize()));
// Optional cloud sync: retry anything queued while offline when Chrome starts.
chrome.runtime.onStartup.addListener(()=>safe(XiaobaobaoSync.flush()));
chrome.tabs.onActivated.addListener(info=>safe(autoVisit(info.tabId)));
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status==='complete')safe(autoVisit(id));});
chrome.permissions.onAdded.addListener(()=>safe(reconcile()));
chrome.permissions.onRemoved.addListener(()=>safe((async()=>{
 await reconcile();const origins=await selectedOrigins();const tabs=await chrome.tabs.query({});
 for(const tab of tabs)if(tab.id&&!origins.some(p=>matchesOrigin(p,tab.url)))safe(chrome.tabs.sendMessage(tab.id,{type:'xb',action:'hide'}));
})()));
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.enabled?.newValue===true)safe(visitOpenTabs());});
function lifeAction(action){
 lifeQueue=lifeQueue.catch(()=>{}).then(async()=>{
  const [stored,cfg]=await Promise.all([chrome.storage.local.get(['companionProfile','nextSnackAt']),chrome.storage.local.get(XiaobaobaoConfig.defaults)]);
  const raw=stored.companionProfile||{nextMealAt:stored.nextSnackAt||undefined};
  const act={...action};
  if(act.type==='tick')act.autonomy=!!(act.autonomy&&cfg.enabled&&cfg.naturalRoutine&&cfg.reactions&&!cfg.quiet);
  if(act.type==='wear'){
   await chrome.storage.local.set({accessory:act.accessory});
   await XiaobaobaoSync.enqueue({type:'wear',accessory:act.accessory});
   const keys=Object.keys(XiaobaobaoLife.foods);return {ok:true,state:XiaobaobaoLife.normalize(raw),profile:XiaobaobaoLife.summary(XiaobaobaoLife.normalize(raw)),event:'wear',food:keys[0]};
  }
  const result=XiaobaobaoLife.transition(raw,act);
  await chrome.storage.local.set({companionProfile:result.state});
  // When linked, care is also queued for the cloud (applied there exactly once).
  if(['feed','cuddle','play','nap','wake'].includes(act.type))await XiaobaobaoSync.enqueue({type:act.type,food:act.food});
  if(act.type==='tick')XiaobaobaoSync.tick(act).catch(()=>{});
  const keys=Object.keys(XiaobaobaoLife.foods);return {ok:true,...result,food:keys[Math.floor(Math.random()*keys.length)]};
 });return lifeQueue;
}
XiaobaobaoSync.useLifeRunner(fn=>{lifeQueue=lifeQueue.catch(()=>{}).then(fn);return lifeQueue;});
// Extension pages (the popup, even when opened in a tab) — never content scripts on websites.
function fromExtensionPage(s){if(!s.tab)return true;try{return typeof s.url==='string'&&s.url.startsWith(chrome.runtime.getURL(''));}catch{return false;}}
async function withTimeout(promise,ms){let timer;try{return await Promise.race([promise,new Promise(r=>{timer=setTimeout(r,ms);})]);}finally{clearTimeout(timer);}}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id)return;
 if(m?.type==='xb-register'){
  (async()=>{if(!s.tab&&Array.isArray(m.origins)){const prior=(await chrome.storage.local.get('automaticOrigins')).automaticOrigins||[];const next=[...new Set([...prior,...m.origins])].filter(p=>typeof p==='string'&&/^https?:\/\//.test(p)).slice(0,100);for(const p of next)if(!await chrome.permissions.contains({origins:[p]}))throw Error('A website permission was not granted.');await chrome.storage.local.set({automaticOrigins:next});}
   await reconcile();return {ok:true,...(m.visitOpenTabs?await visitOpenTabs():{})};})().then(reply,e=>reply({ok:false,error:e.message}));return true;
 }
 if(m?.type==='xb-life'){
  const allowed=['get','tick','feed','cuddle','nap','wake','play','wear'];if(!allowed.includes(m.action))return;
  if(m.action==='tick'&&!s.tab)return;
  const accessories=['none','crown','bow','star','halo','headphones','scarf'];
  if(m.action==='wear'&&!accessories.includes(m.accessory))return;
  // A linked browser refreshes from the cloud first (popup: always; tabs: when stale), never waiting more than 4 s.
  const before=m.action==='get'?withTimeout(XiaobaobaoSync.refresh(fromExtensionPage(s)).catch(()=>{}),4000):Promise.resolve();
  before.then(()=>lifeAction({type:m.action,elapsedMs:m.elapsedMs,autonomy:m.autonomy,busy:m.busy,accessory:m.accessory,food:Object.hasOwn(XiaobaobaoLife.foods,m.food)?m.food:'onigiri'})).then(reply,e=>reply({ok:false,error:e.message}));return true;
 }
 if(m?.type==='xb-profile-import'&&!s.tab){
  (async()=>{if(await XiaobaobaoSync.isLinked())throw Error('This browser is linked to Baobao Universe. Unlink it before restoring a backup.');if(!m.profile||m.profile.schema!==1||typeof m.profile.energy!=='number'||JSON.stringify(m.profile).length>12000)throw Error('This is not a valid Xiaobaobao profile.');const state=XiaobaobaoLife.normalize(m.profile);await chrome.storage.local.set({companionProfile:state});return {ok:true,profile:XiaobaobaoLife.summary(state)};})().then(reply,e=>reply({ok:false,error:e.message}));return true;
 }
 if(m?.type==='xb-sync'&&fromExtensionPage(s)){
  // Only the trusted popup can link, choose or unlink; pages and content scripts cannot.
  const ops={
   pair:()=>XiaobaobaoSync.pair(m.code,m.deviceName),
   choose:()=>{if(!['imported','start_fresh','keep_cloud','use_extension'].includes(m.choice))throw Error('Choose an option.');return XiaobaobaoSync.choose(m.choice);},
   unlink:()=>XiaobaobaoSync.unlink(),
   status:()=>XiaobaobaoSync.status(),
   now:async()=>{await XiaobaobaoSync.flush();await XiaobaobaoSync.refresh(true);return XiaobaobaoSync.status();}
  };
  if(!ops[m.op])return;
  Promise.resolve().then(ops[m.op]).then(result=>reply({ok:true,result}),e=>reply({ok:false,error:e.message}));return true;
 }
});
