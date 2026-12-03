var XiaobaobaoMotion = Object.freeze({
  clamp:(v,lo,hi)=>Math.max(lo,Math.min(hi,v)),
  chaseRange(ageMs,width){return Math.min(Math.max(140,width*.85),140+Math.floor(Math.max(0,ageMs)/60000)*45);},
  ballStep(ball,dt,width,floor){
    ball.vy+=700*dt;ball.x+=ball.vx*dt;ball.y+=ball.vy*dt;
    if(ball.y>=floor-28){ball.y=floor-28;ball.vy=Math.abs(ball.vy)>45?-Math.abs(ball.vy)*.65:0;ball.vx*=Math.pow(.96,dt*60);}
    if(ball.x<0||ball.x>width-28){ball.x=Math.max(0,Math.min(Math.max(0,width-28),ball.x));ball.vx*=-.8;}
    if(Math.abs(ball.vx)<1)ball.vx=0;
  },
  project(position,width,height,petWidth,petHeight){return {x:Math.max(0,Math.min(1,position?.x||0))*Math.max(0,width-petWidth),y:Math.max(0,Math.min(1,position?.y||0))*Math.max(0,height-petHeight)};}
});
