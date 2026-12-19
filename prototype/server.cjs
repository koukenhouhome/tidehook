// One ephemeral two-player room. Trusted LAN only.
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto'),G=require('./game.js');
const port=Number(process.env.PORT||8787), peers=new Map();
let g=G.init(),last=performance.now(),acc=0;
function broadcast(){
  const state=JSON.stringify({g,n:peers.size});
  for(const {res} of peers.values())res.write('data: '+state+'\n\n');
}
const server=http.createServer((req,res)=>{
 function reply(code,body,type='text/plain'){res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(body)}
 if(req.method==='GET'&&['/','/game.js'].includes(req.url)){
   const html=req.url==='/';return reply(200,fs.readFileSync(__dirname+(html?'/index.html':'/game.js')),html?'text/html':'text/javascript');
 }
 if(req.method==='GET'&&req.url==='/stream'){
   if(peers.size===2)return reply(409,'full');
   const seat=[...peers.values()].some(p=>p.seat===0)?1:0,key=crypto.randomUUID();
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
   peers.set(key,{seat,res});
   res.write('event: seat\ndata: '+JSON.stringify({seat,key})+'\n\n');
   res.once('close',()=>{peers.delete(key);g=G.init();broadcast()});broadcast();return;
 }
 const p=peers.get(req.headers['x-seat']);
 if(!p||req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host)return reply(403,'denied');
 if(req.url==='/start'&&peers.size===2&&['ready','done'].includes(g.mode)){
   if(g.mode==='done')g=G.init();g.mode='play';
 }else if(req.url==='/fire')G.fire(g,p.seat);
 reply(200,'ok');broadcast();
});
setInterval(()=>{const now=performance.now();acc+=Math.min((now-last)/1000,.25);last=now;
 while(acc>=1/60){G.step(g,1/60);acc-=1/60}
},8);
setInterval(broadcast,1000/30);
server.listen(port,process.env.HOST||'0.0.0.0',()=>{
 console.log('Host: http://localhost:'+port);
 let nets={};try{nets=os.networkInterfaces()}catch{console.log('LAN: use the host IPv4 address instead of localhost')}
 for(const list of Object.values(nets))for(const a of list)if(a.family==='IPv4'&&!a.internal)console.log('LAN: http://'+a.address+':'+port);
});
