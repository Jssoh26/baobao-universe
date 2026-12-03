/* Moment-to-moment gestures. Long-lived routines live in life.js. */
var XiaobaobaoBehavior = class {
  constructor(now=0, random=Math.random){this.random=random;this.lastActivity=now;this.lastReaction=-Infinity;this.lastHover=-Infinity;this.lastRead=now-90000;this.hoverAt=null;this.awayAt=null;this.focusRemaining=0;this.focusRunning=false;this.nextMoment=now+12000+random()*15000;}
  activity(now){this.lastActivity=now;}
  react(now,kind,gap=40000){if(now-this.lastReaction<gap)return null;this.lastReaction=now;return kind;}
  hover(now,inside){this.hoverAt=inside?now:null;}
  click(now,near,gap){this.activity(now);return near?this.react(now,'poke',gap):null;}
  away(now){this.awayAt=now;this.hoverAt=null;}
  back(now,gap){const long=this.awayAt!==null&&now-this.awayAt>8000;this.awayAt=null;return long?this.react(now,'wave',gap):null;}
  focus(){if(this.focusRemaining<=0)this.focusRemaining=25*60000;this.focusRunning=!this.focusRunning;}
  resetFocus(){this.focusRemaining=0;this.focusRunning=false;}
  step(now,dt,{reactions=true,quiet=false,gap=40000,editing=false,asleep=false,busy=false,mood='content'}={}){
    if(this.focusRunning){this.focusRemaining=Math.max(0,this.focusRemaining-dt);if(!this.focusRemaining){this.focusRunning=false;return 'focusDone';}}
    if(!reactions||quiet||editing||asleep||busy)return null;
    if(this.hoverAt!==null&&now-this.hoverAt>=650&&now-this.lastHover>15000){this.hoverAt=null;this.lastHover=now;return this.react(now,'wave',gap);}
    if(now<this.nextMoment)return null;
    this.nextMoment=now+20000+this.random()*22000;
    if(now-this.lastReaction<gap)return null;
    const idle=now-this.lastActivity;
    if(mood==='sleepy')return this.react(now,this.random()<.7?'sit':'read',gap);
    if(mood==='delighted'&&this.random()<.35)return this.react(now,'happy',gap);
    if(mood==='curious'&&this.random()<.4)return this.react(now,'read',gap);
    if(idle>25000&&now-this.lastRead>120000){this.lastRead=now;return this.react(now,'read',gap);}
    if(idle>60000)return this.react(now,'sit',gap);
    return this.react(now,this.random()<.7?'stroll':'stretch',gap);
  }
};
