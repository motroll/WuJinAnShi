// 余烬回写对主局平衡的影响：在模拟里给“死亡”注入灯油，观察议长阵营胜率漂移
const HOST = 'http://127.0.0.1:9222';
const URL_GAME = 'http://127.0.0.1:8899/index.html?v=' + Date.now();
const N_PER_BATCH = 40;
const BATCHES = Number(process.env.BATCHES || 5);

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
  window.__simE = async function (bonus, everyDeath, N, off) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const out = { lord: 0, rebel: 0, traitor: 0, draw: 0, games: 0, rounds: 0, oilGiven: 0, err: '' };
    for (let g = 0; g < N; g++) {
      const gi = off + g;
      const rnd = mulberry32(90001 + gi * 7919);
      const roleOrder = shuffle(FH.ROLE_ORDER.slice(), rnd);
      const chars = shuffle(ids, rnd).slice(0, 4);
      const players = chars.map((charId, i) => ({ idx: i, charId, name: 'P' + i, role: roleOrder[i], isAI: true }));
      let game = null;
      try {
        game = new Game({ mode: 'solo', players, oilEnabled: true, oil: 8, seed: 1000 + gi * 37, v2: true, darkExtra: true, feed2: true });
        game.io = {
          request: (req) => FH.AI.decide(game, req),
          notify: (ev) => {
            if (bonus > 0 && ev && ev.type === 'death' && (everyDeath || ev.first)) {
              const before = game.s.oil;
              game.s.oil = Math.min(game.s.oilMax, game.s.oil + bonus);
              out.oilGiven += game.s.oil - before;
            }
          },
          pause: () => Promise.resolve()
        };
        await game.run();
      } catch (e) { out.err = String(e && e.message || e); }
      if (!game) continue;
      const w = game.s.winner ? game.s.winner.faction : 'draw';
      out[w] = (out[w] || 0) + 1;
      out.games++;
      out.rounds += game.s.round;
    }
    return out;
  };
  true;`;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  async function run(bonus, every, label) {
    const t = { games: 0, lord: 0, rebel: 0, traitor: 0, draw: 0, rounds: 0, oilGiven: 0, errs: [] };
    for (let b = 0; b < BATCHES; b++) {
      const r = await c.send('Runtime.evaluate', { expression: `window.__simE(${bonus}, ${every}, ${N_PER_BATCH}, ${b * N_PER_BATCH})`, awaitPromise: true, returnByValue: true, timeout: 180000 });
      const v = r.result && r.result.value;
      if (!v) { console.log(label, 'batch fail'); continue; }
      if (v.err) t.errs.push(v.err);
      Object.keys(t).forEach((k) => { if (typeof t[k] === 'number' && typeof v[k] === 'number') t[k] += v[k]; });
    }
    const pct = (n) => t.games ? (100 * n / t.games).toFixed(1) + '%' : '-';
    console.log(`[${label}] 局数 ${t.games} 平均轮数 ${(t.rounds / Math.max(1, t.games)).toFixed(1)} | 议长 ${pct(t.lord)} 纵火 ${pct(t.rebel)} 窃灯 ${pct(t.traitor)} 平 ${t.draw} | 补油合计 ${t.oilGiven}`);
    if (t.errs.length) console.log('  errs:', t.errs.slice(0, 2));
    return t;
  }

  if (process.env.ONLY === 'base') {
    await run(0, false, `基线 x${BATCHES * N_PER_BATCH} 局`);
    c.close();
    return;
  }
  await run(0, false, '基线（无余烬回写）');
  await run(2, false, '+2 首死一次性');
  await run(4, false, '+4 首死一次性（上限估）');
  await run(2, true, '+2 每次死亡');
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });
