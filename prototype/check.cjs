const G=require('./game.js'),assert=require('node:assert/strict');
function start(){const g=G.init();g.mode='play';return g}
function aim(g,i,deg){g.hooks[i].p=Math.asin(deg/68);assert(G.fire(g,i));assert(!G.fire(g,i))}
function run(g,n){for(let j=0;j<n;j++)G.step(g,1/60)}
let g=start();aim(g,0,40);aim(g,1,-40);run(g,145);assert(g.paired);assert.equal(g.score,560);run(g,300);assert.equal(g.score,560);
g=start();aim(g,0,40);run(g,520);assert.equal(g.score,260);
g=start();aim(g,0,-15);aim(g,1,15);run(g,120);assert(g.guide);assert(Math.abs(g.time-64)<.01);
g=start();aim(g,0,66);run(g,90);assert(g.fast>g.t+8);
g=start();g.time=.28;aim(g,1,15);run(g,100);assert.equal(g.mode,'done');assert.equal(g.time,0);
g=start();g.time=.65;aim(g,0,40);run(g,400);assert.equal(g.mode,'done');assert.equal(g.score,260);
g=start();g.time=.02;aim(g,0,40);run(g,50);assert.equal(g.score,0);assert.equal(g.mode,'done');
g=start();aim(g,0,66);aim(g,1,-66);run(g,90);assert.equal(g.hooks.reduce((n,h)=>n+h.hits,0),1);
console.log('Passed: joint lift, solo, lens + clock, speed, deadline, pending lift, miss, contested item.');
// Repeatable input scenarios, not estimates of human win rates.
let seed=12345; const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
for(const strategy of ['random','slow','aimed']){
 const scores=[];let paired=0;
 for(let r=0;r<300;r++){
   g=start();let delay=[0,0];
   for(let j=0;j<4500&&g.mode!=='done';j++){
    for(const [i,h] of g.hooks.entries()){
      if(h.s!=='aim')continue;
      if(--delay[i]>0)continue;
      const m=g.items[G.cast(g,h).id];
      if(strategy==='aimed'&&(!m||m.k==='rock'))continue;
      if(G.fire(g,i))delay[i]=Math.ceil(((strategy==='slow'?1.2:.4)+rnd()*(strategy==='slow'?2.4:1.6))*60);
    }
    G.step(g,1/60)
   }
   scores.push(g.score);paired+=Number(g.paired)
 }
 scores.sort((a,b)=>a-b);console.log(strategy,'P10/50/90',scores[30],scores[150],scores[270],'wins',scores.filter(v=>v>=G.goal).length,'paired',paired)
}
