// 灯务令体检：6 条令到底有多可达？换令值多少？
// 用法：$env:N='400'; node tools/sim-orders.mjs
// 口径与 WJGame.orderState 一致：mySide = lord/loyal → 'lord'，其余 = 自身身份；won = winner.faction === mySide
const HOST = 'http://127.0.0.1:9222';
const URL_GAME = 'http://127.0.0.1:8899/index.html?v=' + Date.now();
const N = Number(process.env.N || 400);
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
  window.__simOrders = async function (N, off) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const IDs = ['pour6','feed6','vow6','nobody3','darkwin','guardwin'];
    const TEST = {
      pour6: (c) => (c.stat.pour || 0) >= 6,
      feed6: (c) => (c.stat.feed || 0) >= 6,
      vow6: (c) => (c.stat.vowHit || 0) >= 6,
      nobody3: (c) => (!c.stat.firstDeathRound || c.stat.firstDeathRound >= 4) && ((c.round || 0) >= 4 || !!c.over),
      darkwin: (c) => c.won && c.role === 'rebel' && (c.stat.darkRound || 0) > 0,
      guardwin: (c) => c.won && (c.role === 'lord' || c.role === 'loyal')
    };
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const hit = {}; IDs.forEach((k) => hit[k] = 0);
    const condHit = {}; condN = 0;
    const condHitMap = {}; IDs.forEach((k) => { condHitMap[k] = { h: 0, n: 0 }; });
    let seats = 0, games = 0, rounds = 0, err = '', darkWins = 0, noDeath = 0;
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
      if (game.s.winner && game.s.winner.faction === 'rebel') darkWins++;
      if (!game.s.stat.firstDeathRound) noDeath++;
      game.s.players.forEach((p) => {
        const mySide = (p.role === 'lord' || p.role === 'loyal') ? 'lord' : p.role;
        const ctx = { stat: game.s.stat || {}, role: p.role, won: !!(game.s.winner && game.s.winner.faction === mySide), round: game.s.round || 0, over: !!game.s.winner };
        seats++;
        IDs.forEach((k) => { const ok = !!TEST[k](ctx); if (ok) hit[k]++; });
      });
    }
    return { hit, seats, games, rounds, err, darkWins, noDeath };
  };
  true;`;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  const hit = {}; ['pour6', 'feed6', 'vow6', 'nobody3', 'darkwin', 'guardwin'].forEach((k) => hit[k] = 0);
  let seats = 0, games = 0, rounds = 0, darkWins = 0, noDeath = 0; const errs = [];
  for (let off = 0; off < N; off += BATCH) {
    const r = await c.send('Runtime.evaluate', { expression: `window.__simOrders(${Math.min(BATCH, N - off)}, ${off})`, awaitPromise: true, returnByValue: true, timeout: 300000 });
    const v = r.result && r.result.value;
    if (!v) { console.log('batch fail', off); continue; }
    if (v.err) errs.push(v.err);
    seats += v.seats; games += v.games; rounds += v.rounds; darkWins += v.darkWins; noDeath += v.noDeath;
    Object.keys(hit).forEach((k) => hit[k] += (v.hit[k] || 0));
  }
  const g = Math.max(1, games), s = Math.max(1, seats);
  const pct = (n, d) => (100 * n / (d || 1)).toFixed(1) + '%';
  const NAME = { pour6: '一局泼油 6 次', feed6: '一局续灯 6 次', vow6: '一局鸣灯兑现 6 次', nobody3: '前三轮无人阵亡', darkwin: '以纵火者赢下熄灯胜', guardwin: '以议长阵营获胜' };
  console.log(`局数 ${games} · 座位样本 ${seats} · 平均 ${(rounds / g).toFixed(1)} 轮 · 熄灯胜 ${pct(darkWins, g)} · 无人阵亡 ${pct(noDeath, g)}`);
  Object.keys(hit).forEach((k) => console.log(`  ${NAME[k].padEnd(12, ' ')} 座位达成率 ${pct(hit[k], s)}`));
  const trio = (plays) => { const n = 6, st = plays % n; return [0, 1, 2].map((i) => ['pour6', 'feed6', 'vow6', 'nobody3', 'darkwin', 'guardwin'][(st + i * 2) % n]); };
  for (let p = 0; p < 6; p++) {
    const t = trio(p);
    const avg = t.reduce((a, k) => a + hit[k] / s, 0) / 3;
    const best = t.reduce((a, k) => Math.max(a, hit[k] / s), 0);
    console.log(`  第 ${p} 局三选一 ${t.join('/')} → 平均 ${(100 * avg).toFixed(1)}% · 最好一条 ${(100 * best).toFixed(1)}%`);
  }
  if (errs.length) console.log('errs', errs.slice(0, 2));
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });



