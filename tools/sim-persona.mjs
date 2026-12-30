// 对手风格对照：混合人格（鸦影激进 / 铁面稳健 / 渡客赌徒）vs 全员均衡，同种子
// 用法：$env:N='200'; node tools/sim-persona.mjs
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

  // 可选：临时调人格系数做对照（不改源码、不重建）
  // 用法：$env:PF='{"fierce":{"atk":1.12}}'; node tools/sim-persona.mjs
  if (process.env.PF) {
    const r = await c.send('Runtime.evaluate', { expression: `(()=>{const P=window.__fh.AI.PERSONAS; const ov=${process.env.PF}; Object.keys(ov).forEach(k=>Object.assign(P[k], ov[k])); return JSON.stringify(P); })()`, returnByValue: true });
    console.log('PF override:', r.result && r.result.value);
  }

  const install = `
  window.__simPersona = async function (N, off, personaBySeat) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const out = { lord: 0, rebel: 0, traitor: 0, draw: 0, games: 0, rounds: 0, noDeath: 0, firstDeath: 0, dev: 0 };
    const per = {}; // 风格 -> 出牌 / 打击牌 / 局数
    for (let g = 0; g < N; g++) {
      const gi = off + g;
      const rnd = mulberry32(90001 + gi * 7919);
      const roleOrder = shuffle(FH.ROLE_ORDER.slice(), rnd);
      const chars = shuffle(ids, rnd).slice(0, 4);
      const players = chars.map((charId, i) => ({ idx: i, charId, name: 'P' + i, role: roleOrder[i], isAI: true, persona: personaBySeat[i] }));
      let game = null;
      try {
        game = new Game({ mode: 'solo', players, oilEnabled: true, oil: 8, seed: 1000 + gi * 37, v2: true, darkExtra: true, deckKeys: FH.STARTER_KEYS });
        const cnt = {};
        const orig = game.useCard.bind(game);
        game.useCard = function (p, card, t) {
          const key = p.persona || 'balanced';
          cnt[key] = cnt[key] || { cards: 0, strikes: 0, names: 0 };
          cnt[key].cards += 1;
          if (card.key === 'strike') cnt[key].strikes += 1;
          return orig(p, card, t);
        };
        game.s.players.forEach((p) => { out.dev = out.dev; });
        game.io = { request: (req) => FH.AI.decide(game, req), notify: () => {}, pause: () => Promise.resolve() };
        const saved = Math.random; Math.random = mulberry32(7777 + gi * 131);
        try { await game.run(); } finally { Math.random = saved; }
        Object.keys(cnt).forEach((k) => {
          if (!per[k]) per[k] = { cards: 0, strikes: 0, names: 0 };
          per[k].cards += cnt[k].cards; per[k].strikes += cnt[k].strikes; per[k].names += 1;
        });
      } catch (e) { }
      if (!game) continue;
      const w = game.s.winner ? game.s.winner.faction : 'draw';
      out[w] = (out[w] || 0) + 1;
      out.games++;
      out.rounds += game.s.round;
      if (!game.s.stat.firstDeathRound) { out.noDeath++; out.firstDeath += game.s.round; }
      else out.firstDeath += game.s.stat.firstDeathRound;
    }
    return { out, per };
  };
  true;`;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  async function arm(label, personaBySeat) {
    const acc = { lord: 0, rebel: 0, traitor: 0, draw: 0, games: 0, rounds: 0, noDeath: 0, firstDeath: 0 };
    const per = {};
    for (let off = 0; off < N; off += BATCH) {
      const r = await c.send('Runtime.evaluate', { expression: `window.__simPersona(${Math.min(BATCH, N - off)}, ${off}, ${JSON.stringify(personaBySeat)})`, awaitPromise: true, returnByValue: true, timeout: 300000 });
      const v = r.result && r.result.value;
      if (!v) { console.log('batch fail', off); continue; }
      Object.keys(acc).forEach((k) => acc[k] += (v.out[k] || 0));
      Object.keys(v.per).forEach((k) => { per[k] = per[k] || { cards: 0, strikes: 0, names: 0 }; per[k].cards += v.per[k].cards; per[k].strikes += v.per[k].strikes; per[k].names += v.per[k].names; });
    }
    const g = Math.max(1, acc.games);
    const pct = (n) => (100 * n / g).toFixed(1) + '%';
    console.log(`[${label}] 局数 ${acc.games} · 平均 ${(acc.rounds / g).toFixed(1)} 轮 · 首杀轮均值 ${(acc.firstDeath / g).toFixed(1)} · 无人阵亡 ${pct(acc.noDeath)} | 议长 ${pct(acc.lord)} 纵火 ${pct(acc.rebel)} 窃灯 ${pct(acc.traitor)} 平 ${acc.draw}`);
    Object.keys(per).sort().forEach((k) => console.log(`    ${k.padEnd(9)} 出牌/局 ${(per[k].cards / g).toFixed(1)} · 其中击牌 ${(per[k].strikes / g).toFixed(1)} · 座位局 ${per[k].names}`));
    return acc;
  }

  await arm('全员均衡', ['balanced', 'balanced', 'balanced', 'balanced']);
  await arm('混合人格', ['fierce', 'steady', 'gambler', 'balanced']);
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });
