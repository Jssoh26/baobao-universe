const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');const ctx={};vm.createContext(ctx);for(const f of ['life.js','motion.js','behavior.js'])vm.runInContext(fs.readFileSync(__dirname+'/../'+f,'utf8'),ctx);
const L=ctx.XiaobaobaoLife,M=ctx.XiaobaobaoMotion,B=ctx.XiaobaobaoBehavior,now=1000000000,MIN=60000;
let s=L.normalize(null,now,()=>.5);a.equal(s.energy,82);a.equal(s.nextMealAt,now+60*MIN);
let r=L.transition(s,{type:'feed',food:'burger'},now);a.equal(r.event,'favorite');a.equal(r.state.friendship,15);a.equal(r.state.nextMealAt,now+60*MIN);let again=L.transition(r.state,{type:'cuddle'},now+100);a.equal(again.state.friendship,15);
let food=L.transition(s,{type:'feed',food:'apple'},now);a.equal(food.state.friendship,13);a(r.state.happiness>food.state.happiness);
let away=L.transition(r.state,{type:'get'},now+1000*MIN);a.equal(away.state.friendship,r.state.friendship);a.equal(away.state.energy,r.state.energy);
for(const energy of [0,28,50,82,100]){let nap=L.transition({...s,energy},{type:'nap'},now,()=>.5);let duration=nap.state.napUntil-now;a(duration>=5*MIN&&duration<=15*MIN);a.equal(nap.profile.mood,'sleeping');let end=L.transition(nap.state,{type:'get'},nap.state.napUntil,()=>.5);a.equal(end.event,'stretch');a.equal(end.profile.asleep,false);a(end.state.energy>=90);let wake=L.transition(nap.state,{type:'wake'},now+MIN);a.equal(wake.event,'wake');a.equal(wake.profile.asleep,false);a.equal(wake.state.friendship,s.friendship);}
r=L.transition({...s,nextMealAt:now-1},{type:'tick',elapsedMs:60000,autonomy:true,busy:false},now);a.equal(r.event,'eat');let noRepeat=L.transition(r.state,{type:'tick',elapsedMs:60000,autonomy:true,busy:false},now+1);a.notEqual(noRepeat.event,'eat');a.equal(noRepeat.state.snacks,1);
a.equal(L.transition({...s,nextMealAt:now-1},{type:'tick',elapsedMs:60000,autonomy:false,busy:false},now).event,null);
a.equal(L.transition({...s,nextMealAt:now-1},{type:'tick',elapsedMs:60000,autonomy:true,busy:true},now).event,null);
r=L.transition({...s,lastTickAt:now},{type:'tick',elapsedMs:60000},now+10);a.equal(r.state.totalActiveMs,10);
r=L.transition({...s,awakeMs:40*MIN,napAfterMs:35*MIN},{type:'tick',elapsedMs:1000,autonomy:true,busy:false},now);a.equal(r.event,'sleep');
a.equal(M.chaseRange(0,1000),140);a.equal(M.chaseRange(60000,1000),185);a.equal(M.chaseRange(120000,1000),230);a.equal(M.chaseRange(100000000,1000),850);
const ball={x:990,y:700,vx:200,vy:100};M.ballStep(ball,.05,1000,700);a(ball.x<=972&&ball.y<=672);a(ball.vx<0);a(ball.vy<=0);
const point=M.project({x:2,y:-1},1000,700,96,104);a.equal(point.x,904);a.equal(point.y,0);
let b=new B(0,()=>.5);b.hover(0,true);a.equal(b.step(649,0),null);a.equal(b.step(650,0),'wave');a.equal(b.click(1000,true,40000),null);a.equal(b.click(41000,true,40000),'poke');b=new B(0,()=>0);a.equal(b.step(40000,0,{mood:'sleepy'}),'sit');
b=new B(0);b.focus();b.step(1000,1000,{quiet:true});a.equal(b.focusRemaining,1499000);b.focus();b.step(2000,1000);a.equal(b.focusRemaining,1499000);
console.log('PASS: favourite-food bond/care cooldown, no absence penalty, all 5–15 minute naps/wakes, hourly meals and suppression, cross-window tick clamp, range growth/cap, bounce/position, moods, hover cooldown, focus pause.');
