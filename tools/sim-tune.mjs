// 配平候选对照：A 泼油-3 / B 纵火者重击额外耗油 / C 续灯回到+1
// 全部用 notify 钩子模拟，不改引擎；同一批种子配对比较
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
  window.__simT = async function (mode, N, off) {
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const feed2 = mode !== 'C';
    const burnExtra = mode === 'A' || mode === 'AB';
    const rebelTax = mode === 'B' || mode === 'AB';
    const out = { lord: 0, rebel: 0, traitor: 0, draw: 0, games: 0, rounds: 0, extraOil: 0, err: '' };
    for (let g = 0; g < N; g++) {
      const gi = off + g;
      const rnd = mulberry32(90001 + gi * 7919);
      const roleOrder = shuffle(FH.ROLE_ORDER.slice(), rnd);
      const chars = shuffle(ids, rnd).slice(0, 4);
      const players = chars.map((charId, i) => ({ idx: i, charId, name: 'P' + i, role: roleOrder[i], isAI: true }));
      let game = null;
      try {
        game = new Game(Object.assign({ mode: 'solo', players, oilEnabled: true, oil: 8, seed: 1000 + gi * 37, v2: true, darkExtra: true }, mode === 'L' ? {} : { feed2: feed2 }));
        // D：纵火者多 1 点体力上限；E：窃灯人少 1 点体力上限
        if (mode === 'D' || mode === 'DE') { const q = game.s.players.find(z => z.role === 'rebel'); if (q) { q.maxHp += 1; q.hp += 1; } }
        if (mode === 'E' || mode === 'DE') { const q = game.s.players.find(z => z.role === 'traitor'); if (q) { q.maxHp -= 1; q.hp -= 1; } }
        game.io = {
          request: (req) => FH.AI.decide(game, req),
          notify: (ev) => {
            if (!ev) return;
            const s = game.s;
            // A：泼油由 -2 改 -3
            if (burnExtra && ev.type === 'oil' && ev.feed === false && s.oil > 0) {
              s.oil = Math.max(0, s.oil - 1); out.extraOil += 1;
            }
            // B：纵火者单次造成 ≥2 点时，灯油再 -1
            if (rebelTax && ev.type === 'damage' && ev.amount >= 2 && ev.source != null) {
              const src = s.players[ev.source];
              if (src && src.role === 'rebel' && s.oil > 0) { s.oil = Math.max(0, s.oil - 1); out.extraOil += 1; }
            }
            // F：灯灭那一刻，活着的纵火者回 1 体力并摸 1 张（“黑暗里更凶”）
            if (mode === 'F' && ev.type === 'oilFlood') {
              const q = s.players.find(z => z.role === 'rebel' && z.alive);
              if (q) { if (q.hp < q.maxHp) q.hp += 1; game.draw(q, 1); out.extraOil += 0; out.flood = (out.flood || 0) + 1; }
            }
            // G：灯油耗尽且纵火者存活 → 纵火者直接获胜（新增一条不依赖击杀议长的胜利线）
            if (mode === 'G' && !s.winner && s.oil <= 0) {
              const q = s.players.find(z => z.role === 'rebel' && z.alive);
              if (q) { s.winner = { faction: 'rebel', text: '纵火者获胜' }; s.players.forEach(z => { z.roleRevealed = true; }); }
            }
          },
          pause: () => Promise.resolve()
        };
        // 钉住 AI 的随机：AI.decide 用 Math.random 做同权随机挑，不钉住的话每批次结果都不可复现
        const savedRandom = Math.random;
        Math.random = mulberry32(7777 + gi * 131);
        try { await game.run(); } finally { Math.random = savedRandom; }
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

  async function run(mode, label) {
    const t = { games: 0, lord: 0, rebel: 0, traitor: 0, draw: 0, rounds: 0, extraOil: 0, errs: [] };
    for (let b = 0; b < BATCHES; b++) {
      const r = await c.send('Runtime.evaluate', { expression: `window.__simT('${mode}', ${N_PER_BATCH}, ${b * N_PER_BATCH})`, awaitPromise: true, returnByValue: true, timeout: 180000 });
      const v = r.result && r.result.value;
      if (!v) { console.log(label, 'batch fail'); continue; }
      if (v.err) t.errs.push(v.err);
      Object.keys(t).forEach((k) => { if (typeof t[k] === 'number' && typeof v[k] === 'number') t[k] += v[k]; });
    }
    const pct = (n) => t.games ? (100 * n / t.games).toFixed(1) + '%' : '-';
    console.log(`[${label}] 局数 ${t.games} 平均轮数 ${(t.rounds / Math.max(1, t.games)).toFixed(1)} | 议长 ${pct(t.lord)} 纵火 ${pct(t.rebel)} 窃灯 ${pct(t.traitor)} 平 ${t.draw} | 额外耗油 ${t.extraOil}`);
    if (t.errs.length) console.log('  errs:', t.errs.slice(0, 2));
    return t;
  }

  const only = process.env.ONLY;
  const modes = [['base', '基线'], ['A', 'A 泼油-3'], ['B', 'B 纵火者重击-1油'], ['C', 'C 续灯+1'], ['L', '引擎默认(不传 feed2)'], ['D', 'D 纵火者+1体力'], ['E', 'E 窃灯人-1体力'], ['DE', 'DE 两者同开'], ['F', 'F 灯灭时纵火者+1血摸1'], ['G', 'G 灯灭且纵火者存活即胜']];
  for (const [m, label] of modes) {
    if (only && m !== only) continue;
    await run(m, label);
  }
  c.close();
}
main().catch(e => { console.error('FAIL', e); process.exit(1); });

