// 程序化音效：不依赖任何音频素材，用 WebAudio 现场合成短音。
// 小游戏导出时若没有 AudioContext，所有调用静默失败，不影响玩法。
const Sfx: any = {
    ctx: null as any,
    master: null as any,
    enabled: true,

    ensure() {
        if (this.ctx) return this.ctx;
        try {
            const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
            if (!AC) return null;
            this.ctx = new AC();
            this.master = this.ctx.createGain();
            this.master.gain.value = 0.22;
            this.master.connect(this.ctx.destination);
            return this.ctx;
        } catch (e) {
            return null;
        }
    },

    resume() {
        const c = this.ensure();
        if (c && c.state === 'suspended') {
            try { c.resume(); } catch (e) { /* 等下一次手势 */ }
        }
    },

    /** 一段音：freq→freq2 的滑音，wave 波形，dur 秒，vol 音量 */
    tone(wave: string, freq: number, freq2: number, dur: number, vol = 0.5, delay = 0) {
        if (!this.enabled) return;
        const c = this.ensure();
        if (!c || !this.master) return;
        try {
            const t0 = c.currentTime + delay;
            const osc = c.createOscillator();
            const g = c.createGain();
            osc.type = wave;
            osc.frequency.setValueAtTime(freq, t0);
            if (freq2 !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq2), t0 + dur);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.012, dur * 0.3));
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(g);
            g.connect(this.master);
            osc.start(t0);
            osc.stop(t0 + dur + 0.02);
        } catch (e) { /* 静默 */ }
    },

    play(name: string) {
        if (!this.enabled) return;
        switch (name) {
            case 'draw': this.tone('triangle', 900, 620, 0.07, 0.32); break;
            case 'hit': this.tone('square', 210, 90, 0.14, 0.4); this.tone('sawtooth', 120, 60, 0.1, 0.22); break;
            case 'heal': this.tone('sine', 520, 820, 0.16, 0.3); break;
            case 'oil': this.tone('sine', 150, 110, 0.2, 0.34); break;
            case 'round': this.tone('sine', 660, 660, 0.09, 0.26); this.tone('sine', 990, 990, 0.12, 0.22, 0.1); break;
            case 'death': this.tone('sawtooth', 320, 70, 0.4, 0.36); break;
            case 'win': this.tone('triangle', 520, 520, 0.12, 0.3); this.tone('triangle', 660, 660, 0.12, 0.3, 0.12); this.tone('triangle', 880, 880, 0.26, 0.3, 0.24); break;
            case 'deny': this.tone('square', 170, 150, 0.07, 0.26); break;
            default: break;
        }
    }
};

export default Sfx;
