// 灯务令调参用的分布探针：先看每条令的原始分布，再决定阈值
// 用法：$env:N='200'; node tools/sim-orders-hist.mjs
const HOST = 'http://127.0.0.1:9222';
const URL_GAME = 'http://127.0.0.1:8899/index.html?v=' + Date.now();
const N = Number(process.env.N || 200);
const BATCH = 50;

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
  window.__simHist = async function (N, off) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const pour = new Array(8).fill(0), feed = new Array(8).fill(0);
    const vowHit = [0,0,0,0,0]; let vowMiss0 = 0, vowMiss1 = 0, vowMiss2 = 0;
    const roleN = {}, roleWin = {}; let rebelDark = 0, rebelAny = 0;
    const byRolePour = { rebel: new Array(8).fill(0), lord: new Array(8).fill(0) };
    let seats = 0, games = 0, rounds = 0, err = '';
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
      games++; rounds += game.s.round;
      const st = game.s.stat || {};
      const p = Math.min(7, st.pour || 0), f = Math.min(7, st.feed || 0);
      pour[p]++; feed[f]++;
      const vh = Math.min(4, st.vowHit || 0), vm = st.vowMiss || 0;
      vowHit[vh]++; if (vm === 0) vowMiss0++; else if (vm === 1) vowMiss1++; else vowMiss2++;
      game.s.players.forEach((pl) => {
        const mySide = (pl.role === 'lord' || pl.role === 'loyal') ? 'lord' : pl.role;
        const won = !!(game.s.winner && game.s.winner.faction === mySide);
        seats++;
        roleN[pl.role] = (roleN[pl.role] || 0) + 1;
        if (won) roleWin[pl.role] = (roleWin[pl.role] || 0) + 1;
        if (pl.role === 'rebel') { if (won) rebelAny++; if (won && (st.darkRound || 0) > 0) rebelDark++; }
        if (pl.role === 'rebel' || pl.role === 'lord') byRolePour[pl.role][p]++;
      });
    }
    return { pour, feed, vowHit, vowMiss0, vowMiss1, vowMiss2, roleN, roleWin, rebelDark, rebelAny, seats, games, rounds, err };
  };
  true;`;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  const acc = { pour: new Array(8).fill(0), feed: new Array(8).fill(0), vowHit: [0,0,0,0,0], vowMiss0: 0, vowMiss1: 0, vowMiss2: 0, roleN: {}, roleWin: {}, rebelDark: 0, rebelAny: 0, seats: 0, games: 0, rounds: 0 };
  const errs = [];
  for (let off = 0; off < N; off += BATCH) {
    const r = await c.send('Runtime.evaluate', { expression: `window.__simHist(${Math.min(BATCH, N - off)}, ${off})`, awaitPromise: true, returnByValue: true, timeout: 300000 });
    const v = r.result && r.result.value;
    if (!v) { console.log('batch fail', off); continue; }
    if (v.err) errs.push(v.err);
    acc.pour = acc.pour.map((x, i) => x + v.pour[i]);
    acc.feed = acc.feed.map((x, i) => x + v.feed[i]);
    acc.vowHit = acc.vowHit.map((x, i) => x + v.vowHit[i]);
    acc.vowMiss0 += v.vowMiss0; acc.vowMiss1 += v.vowMiss1; acc.vowMiss2 += v.vowMiss2;
    Object.keys(v.roleN).forEach((k) => { acc.roleN[k] = (acc.roleN[k] || 0) + v.roleN[k]; });
    Object.keys(v.roleWin).forEach((k) => { acc.roleWin[k] = (acc.roleWin[k] || 0) + v.roleWin[k]; });
    acc.rebelDark += v.rebelDark; acc.rebelAny += v.rebelAny;
    acc.seats += v.seats; acc.games += v.games; acc.rounds += v.rounds;
  }
  const g = Math.max(1, acc.games), s = Math.max(1, acc.seats);
  const pct = (n, d) => (100 * n / (d || 1)).toFixed(1) + '%';
  console.log(`局数 ${acc.games} · 座位 ${acc.seats} · 平均 ${(acc.rounds / g).toFixed(1)} 轮`);
  const distLine = (name, arr) => {
    let cum = 0;
    const parts = arr.map((n, i) => {
      cum += n;
      const geq = 1 - (cum - n) / g;
      return `${i === 7 ? '7+' : i}:${pct(n, g)}(≥${i}:${(100 * geq).toFixed(0)}%)`;
    });
    console.log(`  ${name} ${parts.join(' ')}`);
  };
  distLine('泼油/局', acc.pour);
  distLine('续灯/局', acc.feed);
  console.log(`  鸣灯兑现 0:${pct(acc.vowHit[0], g)} 1:${pct(acc.vowHit[1], g)} 2:${pct(acc.vowHit[2], g)} 3+:${pct(acc.vowHit[3] + acc.vowHit[4], g)} | 落空 0:${pct(acc.vowMiss0, g)} 1:${pct(acc.vowMiss1, g)} 2+:${pct(acc.vowMiss2, g)}`);
  console.log(`  兑现≥2 且落空=0: ${pct(acc.vowHit.slice(2).reduce((a, b) => a + b, 0) - 0, g)}（含落空的）`);
  Object.keys(acc.roleN).forEach((k) => console.log(`  身份 ${k} 座位 ${acc.roleN[k]} 胜率 ${pct(acc.roleWin[k] || 0, acc.roleN[k])}`));
  console.log(`  纵火者：任意胜 ${pct(acc.rebelAny, acc.roleN.rebel || 1)} · 熄灯胜 ${pct(acc.rebelDark, acc.roleN.rebel || 1)}`);
  if (errs.length) console.log('errs', errs.slice(0, 2));
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });


