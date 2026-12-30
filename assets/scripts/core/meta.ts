// @ts-nocheck
/* 局外余烬祝福：BOSS 掉落的“灯芯”，下一局体力上限 +1 */
const KEY = 'fh_ember_v1';

function blank() {
    return { solo: 0, local: [0, 0, 0, 0] };
}

export const EmberMeta = {
    data: blank(),

    load() {
        let raw = null;
        try {
            if (typeof localStorage !== 'undefined') raw = localStorage.getItem(KEY);
        } catch (e) { raw = null; }
        if (!raw) { this.data = blank(); return; }
        try {
            const p = JSON.parse(raw);
            this.data = {
                solo: p && p.solo ? 1 : 0,
                local: [0, 1, 2, 3].map(i => p && p.local && p.local[i] ? 1 : 0)
            };
        } catch (e) { this.data = blank(); }
    },

    save() {
        try {
            if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(this.data));
        } catch (e) { /* file:// 或隐私模式不可写，本次会话仍生效 */ }
    },

    pending(kind: string, idx: number) {
        if (kind === 'solo') return this.data.solo ? 1 : 0;
        const i = Math.max(0, Math.min(3, Number(idx) || 0));
        return this.data.local[i] ? 1 : 0;
    },

    grant(kind: string, idx: number) {
        if (kind === 'solo') this.data.solo = 1;
        else this.data.local[Math.max(0, Math.min(3, Number(idx) || 0))] = 1;
        this.save();
    },

    consume(kind: string, idx: number) {
        if (!this.pending(kind, idx)) return 0;
        if (kind === 'solo') this.data.solo = 0;
        else this.data.local[Math.max(0, Math.min(3, Number(idx) || 0))] = 0;
        this.save();
        return 1;
    }
};
EmberMeta.load();
