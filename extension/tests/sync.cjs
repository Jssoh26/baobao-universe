// Standalone checks for the optional Baobao Universe sync (no server needed):
// opt-in only, popup-only control, one-time choice, offline queue, exactly-once
// acknowledgements, revocation, and nothing but the pet leaving the browser.
// End-to-end tests against the real server live in the website repository.
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict'),path=require('node:path');
class E{constructor(){this.handlers=[]}addListener(f){this.handlers.push(f)}removeListener(){}emit(...x){return Promise.all(this.handlers.map(f=>f(...x)))}}
const src=path.join(__dirname,'..');const ev={installed:new E(),startup:new E(),message:new E(),activated:new E(),updated:new E(),added:new E(),removed:new E(),storage:new E()};
let data={position:{x:.3,y:.6},quiet:true,automaticOrigins:['https://example.com/*'],accessory:'bow'};const clone=x=>x===undefined?x:JSON.parse(JSON.stringify(x));
const local={get:async i=>{if(typeof i==='string')return{[i]:clone(data[i])};if(Array.isArray(i))return Object.fromEntries(i.map(k=>[k,clone(data[k])]));return Object.fromEntries(Object.entries(i||{}).map(([k,v])=>[k,clone(data[k]??v)]))},set:async o=>{for(const[k,v]of Object.entries(o))data[k]=clone(v)},remove:async ks=>{for(const k of[].concat(ks))delete data[k]}};
// Minimal fake of the pet-sync server: applies each action_id once.
const server={online:true,revoked:false,pet:null,applied:new Map(),bodies:[],codes:new Set(['GOODCODE'])};
async function fetch(url,init){const body=JSON.parse(init.body);server.bodies.push({body,headers:init.headers});if(!server.online)throw TypeError('Failed to fetch');
 const reply=(status,obj)=>({ok:status<300,status,json:async()=>obj});
 if(body.op==='pair'){if(!server.codes.delete(body.code))return reply(400,{error:'That code is invalid, used or expired.'});return reply(200,{device_id:'d1',token:'tok',pet:null});}
 if(init.headers['x-device-token']!=='tok'||server.revoked)return reply(401,{error:'This browser is no longer linked.'});
 const out=()=>({pet:{version:server.pet.version,view:{profile:server.pet.life}},life:server.pet.life,accessory:server.pet.accessory});
 if(body.op==='import'){server.pet={version:1,life:body.profile,accessory:body.accessory};return reply(200,out());}
 if(body.op==='state')return reply(200,out());
 if(body.op==='unlink'){server.revoked=true;return reply(200,{unlinked:true});}
 if(body.op==='action'){const results=[];for(const x of body.actions){if(!server.applied.has(x.action_id)){server.applied.set(x.action_id,x.type);if(x.type==='wear')server.pet.accessory=x.accessory;else server.pet.life=ctx.XiaobaobaoLife.transition(server.pet.life,{type:x.type,food:x.food}).state;server.pet.version++;}results.push({action_id:x.action_id,status:'applied'});}return reply(200,{results,...out()});}
 return reply(400,{error:'?'});}
const chrome={runtime:{id:'t',getURL:p=>'chrome-extension://t/'+p,onInstalled:ev.installed,onStartup:ev.startup,onMessage:ev.message},storage:{local,session:{get:async()=>({}),set:async()=>{}},onChanged:ev.storage},permissions:{getAll:async()=>({origins:[]}),contains:async()=>false,onAdded:ev.added,onRemoved:ev.removed},scripting:{getRegisteredContentScripts:async()=>[],unregisterContentScripts:async()=>{},registerContentScripts:async()=>{},executeScript:async()=>{}},tabs:{onActivated:ev.activated,onUpdated:ev.updated,get:async()=>null,query:async()=>[],sendMessage:async()=>{throw Error('x')}}};
const ctx=vm.createContext({chrome,console,URL,Promise,Math,Date,JSON,setTimeout,clearTimeout,fetch,crypto:globalThis.crypto,AbortSignal,Object,Array,Set,Map,Error,TypeError});
ctx.importScripts=(...f)=>{for(const n of f)vm.runInContext(fs.readFileSync(path.join(src,n),'utf8'),ctx,{filename:n})};ctx.importScripts('background.js');
const send=(m,tab,url='https://example.com/page')=>new Promise((res,rej)=>{let ok=false;for(const f of ev.message.handlers)if(f(m,tab?{id:'t',tab:{id:1},url}:{id:'t'},res)===true)ok=true;if(!ok)rej(Error('not accepted'))});
const sync=async(op,x={})=>{const r=await send({type:'xb-sync',op,...x});if(!r.ok)throw Error(r.error);return r.result};
const idle=()=>vm.runInContext('Promise.all([lifeQueue.catch(()=>{}),XiaobaobaoSync.flush().catch(()=>{})])',ctx);
(async()=>{
 await send({type:'xb-life',action:'feed',food:'burger'},true);await idle();a.equal(server.bodies.length,0,'unlinked: no network at all');
 await a.rejects(send({type:'xb-sync',op:'pair',code:'GOODCODE'},true),/not accepted/,'pages/content scripts cannot link');
 const asTab=await send({type:'xb-sync',op:'status'},true,'chrome-extension://t/popup.html');a.equal(asTab.ok,true,'the popup opened in a tab is still an extension page');
 await a.rejects(sync('pair',{code:'BADCODE1'}),/invalid/);
 await sync('pair',{code:'GOODCODE'});a.equal((await sync('status')).importDecided,false);
 await send({type:'xb-life',action:'cuddle'},true);await idle();a.equal((data.cloudQueue||[]).length,0,'nothing syncs before the one-time choice');
 const snacks=data.companionProfile.snacks;await sync('choose',{choice:'imported'});a.equal(server.pet.life.snacks,snacks);a.equal(server.pet.accessory,'bow');
 await a.rejects(sync('choose',{choice:'imported'}),/Already chosen/);
 const sent=JSON.stringify(server.bodies);a(!/automaticOrigins|example\.com|position|quiet/.test(sent),'only the pet leaves the browser');
 await send({type:'xb-life',action:'feed',food:'onigiri'},true);await idle();a.equal(server.pet.life.snacks,snacks+1);a.equal(data.cloudQueue.length,0);
 server.online=false;await send({type:'xb-life',action:'feed',food:'apple'},true);await send({type:'xb-life',action:'play'},true);await idle();
 a.equal(data.cloudQueue.length,2,'offline care is queued');a.equal(data.companionProfile.snacks,snacks+2,'and applied locally at once');
 server.online=true;await ev.startup.emit();await idle();a.equal(data.cloudQueue.length,0);a.equal(server.pet.life.snacks,snacks+2,'sent once after coming back');
 await sync('now');a.equal(server.applied.size,3,'every action id applied exactly once');
 await send({type:'xb-life',action:'wear',accessory:'scarf'});await idle();a.equal(server.pet.accessory,'scarf');a.equal(data.accessory,'scarf');
 const imp=await send({type:'xb-profile-import',profile:data.companionProfile});a.equal(imp.ok,false,'no local backup restore while linked');
 server.revoked=true;await send({type:'xb-life',action:'feed',food:'bun'},true);await idle();
 a.equal((await sync('status')).linked,false,'revoked link is forgotten');a.equal(data.companionProfile.snacks,snacks+3,'pet keeps working locally');
 a.equal(data.position.x,.3);a.equal(data.quiet,true);
 console.log('PASS: opt-in sync — no traffic until linked, popup-only control, one-time import, pet-only payload, offline queue sent once, wardrobe sync, restore blocked while linked, revocation falls back to local.');
})().catch(e=>{console.error(e);process.exitCode=1});
