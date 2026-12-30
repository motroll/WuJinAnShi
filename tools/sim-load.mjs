// 减法实验：首局小卡池 vs 全池，测胜率 + 前 3 轮信息量
// 用法：$env:BATCHES='5'; $env:ONLY='S'; node tools/sim-load.mjs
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

// 卡池定义
const MID = ['strike', 'block', 'heal', 'probe', 'dismantle', 'duel', 'seize', 'supply', 'surge', 'ember', 'blackout', 'crowbar', 'harpoon', 'skiff', 'fogcloak'];
const POOLS = {
  L: null, // 全池 20 种 / 75 张
  M: MID, // 中池 15 种（去掉 5 张带“锁定”的装备）
  S: ['strike', 'block', 'heal', 'probe', 'dismantle', 'duel', 'seize'], // 瘦池 7 种
  S2: { keys: MID, oil: 7 }, // 中池 + 灯油起始 7（给纵火者一点压力补偿）
  S3: { keys: MID, oil: 6 },
  S4: { keys: MID, oil: 7, feed1: true }, // 中池 + 灯油 7 + 续灯 +1
  S5: MID.concat(['ironvest', 'whalebone']), // 中池 + 两件防具（保留护甲，去掉进攻/位移装）
  S6: MID.concat(['ironvest']), // 中池 + 铁皮护胸
};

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
  window.__simLoad = async function (deckKeys, N, off, spec) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const out = { lord: 0, rebel: 0, traitor: 0, draw: 0, games: 0, rounds: 0, keys3: 0, ev3: 0, deckSize: 0, cards3: 0, err: '' };
    for (let g = 0; g < N; g++) {
      const gi = off + g;
      const rnd = mulberry32(90001 + gi * 7919);
      const roleOrder = shuffle(FH.ROLE_ORDER.slice(), rnd);
      const chars = shuffle(ids, rnd).slice(0, 4);
      const players = chars.map((charId, i) => ({ idx: i, charId, name: 'P' + i, role: roleOrder[i], isAI: true }));
      const seenKeys = new Set(); const seenEv = new Set(); let cards3 = 0;
      let game = null;
      try {
        const cfg = { mode: 'solo', players, oilEnabled: true, oil: (spec && spec.oil) || 8, seed: 1000 + gi * 37, v2: true, darkExtra: true };
        if (spec && spec.feed1) cfg.feed2 = false;
        if (deckKeys) cfg.deckKeys = deckKeys;
        game = new Game(cfg);
        out.deckSize += game.s.deck.length;
        const origUse = game.useCard.bind(game);
        game.useCard = function (p, card, t) {
          if (game.s.round <= 3) { seenKeys.add(card.key); cards3 += 1; }
          return origUse(p, card, t);
        };
        game.io = {
          request: (req) => FH.AI.decide(game, req),
          notify: (ev) => { if (ev && ev.type && game.s.round <= 3) seenEv.add(ev.type); },
          pause: () => Promise.resolve()
        };
        const savedRandom = Math.random;
        Math.random = mulberry32(7777 + gi * 131);
        try { await game.run(); } finally { Math.random = savedRandom; }
      } catch (e) { out.err = String(e && e.message || e); }
      if (!game) continue;
      const w = game.s.winner ? game.s.winner.faction : 'draw';
      out[w] = (out[w] || 0) + 1;
      out.games++;
      out.rounds += game.s.round;
      out.keys3 += seenKeys.size;
      out.ev3 += seenEv.size;
      out.cards3 += cards3;
    }
    return out;
  };
  true;`;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  async function run(mode, label) {
    const t = { games: 0, lord: 0, rebel: 0, traitor: 0, draw: 0, rounds: 0, keys3: 0, ev3: 0, deckSize: 0, cards3: 0, errs: [] };
    const pool = POOLS[mode];
    const spec = pool && !Array.isArray(pool) ? pool : null;
    const keys = Array.isArray(pool) ? pool : (pool ? pool.keys : null);
    const arg = keys ? JSON.stringify(keys) : 'null';
    const specArg = JSON.stringify(spec || {});
    for (let b = 0; b < BATCHES; b++) {
      const r = await c.send('Runtime.evaluate', { expression: `window.__simLoad(${arg}, ${N_PER_BATCH}, ${b * N_PER_BATCH}, ${specArg})`, awaitPromise: true, returnByValue: true, timeout: 180000 });
      const v = r.result && r.result.value;
      if (!v) { console.log(label, 'batch fail'); continue; }
      if (v.err) t.errs.push(v.err);
      Object.keys(t).forEach((k) => { if (typeof t[k] === 'number' && typeof v[k] === 'number') t[k] += v[k]; });
    }
    const g = Math.max(1, t.games);
    const pct = (n) => (100 * n / g).toFixed(1) + '%';
    console.log(`[${label}] 牌堆 ${(t.deckSize / g).toFixed(0)} 张 · 局数 ${t.games} · 平均 ${(t.rounds / g).toFixed(1)} 轮 | 议长 ${pct(t.lord)} 纵火 ${pct(t.rebel)} 窃灯 ${pct(t.traitor)} 平 ${t.draw} | 前3轮：出牌 ${(t.cards3 / g).toFixed(1)} 张 / 牌种 ${(t.keys3 / g).toFixed(1)} / 事件类型 ${(t.ev3 / g).toFixed(1)}`);
    if (t.errs.length) console.log('  errs:', t.errs.slice(0, 2));
    return t;
  }

  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const modes = [['L', '全池 20 种'], ['M', '中池 15 种'], ['S', '瘦池 7 种'], ['S2', '中池+灯油7'], ['S3', '中池+灯油6'], ['S4', '中池+灯油7+续灯1'], ['S5', '中池+双防具 17 种'], ['S6', '中池+铁皮 16 种']];
  for (const [m, label] of modes) {
    if (only.length && only.indexOf(m) < 0) continue;
    await run(m, label);
  }
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });

