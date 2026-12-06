(() => {
  'use strict';
  const CONFIG=XiaobaobaoConfig, VERSION=CONFIG.version;
  let viewW=document.documentElement.clientWidth||window.innerWidth,viewH=document.documentElement.clientHeight||window.innerHeight;
  const measureViewport=()=>{viewW=document.documentElement.clientWidth||window.innerWidth;viewH=document.documentElement.clientHeight||window.innerHeight;};
  if(window.__xiaobaobaoCompanion?.version===VERSION){window.__xiaobaobaoCompanion.restore();return;}
  window.__xiaobaobaoCompanion?.dispose?.();
  document.getElementById('xiaobaobao-companion')?.remove();
  const abort=new AbortController(), listen=(target,type,fn,opts={})=>target.addEventListener(type,fn,{...opts,signal:abort.signal});
  const clamp=XiaobaobaoMotion.clamp, foods=XiaobaobaoLife.foods, foodKeys=Object.keys(foods);
  const random=Math.random, instance=Math.random().toString(36).slice(2), behavior=new XiaobaobaoBehavior(performance.now());
  const media=matchMedia('(prefers-reduced-motion: reduce)');let reduce=media.matches;
  let cfg={...CONFIG.defaults}, profile=XiaobaobaoLife.summary(XiaobaobaoLife.normalize(null));
  let host,root,shell,bear,spriteArt,bubble,menu,menuStats,ball,accessory,wearable,seasonMark,foodArt,snore,badge,smallStats;
  let ready,disposed=false,hiddenByUser=false,paused=false,loopTimer=0,raf=0,last=0,frame=0,frameAt=0;
  let x=Math.max(8,viewW-140),y=Math.max(8,viewH-120),vy=0,target=null,anchor=false,platform=null;
  let mode='idle',until=0,drag=null,moved=false,wasAsleep=false,ballState=null,lastHit=-Infinity,foodKind='onigiri';
  let speechUntil=0,bubbleMeasure=true,bubbleHeight=0,bubbleStyle='',textTimer=0,activeElapsed=0,nextLife=0,lifePending=false;
  let nextTheme=0,theme='',wear='',lastPointer=0,lookIndex=0,layoutDirty=true,lastUiSecond=-1,restoring=false;
  let observer,lastRepair=0,repairs=0;
  const MAIN=chrome.runtime.getURL('assets/xiaobaobao-main.webp');
  const size=()=>({w:96*cfg.size,h:104*cfg.size}), floor=()=>Math.max(0,viewH-8), gap=()=>Math.max(20,Number(cfg.reactionGap)||40)*1000;
  const visible=()=>!disposed&&cfg.enabled&&!hiddenByUser&&!document.hidden;
  const editing=()=>!!document.activeElement?.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
  const busy=()=>!!drag||!menu?.hidden||editing()||behavior.focusRunning||performance.now()<until;
  const isSleeping=()=>profile.asleep&&profile.napUntil>Date.now();
  const css=`
    :host{color-scheme:dark}*{box-sizing:border-box}button{font:12px/1.3 system-ui;cursor:pointer}button:focus-visible{outline:3px solid #ffd5a4;outline-offset:2px}[hidden]{display:none!important}
    #bear{position:absolute;left:0;top:0;width:96px;height:104px;transform-origin:0 0;border:0;padding:0;background-color:transparent;image-rendering:pixelated;pointer-events:auto;touch-action:none;filter:drop-shadow(0 5px 4px #0003)}
    #sprite{position:absolute;inset:0;width:96px;height:104px;background-repeat:no-repeat;transform-origin:48px 64px;pointer-events:none;image-rendering:pixelated}#accessory{position:absolute;width:96px;height:104px;transform-origin:0 0;pointer-events:none}#wear{position:absolute;left:34px;top:5px;font:25px/1 system-ui;color:#f2cf7b;filter:drop-shadow(0 1px 1px #60471e)}#season{position:absolute;right:0;top:17px;font:16px/1 system-ui}#food{position:absolute;left:32px;top:63px;font:25px/1 system-ui;animation:nibble .9s ease-in-out infinite;filter:drop-shadow(0 1px 2px #0002)}
    #snore{position:absolute;left:67px;top:44px;font:12px/1.1 system-ui;color:#9b87c8;text-shadow:0 1px 2px #fff;letter-spacing:2px;pointer-events:none;white-space:nowrap;animation:drift 3.6s ease-in-out infinite}
    #bubble{position:absolute;background:#fff7ef;color:#433849;border:1px solid #e3d3df;box-shadow:0 4px 18px #0002;font-family:system-ui;line-height:1.5;opacity:1;pointer-events:none;white-space:pre-wrap;overflow-wrap:anywhere}#bubble.enter{animation:hello .18s ease-out}
    #menu{position:absolute;width:236px;max-height:calc(100vh - 16px);overflow:auto;padding:12px;border:1px solid #886f99;border-radius:17px;background:#231b30;color:#f9eefc;box-shadow:0 7px 26px #0003;pointer-events:auto;font:12px/1.5 system-ui}#menu strong{display:block;font-size:13px;margin:2px 3px 8px}#menuStats{font-size:11px;color:#cfc0dd;margin:0 3px 10px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}.grid button{padding:8px 3px;background:#382a47;color:#f5e6fa;border:1px solid #665173;border-radius:9px}.grid button:hover{background:#564065}.foods{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:9px}.foods button{font-size:19px;background:#30243e;border:1px solid #594461;border-radius:8px;padding:6px 0}
    #ball{position:absolute;left:0;top:0;width:28px;height:28px;border:2px solid #ffe7ef;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff0e7,#e995cf 55%,#a16fce);box-shadow:0 3px 7px #0002;pointer-events:auto;touch-action:none;cursor:grab}
    #badge,#smallStats{position:absolute;border:1px solid #89729b;border-radius:9px;background:#2e243c;color:#f2deed;padding:3px 8px;pointer-events:none;font:11px/1.2 system-ui;white-space:nowrap}#smallStats{padding:4px 7px;font-size:10px}
    #shell.frozen *{animation-play-state:paused!important}@keyframes hello{from{translate:0 3px}to{translate:0 0}}@keyframes nibble{0%,100%{translate:0 0;rotate:-4deg}50%{translate:0 -3px;rotate:4deg}}@keyframes drift{0%,100%{translate:0 0;opacity:.6}50%{translate:3px -4px;opacity:1}}
    @media(prefers-reduced-motion:reduce){#shell *{animation:none!important}}
  `;
  function choose(kind,ms=0){mode=kind;until=performance.now()+ms;frame=0;frameAt=0;target=null;layoutDirty=true;}
  function say(text){
    if(!bubble||!visible())return;
    const msg=String(text||'').trim();if(!msg)return;
    bubble.textContent=msg;bubble.hidden=false;bubbleMeasure=true;speechUntil=performance.now()+Math.min(14000,Math.max(4200,msg.length*42));
    clearTimeout(textTimer);textTimer=setTimeout(()=>{if(bubble){bubble.hidden=true;layoutDirty=true;}},Math.min(14000,Math.max(4200,msg.length*42)));
    bubble.classList.remove('enter');if(cfg.talkAnimation&&!reduce)requestAnimationFrame(()=>{if(bubble&&!bubble.hidden)bubble.classList.add('enter');});
    layoutDirty=true;render();start();
  }
  async function life(action='get',extra={}){
    try{
      const r=await chrome.runtime.sendMessage({type:'xb-life',action,...extra});
      if(r?.ok&&r.profile){applyProfile(r.profile);return r;}
    }catch{}
    return {ok:false,profile};
  }
  function applyProfile(next){
    const slept=mode==='sleep'||profile.asleep;profile=next;
    if(isSleeping()&&!drag){choose('sleep');}
    else if(slept&&mode==='sleep')choose('stretch',2000);
    updateStats();layoutDirty=true;start();
  }
  function updateStats(){
    if(menuStats)menuStats.textContent=`${profile.mood} · Happiness ${Math.round(profile.happiness)}% · Energy ${Math.round(profile.energy)}% · Friendship ${Math.round(profile.friendship)}%`;
    if(smallStats)smallStats.textContent=`♡ ${Math.round(profile.happiness)}  ·  ⚡ ${Math.round(profile.energy)}`;
  }
  function rememberPosition(){
    if(!host||hiddenByUser)return;const s=size();
    chrome.storage.local.set({position:{source:instance,x:x/Math.max(1,viewW-s.w),y:y/Math.max(1,floor()-s.h)}}).catch(()=>{});
  }
  function restorePosition(p){
    if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))return;
    const s=size(),point=XiaobaobaoMotion.project(p,viewW,floor(),s.w,s.h);x=point.x;y=point.y;vy=0;target=null;platform=null;anchor=y+s.h<floor()-2;
    behavior.nextMoment=performance.now()+12000;layoutDirty=true;render();
  }
  function build(){
    if(host?.isConnected)return;
    host=document.createElement('div');host.id='xiaobaobao-companion';host.dataset.version=VERSION;
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
    root=host.attachShadow({mode:'closed'});const style=document.createElement('style');style.textContent=css;
    shell=document.createElement('div');shell.id='shell';root.append(style,shell);
    const el=(tag,id)=>{const e=document.createElement(tag);if(id)e.id=id;shell.append(e);return e;};
    bear=el('button','bear');bear.type='button';bear.setAttribute('aria-label','Xiaobaobao: click for his menu, drag to carry');spriteArt=document.createElement('span');spriteArt.id='sprite';spriteArt.setAttribute('aria-hidden','true');spriteArt.style.backgroundSize='768px 1144px';spriteArt.style.backgroundImage=`url("${MAIN}")`;bear.append(spriteArt);
    accessory=el('div','accessory');accessory.setAttribute('aria-hidden','true');
    const part=id=>{const e=document.createElement('span');e.id=id;accessory.append(e);return e;};wearable=part('wear');seasonMark=part('season');foodArt=part('food');snore=part('snore');foodArt.hidden=snore.hidden=true;
    bubble=el('div','bubble');bubble.setAttribute('role','status');bubble.setAttribute('aria-live','polite');bubble.hidden=true;
    menu=el('div','menu');menu.setAttribute('role','group');menu.setAttribute('aria-label','Xiaobaobao controls');menu.hidden=true;
    const title=document.createElement('strong');title.textContent='Xiaobaobao · Baobao Universe';menu.append(title);
    menuStats=document.createElement('div');menuStats.id='menuStats';menu.append(menuStats);
    const grid=document.createElement('div');grid.className='grid';menu.append(grid);
    for(const [action,label]of [['cuddle','♡ Cuddle'],['read','📖 Read'],['dance','♫ Dance'],['nap','☾ Take a nap'],['wake','☀ Wake gently'],['ball','⚽ Ball / clear'],['perch','▱ Find a perch'],['focus','◷ Focus 25m'],['resetFocus','Reset timer'],['quiet','Quiet / roam'],['pause','Pause / resume'],['hide','Hide this page']]){
      const b=document.createElement('button');b.type='button';b.textContent=label;listen(b,'click',e=>{e.stopPropagation();command(action);});grid.append(b);
    }
    const tray=document.createElement('div');tray.className='foods';tray.setAttribute('aria-label','Choose a snack');menu.append(tray);
    for(const [food,icon]of Object.entries(foods)){const b=document.createElement('button');b.type='button';b.textContent=icon;b.title=`Feed ${food}${['burger','onigiri'].includes(food)?' · favourite':''}`;b.setAttribute('aria-label',b.title);listen(b,'click',()=>command('feed',food));tray.append(b);}
    ball=el('button','ball');ball.type='button';ball.hidden=true;ball.setAttribute('aria-label','Toy ball. Drag and toss, or focus and use arrow keys.');
    badge=el('div','badge');badge.hidden=true;smallStats=el('div','smallStats');smallStats.hidden=true;smallStats.setAttribute('aria-hidden','true');
    document.documentElement.append(host);updateStats();wirePet();layoutDirty=true;render();
    // Only watch direct children of the root. No subtree/content monitoring.
    observer?.disconnect();observer=new MutationObserver(()=>{
      if(disposed||!visible()||host.isConnected)return;
      const now=performance.now();if(now-lastRepair>60000){repairs=0;lastRepair=now;}
      if(repairs++<3){build();start();}
    });observer.observe(document.documentElement,{childList:true});
  }
  function wirePet(){
    listen(bear,'pointerenter',()=>behavior.hover(performance.now(),true));listen(bear,'pointerleave',()=>behavior.hover(performance.now(),false));
    listen(bear,'pointerdown',e=>{
      if(e.button!==0)return;if(paused){e.preventDefault();menu.hidden=!menu.hidden;layoutDirty=true;render();return;}e.preventDefault();e.stopPropagation();
      wasAsleep=isSleeping();if(wasAsleep)life('wake');behavior.activity(performance.now());
      moved=false;drag={kind:'bear',id:e.pointerId,dx:e.clientX-x,dy:e.clientY-y,sx:e.clientX,sy:e.clientY};bear.setPointerCapture(e.pointerId);
      platform=null;anchor=false;vy=0;menu.hidden=true;choose('carried');start();
    });
    listen(bear,'pointermove',e=>{
      if(drag?.kind!=='bear'||drag.id!==e.pointerId)return;
      if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)>5)moved=true;
      const s=size();x=clamp(e.clientX-drag.dx,0,Math.max(0,viewW-s.w));y=clamp(e.clientY-drag.dy,0,Math.max(0,floor()-s.h));layoutDirty=true;start();
    });
    listen(bear,'pointerup',()=>{
      if(drag?.kind!=='bear')return;drag=null;
      if(moved){choose('fall',600);}
      else if(wasAsleep){choose('wake',1700);say('Mm… one little stretch. I’m here, Baobao.');}
      else{choose('idle');menu.hidden=!menu.hidden;layoutDirty=true;}
      wasAsleep=false;rememberPosition();render();start();
    });
    listen(bear,'pointercancel',()=>{drag=null;choose('idle');start();});
    listen(bear,'click',e=>{e.stopPropagation();if(e.detail===0){if(isSleeping())command('wake');else{menu.hidden=!menu.hidden;layoutDirty=true;render();}}});
    listen(ball,'pointerdown',e=>{
      if(e.button!==0||!ballState||paused)return;e.preventDefault();e.stopPropagation();ball.setPointerCapture(e.pointerId);
      drag={kind:'ball',id:e.pointerId,dx:e.clientX-ballState.x,dy:e.clientY-ballState.y,px:e.clientX,py:e.clientY,t:performance.now()};ballState.vx=ballState.vy=0;menu.hidden=true;start();
    });
    listen(ball,'pointermove',e=>{
      if(drag?.kind!=='ball'||drag.id!==e.pointerId||!ballState)return;const t=performance.now(),dt=Math.max(.01,(t-drag.t)/1000);
      ballState.vx=clamp((e.clientX-drag.px)/dt,-800,800);ballState.vy=clamp((e.clientY-drag.py)/dt,-800,800);
      ballState.x=clamp(e.clientX-drag.dx,0,Math.max(0,viewW-28));ballState.y=clamp(e.clientY-drag.dy,0,Math.max(0,floor()-28));Object.assign(drag,{px:e.clientX,py:e.clientY,t});start();
    });
    listen(ball,'pointerup',()=>{if(drag?.kind==='ball'){if(ballState&&performance.now()-drag.t>120)ballState.vx=ballState.vy=0;drag=null;start();}});
    listen(ball,'pointercancel',()=>{if(drag?.kind==='ball')drag=null;});
    listen(ball,'keydown',e=>{if(ballState&&e.key.startsWith('Arrow')){e.preventDefault();ballState.vx=e.key==='ArrowLeft'?-260:e.key==='ArrowRight'?260:0;ballState.vy=-300;start();}});
    listen(root,'keydown',e=>{if(e.key==='Escape'){e.preventDefault();hide();}});
  }
  function positionUI(){
    if(!host)return;const s=size(),scale=cfg.size;
    const styleKey=`${scale}/${viewW}`;
    if(styleKey!==bubbleStyle){bubbleStyle=styleKey;bubble.style.width=Math.min(viewW-16,220*scale)+'px';bubble.style.fontSize=Math.max(10,12*scale)+'px';bubble.style.padding=`${8*scale}px ${11*scale}px`;bubble.style.borderRadius=12*scale+'px';bubbleMeasure=true;}
    if(bubbleMeasure&&!bubble.hidden){bubbleHeight=bubble.offsetHeight;bubbleMeasure=false;}
    const bw=Math.min(viewW-16,220*scale),bh=bubble.hidden?0:bubbleHeight,above=y+6*scale-bh;
    bubble.style.left=clamp(x+s.w/2-bw/2,8,Math.max(8,viewW-bw-8))+'px';bubble.style.top=clamp(above>=8?above:y+s.h+5*scale,8,Math.max(8,viewH-bh-8))+'px';
    if(!menu.hidden){const mh=Math.min(viewH-16,390);menu.style.left=clamp(x+s.w/2-118,8,Math.max(8,viewW-244))+'px';menu.style.top=clamp(y-mh+12,8,Math.max(8,viewH-mh-8))+'px';}
    badge.style.left=clamp(x,4,Math.max(4,viewW-116))+'px';badge.style.top=clamp(y+s.h,4,Math.max(4,viewH-25))+'px';
    smallStats.hidden=!cfg.showStats;smallStats.style.left=clamp(x,4,Math.max(4,viewW-120))+'px';smallStats.style.top=clamp(y+s.h+3,4,Math.max(4,viewH-23))+'px';
  }
  function updateTheme(now){
    const key=`${cfg.theme}/${cfg.accessory}/${cfg.seasonalAccent}`;if(now<nextTheme&&key===wear)return;wear=key;nextTheme=now+60000;
    theme=XiaobaobaoThemes.pick(cfg.theme);seasonMark.textContent=XiaobaobaoThemes.icons[theme]||'✦';seasonMark.hidden=!cfg.seasonalAccent||theme==='none';
    wearable.textContent={crown:'♛',bow:'🎀',star:'✦',halo:'◌',headphones:'🎧',scarf:'🧣'}[cfg.accessory]||'';
    wearable.hidden=cfg.accessory==='none'||isSleeping();wearable.style.left=cfg.accessory==='scarf'?'34px':'34px';wearable.style.top=cfg.accessory==='scarf'?'55px':'5px';
  }
  function render(){
    if(!host?.isConnected||disposed)return;const now=performance.now();
    const rotation=drag?.kind==='bear'&&!reduce?Math.sin(now/160)*4:0,transform=`translate3d(${x}px,${y}px,0) scale(${cfg.size}) rotate(${rotation}deg)`;
    bear.style.transform=transform;accessory.style.transform=transform;bear.style.cursor=drag?.kind==='bear'?'grabbing':'grab';
    updateTheme(now);wearable.hidden=cfg.accessory==='none'||isSleeping();foodArt.hidden=!['eat','read'].includes(mode);foodArt.textContent=mode==='read'?'📖':foods[foodKind]||'🍙';
    snore.hidden=mode!=='sleep';if(!snore.hidden){const z='Z'.repeat(Math.floor((Date.now()-profile.napStartedAt)/1400)%3+1);if(snore.textContent!==z)snore.textContent=z;}
    const sec=Math.floor(now/1000);if(sec!==lastUiSecond||layoutDirty){lastUiSecond=sec;badge.hidden=behavior.focusRemaining<=0;if(!badge.hidden){const n=Math.ceil(behavior.focusRemaining/1000);badge.textContent=`${behavior.focusRunning?'◷':'Ⅱ'} ${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;}}
    if(ballState){ball.style.transform=`translate3d(${ballState.x}px,${ballState.y}px,0)`;ball.title=`Chase range: ${Math.round(XiaobaobaoMotion.chaseRange(ballState.age,viewW))} px`;}
    if(layoutDirty){positionUI();layoutDirty=false;}
  }
  function sprite(now){
    const rate=mode==='sleep'?500:160;if(now-frameAt<rate)return;frameAt=now;
    let row=0,n=6,sequence=null;
    if(mode==='sleep'){row=0;sequence=[3,3,3,3];}
    else if(mode==='wake'){row=0;sequence=[3,2,3,0];}
    else if(mode==='stretch'||mode==='carried'){row=3;sequence=[1,2,3,1];}
    else if(cfg.talkAnimation&&speechUntil>now&&['idle','think'].includes(mode)){row=0;sequence=[0,1,2,0];}
    else{row={walk:target!==null&&target<x?2:1,fall:3,happy:4,dance:5,think:6,eat:6,read:6,poke:7,kick:4,wave:7,sit:8,look:lookIndex<8?9:10}[mode]??0;n=[6,8,8,4,5,8,6,6,6,8,8][row];}
    const count=sequence?sequence.length:n;frame=reduce?0:(frame+1)%count;
    if(mode==='wake')frame=Math.min(3,Math.floor(Math.max(0,1700-(until-now))/425));
    const sourceFrame=sequence?sequence[frame]:mode==='look'?lookIndex%8:frame;
    spriteArt.style.backgroundPosition=`${-sourceFrame*96}px ${-row*104}px`;
    // Motion uses original pixels; the face and mouth are never redrawn.
    let motion='none';
    if(!reduce){
      if(mode==='sleep')motion=`translateY(${frame%2}px) rotate(-7deg)`;
      else if(mode==='wake')motion=`translateY(${frame%2?-2:1}px) rotate(${[-4,3,-2,0][frame]}deg)`;
      else if(mode==='carried')motion=`translate(${[-5,4,-4,5][frame]}px,${[-5,2,-2,4][frame]}px) rotate(${[-7,6,-6,7][frame]}deg)`;
      else if(mode==='stretch')motion=`translateY(${[-1,-4,-2,0][frame]}px)`;
      else if(cfg.talkAnimation&&speechUntil>now&&['idle','think'].includes(mode))motion=`translateY(${frame%2?-1:0}px)`;
    }
    spriteArt.style.transform=motion;
  }
  function findPerch(){
    if(!cfg.platforms){say('You can enable page-object perches in my controls.');return;}
    const walker=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_ELEMENT),candidates=[];let node,visited=0,rects=0;
    while(visited++<600&&(node=walker.nextNode())){if(node===host||!node.matches('img,button,a,video,h1,h2,h3'))continue;if(rects++>=120)break;const r=node.getBoundingClientRect(),s=size();if(r.width>=s.w*.65&&r.height>8&&r.top>s.h+80&&r.top<viewH-60&&r.left>=0&&r.right<=viewW)candidates.push(node);}
    if(!candidates.length){say('No clear perch nearby. I’ll stay here beside you.');return;}
    platform=candidates[Math.floor(random()*candidates.length)];const r=platform.getBoundingClientRect(),s=size();x=clamp(r.left+(r.width-s.w)/2,0,Math.max(0,viewW-s.w));y=r.top-s.h;anchor=true;vy=0;choose('sit',8000);rememberPosition();render();
  }
  function gentle(kind){
    if(!kind||!visible()||paused||drag||!menu?.hidden)return;
    if(kind==='focusDone'){choose('happy',2200);say('Your focus session is complete. Take a comfortable breath, Baobao.');return;}
    if(!cfg.reactions||cfg.quiet||reduce||isSleeping()||editing())return;
    if(kind==='stroll'){
      if(platform||anchor){choose('wave',1200);return;}
      target=clamp(x+(random()<.5?-1:1)*(45+random()*100),0,Math.max(0,viewW-size().w));mode='walk';until=0;return;
    }
    choose(kind,kind==='read'?7000:kind==='sit'?12000:kind==='stretch'?1800:1500);
  }
  async function command(action,value){
    await ready;if(disposed)return;
    if(action==='diagnostics')return;
    if(action==='show'){hiddenByUser=false;await activate();return;}
    if(action==='restore'){await activate();return;}
    if(action==='hide'){hide();return;}
    if(!cfg.enabled)return;
    if(!host)await activate();if(!host)return;
    menu.hidden=true;layoutDirty=true;behavior.activity(performance.now());
    if(action==='pause'){paused=!paused;paused?stop():start();say(paused?'Paused. I’ll keep you quiet company.':'Ready when you are, Baobao.');render();return;}
    if(action==='quiet'){cfg.quiet=!cfg.quiet;await chrome.storage.local.set({quiet:cfg.quiet});target=null;choose('idle');say(cfg.quiet?'Quiet company, right here.':'A little room to explore.');start();return;}
    if(action==='nap'){const r=await life('nap');if(r.ok){choose('sleep');say('A short nap for the little ruler. Tap me if you need me.');}start();return;}
    if(action==='wake'){const r=await life('wake');choose(r.event==='wake'?'wake':'stretch',1700);say('Mm… one little stretch. I’m here, Baobao.');start();return;}
    if(isSleeping())await life('wake');
    if(action==='cuddle'){await life('cuddle');choose('happy',2200);say('Thank you, Baobao. It’s lovely spending this moment with you.');}
    if(action==='snack'||action==='feed'){foodKind=Object.hasOwn(foods,value)?value:foodKeys[Math.floor(random()*foodKeys.length)];const r=await life('feed',{food:foodKind});choose('eat',6500);say(r.event==='favorite'?`My favourite! Thank you for the ${foodKind}, Baobao. ${foods[foodKind]}`:`A little ${foodKind} break. Thank you, Baobao. ${foods[foodKind]}`);}
    if(action==='read'){choose('read',8500);say('A little reading time in the Baobao Universe.');}
    if(action==='dance'){choose('dance',5200);say('A little dance to brighten your day.');}
    if(action==='perch')findPerch();
    if(action==='focus'){behavior.focus();say(behavior.focusRunning?'Let’s take the next 25 minutes one step at a time.':'Your focus timer is paused.');}
    if(action==='resetFocus'){behavior.resetFocus();say('A fresh start whenever you’re ready.');}
    if(action==='ball'){
      ballState=ballState?null:{x:clamp(x-65,0,Math.max(0,viewW-28)),y:Math.max(0,y-40),vx:160,vy:-150,age:0,remaining:Number(cfg.ballDuration)===0?null:clamp(Number(cfg.ballDuration)||180,120,180)*1000};
      ball.hidden=!ballState;if(ballState){platform=null;anchor=false;choose('idle');say('A tiny planet to play with. Drag and release to toss it.');}
    }
    if(action==='aiAnswer'){choose('think',2000);const text=String(value||'');say(text.length>260?text.slice(0,257)+'…':text);}
    render();start();
  }
  async function heartbeat(){
    if(lifePending||!visible()||paused)return;lifePending=true;const elapsedMs=Math.min(75000,activeElapsed);activeElapsed=0;
    const r=await life('tick',{elapsedMs,autonomy:!reduce&&cfg.naturalRoutine,busy:busy()});lifePending=false;
    if(!r.ok||!visible()||paused)return;
    if(r.event==='eat'&&!isSleeping()&&!busy()){foodKind=r.food;choose('eat',6500);if(cfg.breakNudges)say('A little snack for me. Would you like some water or a stretch, Baobao?');}
    if(r.event==='sleep'){choose('sleep');}
    if(r.event==='stretch'){choose('stretch',2000);}
  }
  function physics(now,dt,elapsed){
    const s=size();
    if(platform){const r=platform.getBoundingClientRect();if(!platform.isConnected||r.top<s.h||r.top>viewH||!cfg.platforms){platform=null;anchor=false;}else{y=r.top-s.h;x=clamp(x,Math.max(0,r.left-s.w*.25),Math.max(0,Math.min(viewW-s.w,r.right-s.w*.75)));layoutDirty=true;}}
    if(drag?.kind!=='bear'&&!anchor){vy+=850*dt;y+=vy*dt;if(y+s.h>=floor()){y=floor()-s.h;vy=0;}x=clamp(x,0,Math.max(0,viewW-s.w));layoutDirty=true;}
    if(ballState){
      ballState.age+=elapsed;if(ballState.remaining!==null){ballState.remaining=Math.max(0,ballState.remaining-elapsed);if(!ballState.remaining){ballState=null;ball.hidden=true;target=null;if(mode==='walk')choose('idle');return;}}
      if(drag?.kind!=='ball')XiaobaobaoMotion.ballStep(ballState,dt,viewW,floor());
    }
    if(drag||isSleeping()||cfg.quiet||reduce||!menu.hidden||editing())return;
    const free=now>=until||mode==='walk'||mode==='idle';
    if(profile.energy>=35&&ballState&&free&&Math.abs(ballState.x+14-(x+s.w/2))<=XiaobaobaoMotion.chaseRange(ballState.age,viewW)&&ballState.y>y-s.h){
      if(anchor){anchor=false;platform=null;}
      target=clamp(ballState.x+14-s.w/2,0,Math.max(0,viewW-s.w));mode='walk';
    }
    if(target!==null&&free&&y+s.h>=floor()-2){const delta=target-x;if(Math.abs(delta)>4){x+=Math.sign(delta)*Math.min(Math.abs(delta),(ballState?76:profile.mood==='sleepy'?18:30)*dt);mode='walk';layoutDirty=true;}else{target=null;if(mode==='walk')choose('idle');}}
    if(profile.energy>=35&&ballState&&now-lastHit>700&&Math.abs(ballState.x+14-(x+s.w/2))<s.w*.48&&Math.abs(ballState.y+14-(y+s.h))<52){
      lastHit=now;const direction=ballState.x+14<x+s.w/2?-1:1;ballState.vx=direction*(210+random()*70);ballState.vy=-240;choose('kick',450);
    }
  }
  function tick(now){
    raf=0;if(!visible()||paused||!host?.isConnected){stop();return;}
    if(last&&now-last<32){schedule();return;}
    const elapsed=last?Math.min(1000,now-last):0,dt=Math.min(.05,elapsed/1000);last=now;activeElapsed+=elapsed;
    if(now>=nextLife){nextLife=now+60000;heartbeat();}
    if(profile.asleep&&profile.napUntil<=Date.now()&&!lifePending){lifePending=true;life('get').finally(()=>{lifePending=false;});}
    if(isSleeping()&&!drag&&mode!=='sleep')choose('sleep');
    if(mode!=='sleep'&&!drag&&now>=until&&!['idle','walk'].includes(mode))choose('idle');
    const reaction=behavior.step(now,elapsed,{reactions:cfg.reactions,quiet:cfg.quiet||reduce,gap:gap(),editing:editing(),asleep:isSleeping(),mood:profile.mood,busy:!!drag||!menu.hidden||now<until});gentle(reaction);
    physics(now,dt,elapsed);sprite(now);render();schedule();
  }
  function schedule(){
    if(loopTimer||raf||!visible()||paused||!host?.isConnected)return;
    const moving=drag||mode==='walk'||mode==='fall'||vy>0||(ballState&&(Math.abs(ballState.vx)>1||Math.abs(ballState.vy)>1||ballState.y<floor()-29));
    const delay=moving&&!reduce?Math.max(1,1000/30-(performance.now()-last)-4):mode==='sleep'?500:reduce?500:160;
    loopTimer=setTimeout(()=>{loopTimer=0;raf=requestAnimationFrame(tick);},delay);
  }
  function start(){if(shell)shell.classList.toggle('frozen',paused||!visible());schedule();}
  function stop(){clearTimeout(loopTimer);cancelAnimationFrame(raf);loopTimer=raf=0;last=0;if(shell)shell.classList.add('frozen');}
  function hide(){hiddenByUser=true;clearTimeout(textTimer);if(host)host.style.setProperty('display','none','important');stop();}
  async function activate(){
    if(!visible()||restoring)return;measureViewport();restoring=true;
    try{build();host.style.setProperty('display','block','important');const s=await chrome.storage.local.get('position');restorePosition(s.position);const r=await life('get');if(r.profile?.asleep)choose('sleep');nextLife=performance.now()+60000;layoutDirty=true;render();start();}finally{restoring=false;}
  }
  function dispose(){disposed=true;stop();clearTimeout(textTimer);observer?.disconnect();abort.abort();chrome.runtime.onMessage.removeListener(onMessage);chrome.storage.onChanged.removeListener(onStorage);host?.remove();if(window.__xiaobaobaoCompanion?.version===VERSION)delete window.__xiaobaobaoCompanion;}
  function onMessage(m,s,reply){
    if(s.id!==chrome.runtime.id||m?.type!=='xb')return;
    ready.then(()=>command(m.action,m.action==='aiAnswer'?m.answer:m.value)).then(()=>reply({ok:true,visible:visible(),paused,version:VERSION,state:mode,speaking:!!bubble&&!bubble.hidden,...(m.action==='diagnostics'&&bubble?{speech:{left:bubble.style.left,top:bubble.style.top,width:bubble.style.width,height:bubble.offsetHeight,display:getComputedStyle(bubble).display,opacity:getComputedStyle(bubble).opacity}}:{})}),e=>reply({ok:false,error:e.message}));return true;
  }
  function onStorage(changes,area){
    if(area!=='local'||disposed)return;
    for(const k of Object.keys(CONFIG.defaults))if(changes[k])cfg[k]=changes[k].newValue??CONFIG.defaults[k];cfg.size=clamp(Number(cfg.size)||1,.7,1.5);
    if(changes.companionProfile)applyProfile(XiaobaobaoLife.summary(changes.companionProfile.newValue));
    if(changes.position&&changes.position.newValue?.source!==instance&&visible())restorePosition(changes.position.newValue);
    if(!cfg.enabled){if(host)host.style.setProperty('display','none','important');stop();}
    else if(changes.enabled?.newValue===true){hiddenByUser=false;activate();}
    if(cfg.quiet){target=null;if(mode==='walk')choose('idle');}
    if(changes.size){const s=size();x=clamp(x,0,Math.max(0,viewW-s.w));y=clamp(y,0,Math.max(0,floor()-s.h));bubbleMeasure=true;}
    layoutDirty=true;if(visible()){render();start();}
  }
  chrome.runtime.onMessage.addListener(onMessage);chrome.storage.onChanged.addListener(onStorage);
  listen(document,'visibilitychange',()=>{
    if(document.hidden){rememberPosition();behavior.away(performance.now());stop();}
    else ready.then(async()=>{if(!hiddenByUser&&cfg.enabled){await activate();gentle(behavior.back(performance.now(),gap()));}});
  });
  listen(document,'pointermove',e=>{
    const now=performance.now();if(!host||now-lastPointer<250||!visible()||paused||isSleeping()||drag||!cfg.reactions||cfg.quiet||reduce||editing())return;lastPointer=now;
    const s=size(),dx=e.clientX-x-s.w/2,dy=e.clientY-y-s.h/2;
    if(Math.hypot(dx,dy)<170&&mode==='idle'&&menu.hidden&&now>=until){lookIndex=(Math.round((Math.atan2(dy,dx)+Math.PI)/(Math.PI*2)*16)+8)%16;choose('look',800);}
  },{passive:true});
  listen(document,'pointerdown',e=>{
    if(!host||!visible()||paused||e.target===host)return;const now=performance.now();behavior.activity(now);
    if(isSleeping())return;const s=size(),near=Math.hypot(e.clientX-x-s.w/2,e.clientY-y-s.h/2)<180;gentle(behavior.click(now,near,gap()));
    if(!menu.hidden){menu.hidden=true;layoutDirty=true;render();}
  },{passive:true});
  listen(document,'scroll',()=>{if(visible()&&!paused)behavior.activity(performance.now());},{passive:true});
  listen(window,'resize',()=>{measureViewport();const s=size();x=clamp(x,0,Math.max(0,viewW-s.w));y=clamp(y,0,Math.max(0,floor()-s.h));layoutDirty=bubbleMeasure=true;render();},{passive:true});
  listen(media,'change',e=>{reduce=e.matches;layoutDirty=true;start();});
  window.__xiaobaobaoCompanion={version:VERSION,show:()=>ready.then(()=>command('show')),hide,restore:()=>ready.then(()=>activate()),dispose};
  ready=chrome.storage.local.get(CONFIG.defaults).then(async s=>{cfg={...CONFIG.defaults,...s};cfg.size=clamp(Number(cfg.size)||1,.7,1.5);await activate();}).catch(()=>{});
})();
