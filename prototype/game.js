'use strict';
// Units: logical pixels, seconds. Static geometry, analytical swept collisions.
const Tide = (()=>{
 const types={ore:[25,80,360],gold:[36,160,210],gem:[20,200,420],rock:[30,10,136],heart:[53,260,104],clock:[24,0,420],lens:[24,0,420],boost:[24,0,420]};
 const Y=142, T=3.6, max=68*Math.PI/180, goal=2200;
 function init(){
   const data=[['heart',640,521],['boost',640,293]];
   for(const b of [0,1]){
     for(const [k,x,y] of [['ore',182,263],['ore',352,276],[b?'clock':'lens',269,337],
      ['rock',118,396],['gem',71,510],['gold',438,432],['ore',219,485],
      ['gold',117,621],['rock',349,550],['gem',512,607],['ore',268,620],['gem',556,308]]){
       data.push([k,b?1280-x:x,y]);
     }
   }
   return {time:60,t:0,score:0,guide:false,fast:0,paired:false,mode:'ready',notice:'',until:0,
    items:data.map(([k,x,y],id)=>({id,k,x,y,r:types[k][0],state:'free'})),
    hooks:[320,960].map((x,i)=>({x,p:i?Math.PI+.57:0,a:0,s:'aim',d:46,id:-1,hold:0,shots:0,hits:0,flash:'',until:0}))};
 }
 const angle=p=>max*Math.sin(p);
 function cast(g,h){
   const u=Math.sin(h.a),v=Math.cos(h.a);
   let dist=Math.min((658-Y)/v,Math.abs(u)<1e-8?Infinity:(u<0?12-h.x:1268-h.x)/u),id=-1;
   for(const m of g.items){
     if(m.state!=='free'&&m.state!=='wait')continue;
     const x=m.x-h.x,y=m.y-Y,rad=m.r+10,b=x*u+y*v,c=x*v-y*u;
     if(Math.abs(c)>rad||b<0)continue;
     const d=b-Math.sqrt(Math.max(0,rad*rad-c*c));
     if(d<dist){dist=d;id=m.id}
   }
   return {dist,id};
 }
 function fire(g,i){
   const h=g.hooks[i];
   if(g.mode!=='play'||h.s!=='aim')return false;
   h.a=angle(h.p);h.s='out';h.shots++; return true;
 }
 function msg(g,t){g.notice=t;g.until=g.t+1.8}
 function reset(h){h.s='aim';h.d=46;h.id=-1}
 function bank(g,h,paired=false){
   const m=g.items[h.id];if(!m||m.state==='gone')return;
   m.state='gone';const v=paired?560:types[m.k][1];g.score+=v;
   h.flash='+'+v;h.until=g.t+1.1;
   if(m.k==='clock'){const active=g.mode==='play';if(active)g.time+=6;h.flash=active?'+6 秒':'已收工'}
   if(m.k==='lens'){g.guide=true;h.flash='双人瞄准'}
   if(m.k==='boost'){g.fast=g.t+10;h.flash='快卷 10s'}
   if(paired){g.paired=true;msg(g,'双钩合拉成功！  +560')}
 }
 function step(g,dt){
   if(g.mode==='done')return;
   g.t+=dt;
   for(const h of g.hooks)if(h.s==='aim'){h.p+=dt*2*Math.PI/T;h.a=angle(h.p)}
   if(g.mode==='ready')return;
   const events=[];
   for(const [i,h] of g.hooks.entries()){
     if(h.s==='out'){
       const c=cast(g,h),next=h.d+dt*860;
       if(next>=c.dist)events.push({i,c,f:(c.dist-h.d)/(dt*860)});
       h.d=next;
     } else if(h.s==='wait'){
       if(g.t>=h.hold){g.items[h.id].state='lift';h.s='back'}
     } else if(h.s==='back'){
       const m=g.items[h.id];
       h.d-=dt*(m?types[m.k][2]*(g.fast>g.t?1.6:1):980);
       if(h.d<=46){if(m)bank(g,h);reset(h)}
     }
   }
   for(const {i,c} of events.sort((a,b)=>a.f-b.f)){
     const h=g.hooks[i],m=g.items[c.id];h.d=c.dist;
     if(!m||!['free','wait'].includes(m.state)){h.s='back';continue}
     h.hits++;h.id=m.id;
     if(m.state==='wait'){
       m.state='pair';g.joint={start:g.t,id:m.id};
       for(const j of g.hooks)j.s='pair';
     }else if(m.k==='heart'){h.s='wait';m.state='wait';h.hold=g.t+3;msg(g,'矿心已锁定，另一钩快来！')}
     else {h.s='back';m.state='lift'}
   }
   if(g.joint&&g.t-g.joint.start>=1.35){
     bank(g,g.hooks[0],true);g.hooks.forEach(reset);delete g.joint;
   }
   g.time=Math.max(0,g.time-dt);
   if(g.time<1e-8||g.items.every(m=>m.state==='gone')){
     g.time=0;g.mode='closing';
     for(const h of g.hooks){
       if(h.s==='out'||h.s==='wait'){h.s='back';if(h.id!==-1)g.items[h.id].state='lift'}
     }
     if(g.hooks.every(h=>h.s==='aim'))g.mode='done';
   }
 }
 return {types,Y,T,goal,init,cast,fire,step,angle};
})();
if(typeof module!=='undefined')module.exports=Tide;
