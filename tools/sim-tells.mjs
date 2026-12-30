// 读人线索打分：160 局同种子对局，量“哪条公开线索真的指向纵火者”
// 用法：$env:N='160'; node tools/sim-tells.mjs   （需要 8899 静态服务 + 9222 CDP）
// 输出：topPour=泼油最多的人恰是纵火者 / topNet=净泼油最多 / onlyNoFeed=只有他一次没续灯 / earliest=他最早泼油
const HOST = 'http://127.0.0.1:9222';
const list = await (await fetch(HOST + '/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { resolve } = pend.get(m.id); pend.delete(m.id); resolve(m.result); } });
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const send = (method, params = {}) => new Promise((resolve) => { const mid = ++id; pend.set(mid, { resolve }); ws.send(JSON.stringify({ id: mid, method, params })); });
await send('Runtime.enable');
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) return 'ERR ' + JSON.stringify(r.exceptionDetails).slice(0, 500); return r.result && r.result.value; };
const install = `window.__tellProbe = async function(N, off) {
  const FH = window.__fh;
  if (!window.__wjGame.game) { window.__wjGame.mode='solo'; window.__wjGame.selectedChar=Object.keys(FH.CHARACTERS)[0]; window.__wjGame.startGame(); await new Promise(r=>setTimeout(r,600)); }
  const Game = window.__wjGame.game.constructor;
  const ids = Object.keys(FH.CHARACTERS);
  const shuffle=(a,rnd)=>{const b=a.slice();for(let i=b.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));const t=b[i];b[i]=b[j];b[j]=t;}return b;};
  const mul=(a)=>()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
  const acc={games:0,topPour:0,topNet:0,onlyNoFeed:0,earliest:0,noPour:0,pourShareSum:0,feedShareSum:0};
  for(let g=0;g<N;g++){
    const gi=off+g; const rnd=mul(90001+gi*7919);
    const roles=shuffle(FH.ROLE_ORDER.slice(),rnd); const chars=shuffle(ids,rnd).slice(0,4);
    const players=chars.map((c,i)=>({idx:i,charId:c,name:'P'+i,role:roles[i],isAI:true,persona:['balanced','fierce','steady','gambler'][i]}));
    let game=null;
    try{
      game=new Game({mode:'solo',players,oilEnabled:true,oil:8,seed:1000+gi*37,v2:true,darkExtra:true,deckKeys:FH.STARTER_KEYS});
      game.io={request:(r)=>FH.AI.decide(game,r),notify:()=>{},pause:()=>Promise.resolve()};
      const saved=Math.random; Math.random=mul(7777+gi*131);
      try{ await game.run(); } finally { Math.random=saved; }
    }catch(e){ continue; }
    const ps=game.s.players; const rb=ps.filter(p=>p.role==='rebel');
    if(rb.length!==1) continue;
    const r=rb[0]; const rp=r.stat.pour||0, rf=r.stat.feed||0;
    const pours=ps.map(p=>p.stat.pour||0); const feeds=ps.map(p=>p.stat.feed||0);
    const nets=ps.map((p,i)=>pours[i]-feeds[i]);
    const rounds=(r.stat.pourRounds||[]);
    const firsts=ps.map(p=>(p.stat.pourRounds||[])[0]||99);
    acc.games++;
    if(rp===Math.max(...pours)) acc.topPour++;
    if(nets[r.idx]===Math.max(...nets)) acc.topNet++;
    if(rf===0 && feeds.some(f=>f>0)) acc.onlyNoFeed++;
    if(firsts[r.idx]===Math.min(...firsts) && rp>0) acc.earliest++;
    if(rp===0) acc.noPour++;
    acc.pourShareSum += rp/Math.max(1,pours.reduce((a,b)=>a+b,0));
    acc.feedShareSum += rf/Math.max(1,feeds.reduce((a,b)=>a+b,0));
  }
  return acc;
};
true;`;
await send('Runtime.evaluate', { expression: install, returnByValue: true });
let tot = { games: 0, topPour: 0, topNet: 0, onlyNoFeed: 0, earliest: 0, noPour: 0, pourShareSum: 0, feedShareSum: 0 };
for (let off = 0; off < 160; off += 40) {
  const r = await send('Runtime.evaluate', { expression: `window.__tellProbe(40, ${off})`, awaitPromise: true, returnByValue: true, timeout: 300000 });
  const v = r.result && r.result.value; if (!v) { console.log('batch fail', off); continue; }
  Object.keys(tot).forEach(k => tot[k] += v[k] || 0);
  console.log('batch', off, JSON.stringify(v));
}
const g = Math.max(1, tot.games);
console.log('TOTAL', JSON.stringify({ games: tot.games, topPour: (100 * tot.topPour / g).toFixed(1) + '%', topNet: (100 * tot.topNet / g).toFixed(1) + '%', onlyNoFeed: (100 * tot.onlyNoFeed / g).toFixed(1) + '%', earliest: (100 * tot.earliest / g).toFixed(1) + '%', noPour: (100 * tot.noPour / g).toFixed(1) + '%', pourShare: (100 * tot.pourShareSum / g).toFixed(1) + '%', feedShare: (100 * tot.feedShareSum / g).toFixed(1) + '%' }));
ws.close(); process.exit(0);

