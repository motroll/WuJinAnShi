// @ts-nocheck
/* 灯务令：一局一条可选的局内目标，完成换一次额外航程补给。
   判定只用引擎 s.stat / s.winner / 我的身份，不从日志文本里猜。
   阈值由 tools/sim-orders.mjs（达成率）+ tools/sim-order-candidates.mjs（候选阈值打分）实测选定，
   200 局 × 4 座位 = 800 样本，目标是每条令 26%~55%（AI 不会专门去凑，真人凑得上会更高）。 */
export const ORDERS = [
    {
        id: 'pour6',
        title: '一局泼油 6 次',
        hint: '灯油是纵火者的时间：一局泼到 6 次，12 格灯就见了底。',
        test: (c) => (c.stat.pour || 0) >= 6,
        prog: (c) => `${Math.min(6, c.stat.pour || 0)}/6`
    },
    {
        id: 'feed6',
        title: '一局续灯 6 次',
        hint: '守灯的人靠续灯拖时间，续够 6 次这盏灯就撑住了。',
        test: (c) => (c.stat.feed || 0) >= 6,
        prog: (c) => `${Math.min(6, c.stat.feed || 0)}/6`
    },
    {
        id: 'vow6',
        title: '一局鸣灯兑现 6 次',
        hint: '把鸣灯当主武器用：宣告、打到，六次兑现。',
        test: (c) => (c.stat.vowHit || 0) >= 6,
        prog: (c) => `兑现 ${Math.min(6, c.stat.vowHit || 0)}/6`
    },
    {
        id: 'nobody3',
        title: '前三轮无人阵亡',
        hint: '开局先活下来：把第 1~3 轮撑过去，再谈胜负。',
        // 语义是“第 1~3 轮没人倒下”：所以第 4 轮才有人死也算过，但第 1 轮就判定会白送
        // ——加 round/over 守卫，第 4 轮以前不算达成（实测真踩过：开局第一帧就弹“已达成”）
        test: (c) => (!c.stat.firstDeathRound || c.stat.firstDeathRound >= 4)
            && ((c.round || 0) >= 4 || !!c.over),
        prog: (c) => (c.stat.firstDeathRound ? `第 ${c.stat.firstDeathRound} 轮已有人阵亡` : `撑过 ${Math.min(3, c.round || 0)}/3 轮`)
    },
    {
        id: 'darkwin',
        title: '以纵火者赢下熄灯胜',
        hint: '赌身份的令：拿不到纵火者就换一条，别硬赌。',
        test: (c) => c.won && c.role === 'rebel' && (c.stat.darkRound || 0) > 0,
        prog: (c) => (c.role === 'rebel' ? (c.stat.darkRound ? `灯灭于第 ${c.stat.darkRound} 轮` : '灯没灭') : '本局你不是纵火者')
    },
    {
        id: 'guardwin',
        title: '以议长阵营获胜',
        hint: '议长与议员同阵营，守住灯就算。',
        test: (c) => c.won && (c.role === 'lord' || c.role === 'loyal'),
        prog: (c) => (c.role === 'lord' || c.role === 'loyal' ? (c.won ? '已守住' : '没守住') : '本局你不是议长阵营')
    }
];

/** 老存档里的 id（阈值改过一次，id 跟着改）→ 新 id，保证 wj_order 不会因为改名失效 */
const LEGACY = { pour3: 'pour6', feed3: 'feed6', vowclean: 'vow6', nobody: 'nobody3' };

export function orderById(id) {
    const key = LEGACY[id] || id;
    return ORDERS.filter((o) => o.id === key)[0] || null;
}

/** 按局数轮换，保证同一存档在开局页看到的永远是同一批三条，不会刷新一次换一批 */
export function pick3(plays) {
    const n = ORDERS.length;
    const start = Math.abs(Math.floor(plays)) % n;
    return [0, 1, 2].map((k) => ORDERS[(start + k * 2) % n]);
}

/** 换一条：只在开局页给出的那三条里轮换，不额外开一个“随便挑”的后门 */
export function nextOf(curId, plays) {
    const trio = pick3(plays).map((o) => o.id);
    const key = LEGACY[curId] || curId;
    const i = trio.indexOf(key);
    if (i < 0) return trio[0];
    return trio[(i + 1) % trio.length];
}
