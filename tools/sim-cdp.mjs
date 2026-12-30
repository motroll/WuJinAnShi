// 无头跑 AI 对局，统计议长阵营胜率
const HOST = 'http://127.0.0.1:9222';
const URL_GAME = 'http://127.0.0.1:8899/index.html?v=' + Date.now();
const N_PER_BATCH = 40;
const BATCHES = Number(process.env.BATCHES || 5);

async function targets() {
  const r = await fetch(HOST + '/json/list');
  return r.json();
}

function connect(wsUrl) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pend = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const { resolve, reject } = pend.get(m.id);
        pend.delete(m.id);
        if (m.error) reject(new Error(JSON.stringify(m.error)));
        else resolve(m.result);
      }
    });
    ws.addEventListener('open', () => res({
      send(method, params) {
        return new Promise((resolve, reject) => {
          const mid = ++id;
          pend.set(mid, { resolve, reject });
          ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
        });
      },
      close() { ws.close(); }
    }));
    ws.addEventListener('error', rej);
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  const list = await targets();
  let page = list.find(t => t.type === 'page');
  if (!page) throw new Error('no page target');
  const c = await connect(page.webSocketDebuggerUrl);
  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: URL_GAME });

  // 等待引擎与 __fh 挂上，并起一局以便拿到 Game 类
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await c.send('Runtime.evaluate', {
      expression: `(() => {
        if (!(window.__fh && window.__wjGame)) return false;
        if (!window.__wjGame.game) {
          window.__wjGame.mode = 'solo';
          window.__wjGame.selectedChar = Object.keys(window.__fh.CHARACTERS)[0];
          window.__wjGame.startGame();
        }
        return !!window.__wjGame.game;
      })()`,
      returnByValue: true
    });
    if (r.result && r.result.value) { ready = true; break; }
  }
  if (!ready) {
    const r = await c.send('Runtime.evaluate', { expression: 'document.body.innerText.slice(0,300)', returnByValue: true });
    throw new Error('page not ready: ' + JSON.stringify(r.result && r.result.value));
  }

  // 注入模拟函数
  const install = `
  window.__sim = async function (v2, N, off, dark, feed2) {
    off = off || 0;
    const FH = window.__fh;
    const Game = window.__wjGame.game.constructor;
    const ids = Object.keys(FH.CHARACTERS);
    const shuffle = (a, rnd) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
    const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const out = { lord: 0, rebel: 0, traitor: 0, draw: 0, games: 0, rounds: 0, invalid: 0, oilZero: 0, err: '' };
    for (let g = 0; g < N; g++) {
      const gi = off + g;
      const rnd = mulberry32(90001 + gi * 7919);
      const roleOrder = shuffle(FH.ROLE_ORDER.slice(), rnd);
      const chars = shuffle(ids, rnd).slice(0, 4);
      const players = chars.map((charId, i) => ({ idx: i, charId, name: 'P' + i, role: roleOrder[i], isAI: true }));
      let game = null;
      try {
        game = new Game({ mode: 'solo', players, oilEnabled: true, oil: 8, seed: 1000 + gi * 37, v2: v2, darkExtra: dark !== false, feed2: feed2 === true });
        game.io = { request: (req) => FH.AI.decide(game, req), notify: () => {}, pause: () => Promise.resolve() };
        await game.run();
      } catch (e) {
        out.err = String(e && e.message || e);
      }
      if (!game) continue;
      if (game.s.invalidCount) out.invalid += game.s.invalidCount;
      if (game.s.oil <= 0) out.oilZero++;
      const w = game.s.winner ? game.s.winner.faction : 'draw';
      out[w] = (out[w] || 0) + 1;
      out.games++;
      out.rounds += game.s.round;
    }
    return out;
  };
  true;
  `;
  await c.send('Runtime.evaluate', { expression: install, returnByValue: true });

  async function runSet(v2, label, dark, feed2) {
    const total = { games: 0, lord: 0, rebel: 0, traitor: 0, draw: 0, rounds: 0, invalid: 0, oilZero: 0, errs: [] };
    for (let b = 0; b < BATCHES; b++) {
      const r = await c.send('Runtime.evaluate', {
        expression: `window.__sim(${v2}, ${N_PER_BATCH}, ${b * N_PER_BATCH}, ${dark}, ${feed2})`,
        awaitPromise: true, returnByValue: true, timeout: 120000
      });
      const v = r.result && r.result.value;
      if (process.env.DBG) console.log('DBG', JSON.stringify(r).slice(0, 600));
      if (!v) { console.log(label, 'batch fail', JSON.stringify(r).slice(0, 300)); continue; }
      if (v.err) total.errs.push(v.err);
      total.games += v.games; total.lord += v.lord; total.rebel += v.rebel;
      total.traitor += v.traitor; total.draw += v.draw; total.rounds += v.rounds;
      total.invalid += v.invalid; total.oilZero += v.oilZero;
    }
    const lordSide = total.lord;
    const pct = (n) => total.games ? (100 * n / total.games).toFixed(1) + '%' : '-';
    console.log(`\n[${label}] 局数 ${total.games}  平均轮数 ${(total.rounds / Math.max(1, total.games)).toFixed(1)}`);
    console.log(`  议长阵营 ${total.lord} (${pct(total.lord)})  纵火者 ${total.rebel} (${pct(total.rebel)})  窃灯人 ${total.traitor} (${pct(total.traitor)})  平局 ${total.draw}`);
    console.log(`  灯油耗尽局数 ${total.oilZero}  非法操作 ${total.invalid}`);
    if (total.errs.length) console.log('  错误样例:', total.errs.slice(0, 2));
    return total;
  }

  const off = await runSet(false, 'v2=off 旧规则', true, false);
  const on = await runSet(true, 'A 现版：泼-2摸1 / 续+1摸1 / 议长灯灭额外-1', true, false);
  const on2 = await runSet(true, 'B 仅灰潮（无额外-1）', false, false);
  const on3 = await runSet(true, 'C 续灯+2摸1 + 议长灯灭额外-1', true, true);
  const on4 = await runSet(true, 'D 续灯+2摸1 无额外-1', false, true);
  c.close();
}

main().catch(e => { console.error('FAIL', e); process.exit(1); });


