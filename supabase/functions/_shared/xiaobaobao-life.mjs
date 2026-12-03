// GENERATED from extension/life.js by scripts/build-life-module.mjs. Do not edit.
/* Local companion state. Pure transitions, no timers, network, or activity history. */
export const XiaobaobaoLife = (() => {
  'use strict';
  const MINUTE = 60000;
  const foods = Object.freeze({burger:'🍔',onigiri:'🍙',bun:'🥟',banana:'🍌',apple:'🍎',berries:'🫐',broccoli:'🥦',carrot:'🥕'});
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const number = (v, fallback) => Number.isFinite(v) ? v : fallback;
  function normalize(raw, now = Date.now(), random = Math.random) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      schema:1, energy:clamp(number(r.energy,82),0,100), happiness:clamp(number(r.happiness,76),0,100),
      friendship:clamp(number(r.friendship,12),0,100), totalActiveMs:Math.max(0,number(r.totalActiveMs,0)),
      awakeMs:clamp(number(r.awakeMs,0),0,2*60*MINUTE), napAfterMs:clamp(number(r.napAfterMs,(35+random()*20)*MINUTE),35*MINUTE,55*MINUTE),
      napStartedAt:clamp(number(r.napStartedAt,0),0,now), napUntil:clamp(number(r.napUntil,0),0,now+15*MINUTE),
      nextMealAt:clamp(number(r.nextMealAt,now+60*MINUTE),0,now+60*MINUTE),
      lastCareAt:Math.max(0,number(r.lastCareAt,0)), lastFavoriteAt:Math.max(0,number(r.lastFavoriteAt,0)),
      snacks:Math.max(0,Math.floor(number(r.snacks,0))), favorites:['burger','onigiri'],
      lastTickAt:Math.max(0,number(r.lastTickAt,0)), joinedAt:clamp(number(r.joinedAt,now),0,now),
    };
  }
  function finishNap(state, now, random) {
    if(state.napUntil && now >= state.napUntil) {
      state.energy=Math.max(state.energy,90); state.napUntil=0;state.napStartedAt=0;state.awakeMs=0;
      state.napAfterMs=(35+random()*20)*MINUTE;return true;
    }
    return false;
  }
  function sleep(state, now, random) {
    if(state.napUntil>now)return;
    const minutes=clamp(Math.round(5+(100-state.energy)/10),5,15);
    state.napStartedAt=now;state.napUntil=now+minutes*MINUTE;
  }
  function summary(state, now = Date.now()) {
    const asleep=state.napUntil>now;
    const mood=asleep?'sleeping':state.energy<35?'sleepy':state.happiness>=88?'delighted':state.happiness>=68?'content':'curious';
    return {...state, mood, asleep, napRemainingMs:asleep?state.napUntil-now:0,
      bond:state.friendship>=80?'Trusted companion':state.friendship>=45?'Good friends':state.friendship>=20?'Growing closer':'Getting acquainted'};
  }
  function transition(raw, action, now=Date.now(), random=Math.random) {
    const state=normalize(raw,now,random);const wokeNaturally=finishNap(state,now,random);let event=wokeNaturally?'stretch':null;
    const type=action?.type;
    if(type==='tick') {
      // Clamp elapsed and shared wall-time so two visible windows cannot double-count.
      const requested=clamp(number(action.elapsedMs,0),0,75000);
      const wall=state.lastTickAt?Math.max(0,now-state.lastTickAt):requested;
      const dt=Math.min(requested,wall);state.lastTickAt=now;
      if(!state.napUntil) {
        state.totalActiveMs+=dt;state.awakeMs+=dt;state.energy=clamp(state.energy-dt/MINUTE*.65,0,100);
        if(action.autonomy && !action.busy) {
          // Meals take priority over a new nap; never queue several missed meals.
          if(now>=state.nextMealAt){state.nextMealAt=now+60*MINUTE;state.snacks++;state.energy=clamp(state.energy+10,0,100);event='eat';}
          else if(state.awakeMs>=state.napAfterMs||state.energy<28){sleep(state,now,random);event='sleep';}
        }
      }
    }
    if(type==='nap'){sleep(state,now,random);event='sleep';}
    if(type==='wake' && state.napUntil>now) {
      const fraction=clamp((now-state.napStartedAt)/Math.max(1,state.napUntil-state.napStartedAt),0,1);
      state.energy=clamp(state.energy+10+fraction*25,0,100);state.napUntil=0;state.napStartedAt=0;state.awakeMs=0;
      state.napAfterMs=(35+random()*20)*MINUTE;event='wake';
    }
    if(type==='feed' || type==='cuddle') {
      if(state.napUntil>now){state.napUntil=0;state.napStartedAt=0;state.awakeMs=0;event='wake';}
      const favorite=type==='feed'&&state.favorites.includes(action.food);
      // Friendship gains are rate-limited, never lost while the user is away.
      if(!state.lastCareAt||now-state.lastCareAt>=MINUTE){state.friendship=clamp(state.friendship+(favorite?3:1),0,100);state.happiness=clamp(state.happiness+(favorite?7:4),0,100);state.lastCareAt=now;}
      if(type==='feed'){state.energy=clamp(state.energy+10,0,100);state.snacks++;state.nextMealAt=now+60*MINUTE;if(favorite)state.lastFavoriteAt=now;event=favorite?'favorite':'eat';}
      else event='cuddle';
    }
    if(type==='play') {
      // Gentle play: shares the care cooldown, costs a little energy, never lowers bond.
      if(state.napUntil>now){state.napUntil=0;state.napStartedAt=0;state.awakeMs=0;}
      if(!state.lastCareAt||now-state.lastCareAt>=MINUTE){state.friendship=clamp(state.friendship+1,0,100);state.happiness=clamp(state.happiness+6,0,100);state.lastCareAt=now;}
      state.energy=clamp(state.energy-3,0,100);event='play';
    }
    return {state,profile:summary(state,now),event};
  }
  return Object.freeze({MINUTE,foods,normalize,transition,summary});
})();
