// @ts-nocheck
/* 局外成长 · 航程：每打满 3 局给一次补给，二选一——解锁一张被扣下的装备牌，或换一次余烬祝福。
   设计依据（见 README「卡池大小实验」）：精简池必须保留防具，所以被扣下的三张是
   闸刀（进攻）/ 蒸汽弩（射程）/ 铁壳驳船（位移），按“先让击杀更快、再拉远、最后加位移”的顺序放出来。 */
import { FH } from './data';
import { EmberMeta } from './meta';

const K_PLAY = 'wj_plays';
const K_UNLOCK = 'wj_unlock';
const K_CLAIM = 'wj_claims';
const K_BONUS = 'wj_bonus';
const K_ORDER = 'wj_order';
const K_TUTOR = 'wj_tutor';
const K_TIPS = 'wj_tips';
const K_SWAP = 'wj_swap';
const STEP = 3;
const LADDER = ['guillotine', 'steambow', 'barge'];

function readNum(k) {
    try {
        const v = Number(localStorage.getItem(k) || 0);
        return isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
}
function readList(k) {
    try {
        const raw = localStorage.getItem(k);
        const a = raw ? JSON.parse(raw) : null;
        return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
}
function write(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* 隐私模式不可写：本次会话仍按内存走 */ }
}

export const Progress = {
    plays(): number { return readNum(K_PLAY); },
    addPlay() { write(K_PLAY, String(this.plays() + 1)); },

    step(): number { return STEP; },
    ladder(): string[] { return LADDER.slice(); },
    unlocked(): string[] { return readList(K_UNLOCK).filter((k) => LADDER.indexOf(k) >= 0); },
    claims(): number { return readNum(K_CLAIM); },
    /** 灯务令换来的额外补给次数，直接加到里程碑上，所以第 3 局之前完成也立刻能领 */
    bonus(): number { return readNum(K_BONUS); },
    milestone(): number { return Math.floor(this.plays() / STEP) + this.bonus(); },

    grantBonus() { write(K_BONUS, String(this.bonus() + 1)); },

    order(): string | null {
        try {
            const raw = localStorage.getItem(K_ORDER);
            return raw || null;
        } catch (e) { return null; }
    },
    setOrder(id: string) { write(K_ORDER, id); },
    clearOrder() { try { localStorage.removeItem(K_ORDER); } catch (e) { /* noop */ } },

    /** 换令：每局只给一次，按“第几局”记账，打完一局自动恢复 */
    swapAt(): number { return readNum(K_SWAP); },
    canSwap(): boolean { return this.swapAt() !== this.plays(); },
    markSwap() { write(K_SWAP, String(this.plays())); },

    /** 首局教学是否已走过（跳过也算走过，不再二次打扰） */
    tutorDone(): boolean {
        try { return localStorage.getItem(K_TUTOR) === '1'; } catch (e) { return false; }
    },
    setTutorDone() { write(K_TUTOR, '1'); },

    /** 一次性机制说明（鸣灯 / 低语）：每个机制只讲一次，之后只留弹窗里的单行脚注 */
    tipDone(key: string): boolean { return readList(K_TIPS).indexOf(key) >= 0; },
    setTipDone(key: string) {
        const seen = readList(K_TIPS);
        if (seen.indexOf(key) < 0) { seen.push(key); write(K_TIPS, JSON.stringify(seen)); }
    },

    /** 已到里程碑但还没领：返回这次补给的可选项 */
    offer() {
        const due = this.milestone() - this.claims();
        if (due <= 0) return null;
        const got = this.unlocked();
        const card = LADDER.filter((k) => got.indexOf(k) < 0)[0] || null;
        const left = LADDER.filter((k) => got.indexOf(k) < 0).length;
        return { card, left, playsToNext: STEP - (this.plays() % STEP) };
    },

    claimCard() {
        const o = this.offer();
        if (!o || !o.card) return null;
        const got = this.unlocked();
        got.push(o.card);
        write(K_UNLOCK, JSON.stringify(got));
        write(K_CLAIM, String(this.claims() + 1));
        return o.card;
    },

    claimBlessing() {
        if (!this.offer()) return false;
        EmberMeta.grant('solo', 0);
        write(K_CLAIM, String(this.claims() + 1));
        return true;
    },

    allUnlocked(): boolean { return this.unlocked().length >= LADDER.length; },

    /** 精简档牌堆 = 起步池 + 已解锁的牌 */
    deckKeys(): string[] {
        const base = (FH.STARTER_KEYS as string[]).slice();
        this.unlocked().forEach((k) => { if (base.indexOf(k) < 0) base.push(k); });
        return base;
    },

    reset() {
        write(K_PLAY, '0'); write(K_UNLOCK, '[]'); write(K_CLAIM, '0');
        write(K_BONUS, '0');
        try { localStorage.removeItem(K_ORDER); } catch (e) { /* noop */ }
        try { localStorage.removeItem(K_TUTOR); } catch (e) { /* noop */ }
        try { localStorage.removeItem(K_TIPS); } catch (e) { /* noop */ }
        try { localStorage.removeItem(K_SWAP); } catch (e) { /* noop */ }
    }
};
