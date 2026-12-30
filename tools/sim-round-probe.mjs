// s.round 语义探针：结算时 round 到底是几、firstDeathRound 是什么
const HOST = 'http://127.0.0.1:9222';
const URL_GAME = 'http://127.0.0.1:8899/index.html?v=' + Date.now();
const N = Number(process.env.N || 50);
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
const list = await targets();
const page = list.find(t => t.type === 'page');
const c = await connect(page.webSocketDebuggerUrl);
await c.send('Page.enable'); await c.send('Runtime.enable');
await c.send('Page.navigate', { url: URL_GAME });
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const r = await c.send('Runtime.evaluate', { expression: `(() => { if (!(window.__fh && window.__wjGame)) return false; if (!window.__wjGame.game) { window.__wjGame.mode='solo'; window.__wjGame.selectedChar=Object.keys(window.__fh.CHARACTERS)[0]; window.__wjGame.startGame(); } return !!window.__wjGame.game; })()`, returnByValue: true });
  if (r.result && r.result.value) break;
}
const install = `
window.__simRound = async function (N, off) {
  const FH = window.__fh;
  const Game = window.__wjGame.game.constructor;
  const ids = Object.keys(FH.CHARACTERS);
  const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
  const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const rounds = {}, deathR = {}, rows = [];
  let games = 0; counters = { round4: 0, death0: 0, both: 0 };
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
      const saved = Math.random; Math.random = mulberry32(7777 + gi * 131);
      try { await game.run(); } finally { Math.random = saved; }
    } catch (e) { rows.push('ERR ' + e.message); }
    if (!game) continue;
    games++;
    const r = game.s.round; rounds[r] = (rounds[r] || 0) + 1;
    const d = game.s.stat.firstDeathRound || 0; deathR[d] = (deathR[d] || 0) + 1;
    if (r >= 4) counters.round4++;
    if (!d) counters.death0++;
    if (r >= 4 && !d) counters.both++;
    if (g < 6) rows.push('round=' + r + ' death=' + d + ' winner=' + (game.s.winner ? game.s.winner.faction : 'draw'));
  }
  return { rounds, deathR, games, rows, counters };
};`;
await c.send('Runtime.evaluate', { expression: install, returnByValue: true });
const raw = await c.send('Runtime.evaluate', { expression: `window.__simRound(${N}, 0)`, awaitPromise: true, returnByValue: true, timeout: 300000 });
if (raw.exceptionDetails) console.log('EXC', JSON.stringify(raw.exceptionDetails).slice(0, 400));
const v = (raw.result || {}).value; if (!v) { console.log('RAW', JSON.stringify(raw).slice(0, 300)); process.exit(1); }
console.log('games', v.games);
console.log('round 分布', JSON.stringify(v.rounds));
console.log('firstDeathRound 分布', JSON.stringify(v.deathR));
console.log('counters', JSON.stringify(v.counters));
console.log(v.rows.join('\n'));
c.close();


