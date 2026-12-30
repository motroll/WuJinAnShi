// 灯务令候选阈值打分：同一批对局上把候选判定全跑一遍，挑落在 35~55% 的那一档
// 用法：$env:N='200'; node tools/sim-order-candidates.mjs
const HOST = 'http://127.0.0.1:9222';
const URL_GAME = 'http://127.0.0.1:8899/index.html?v=' + Date.now();
const N = Number(process.env.N || 200);
const BATCH = 50;

const CANDS = [
  ['pour>=4', "(c.stat.pour||0)>=4"],
  ['pour>=5', "(c.stat.pour||0)>=5"],
  ['pour>=6', "(c.stat.pour||0)>=6"],
  ['pour>=7', "(c.stat.pour||0)>=7"],
  ['feed>=4', "(c.stat.feed||0)>=4"],
  ['feed>=5', "(c.stat.feed||0)>=5"],
  ['feed>=6', "(c.stat.feed||0)>=6"],
  ['feed>=7', "(c.stat.feed||0)>=7"],
  ['vowHit>=2&&miss<=0', "(c.stat.vowHit||0)>=2 && (c.stat.vowMiss||0)===0"],
  ['vowHit>=2&&miss<=1', "(c.stat.vowHit||0)>=2 && (c.stat.vowMiss||0)<=1"],
  ['vowHit>=2&&miss<=2', "(c.stat.vowHit||0)>=2 && (c.stat.vowMiss||0)<=2"],
  ['vowHit>=3&&miss<=2', "(c.stat.vowHit||0)>=3 && (c.stat.vowMiss||0)<=2"],
  ['vowHit>=4&&miss<=2', "(c.stat.vowHit||0)>=4 && (c.stat.vowMiss||0)<=2"],
  ['vowHit>=5', "(c.stat.vowHit||0)>=5"],
  ['vowHit>=6', "(c.stat.vowHit||0)>=6"],
  ['vowHit>=4&&miss<=(hit/2)', "(c.stat.vowHit||0)>=4 && (c.stat.vowMiss||0)*2 <= (c.stat.vowHit||0)"],
  ['vowHit>=5&&miss<=(hit/2)', "(c.stat.vowHit||0)>=5 && (c.stat.vowMiss||0)*2 <= (c.stat.vowHit||0)"],
  ['nobody', "!c.stat.firstDeathRound"],
  ['death>=6', "!c.stat.firstDeathRound || c.stat.firstDeathRound>=6"],
  ['death>=8', "!c.stat.firstDeathRound || c.stat.firstDeathRound>=8"],
  ['darkwin(熄灯胜)', "c.won && c.role==='rebel' && (c.stat.darkRound||0)>0"],
  ['rebel 任意胜', "c.won && c.role==='rebel'"],
  ['rebel 且灯灭过', "c.role==='rebel' && (c.stat.darkRound||0)>0"],
  ['rebel 且活到最后', "c.role==='rebel' && !c.stat.dead"],
  ['guardwin', "c.won && (c.role==='lord'||c.role==='loyal')"],
  ['灯整局不灭', "(c.stat.darkRound||0)===0"],
  ['灯不灭且我活着', "(c.stat.darkRound||0)===0 && !c.dead"],
  ['death>=4', "!c.stat.firstDeathRound || c.stat.firstDeathRound>=4"],
  ['death>=5', "!c.stat.firstDeathRound || c.stat.firstDeathRound>=5"],
  ['vowHit>=5&&miss<=4', "(c.stat.vowHit||0)>=5 && (c.stat.vowMiss||0)<=4"],
  ['vowHit>=6&&miss<=6', "(c.stat.vowHit||0)>=6 && (c.stat.vowMiss||0)<=6"],
  ['guardwin且活着', "c.won && (c.role==='lord'||c.role==='loyal') && !c.dead"],
  ['rebel且灯灭(不论胜)', "c.role==='rebel' && (c.stat.darkRound||0)>0"],
  ['灯灭或纵火胜', "(c.stat.darkRound||0)>0 || (c.won && c.role==='rebel')"]
];

async function targets() { const r = await fetch(HOST + '/json/list'); return r.json(); }
function connect(wsUrl) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl); let id = 0; const pend = new Map();
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { resolve, reject } = pend.get(m.id); pend.delete(m.id); if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result); } });
    ws.addEventListener('open', () => res({ send(method, params) { return new Promise((resolve, reject) => { const mid = ++id; pend.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); }); }, close() { ws.close(); } }));
    ws.addEventListener('error', rej);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  const list = await targets();
  const page = list.find(t => t.type === 'page');
  const c = await connect(page.webSocketDebuggerUrl);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: URL_GAME });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await c.send('Runtime.evaluate', { expression: `(() => { if (!(window.__fh && window.__wjGame)) return false; if (!window.__wjGame.game) { window.__wjGame.mode='solo'; window.__wjGame.selectedChar=Object.keys(window.__fh.CHARACTERS)[0]; window.__wjGame.startGame(); } return !!window.__wjGame.game; })()`, returnByValue: true });
    if (r.result && r.result.value) { ready = true; break; }
  }
  if (!ready) throw new Error('page not ready');

  const install = `
  window.__simCand = async function (N, off, cands) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const fns = cands.map(([name, src]) => [name, new Function('c', 'return (' + src + ');')]);
    const hits = {}, conds = {};
    fns.forEach(([n]) => { hits[n] = 0; conds[n] = { h: 0, n: 0 }; });
    const roleSeat = {};
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    let seats = 0, games = 0, err = '';
    for (let g = 0; g < N; g++) {
      const gi = off + g;
      const rnd = mulberry32(90001 + gi * 7919);
      const roleOrder = shuffle(FH.ROLE_ORDER.slice(), rnd);
      const chars = shuffle(ids, rnd).slice(0, 4);
      const players = chars.map((charId, i) => ({ idx: i, charId, name: 'P' + i, role: roleOrder[i], isAI: true }));
      let game = null;
      try {
        game = new Game({ mode: 'solo', players, oilEnabled: true, oil: 8, seed: 1000 + gi * 37, v2: true, darkExtra: true, deckKeys: FH.STARTER_KEYS });
        game.io = { request: (req) => FH.AI.decide(game, req), notify: () => {}, pause: () => Promise.resolve() };
        const savedRandom = Math.random;
        Math.random = mulberry32(7777 + gi * 131);
        try { await game.run(); } finally { Math.random = savedRandom; }
      } catch (e) { err = String(e && e.message || e); }
      if (!game) continue;
      games++;
      game.s.players.forEach((pl) => {
        const mySide = (pl.role === 'lord' || pl.role === 'loyal') ? 'lord' : pl.role;
        const ctx = { stat: game.s.stat || {}, role: pl.role, won: !!(game.s.winner && game.s.winner.faction === mySide), dead: !pl.alive };
        seats++;
        roleSeat[pl.role] = (roleSeat[pl.role] || 0) + 1;
        fns.forEach(([n, f]) => { let ok = false; try { ok = !!f(ctx); } catch (e) {} if (ok) hits[n]++; });
      });
    }
    return { hits, seats, games, err, roleSeat };
  };
  true;`;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  const total = {}; CANDS.forEach(([n]) => total[n] = 0);
  let seats = 0, games = 0; const errs = []; const roleSeat = {};
  for (let off = 0; off < N; off += BATCH) {
    const r = await c.send('Runtime.evaluate', { expression: `window.__simCand(${Math.min(BATCH, N - off)}, ${off}, ${JSON.stringify(CANDS)})`, awaitPromise: true, returnByValue: true, timeout: 300000 });
    const v = r.result && r.result.value;
    if (!v) { console.log('batch fail', off); continue; }
    if (v.err) errs.push(v.err);
    seats += v.seats; games += v.games;
    Object.keys(total).forEach((k) => total[k] += (v.hits[k] || 0));
    Object.keys(v.roleSeat || {}).forEach((k) => roleSeat[k] = (roleSeat[k] || 0) + v.roleSeat[k]);
  }
  const s = Math.max(1, seats);
  console.log(`局数 ${games} · 座位 ${seats}`);
  CANDS.forEach(([n]) => {
    const rate = 100 * total[n] / s;
    const bar = '█'.repeat(Math.round(rate / 2.5));
    console.log(`  ${n.padEnd(24, ' ')} ${rate.toFixed(1).padStart(5)}% ${bar}`);
  });
  console.log('身份座位', JSON.stringify(roleSeat));
  if (errs.length) console.log('errs', errs.slice(0, 2));
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });
