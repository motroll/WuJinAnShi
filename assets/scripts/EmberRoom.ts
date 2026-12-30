// @ts-nocheck
/* 《雾港·暗潮》 Cocos 版 · 余烬暗室塔防 */
import { BlockInputEvents, Graphics, Node, Sprite, SpriteFrame, UITransform, Vec3 } from 'cc';
import { FH } from './core/data';
import { EmberMeta } from './core/meta';
import { T } from './core/uitheme';
import { button, clearNode, color, label, loadFrame, panel, setPos, spriteNode, uiNode } from './UIKit';

const PATH = [
    { x: -70, y: 350 }, { x: 120, y: 350 }, { x: 120, y: 150 },
    { x: 330, y: 150 }, { x: 330, y: 500 }, { x: 560, y: 500 },
    { x: 560, y: 220 }, { x: 720, y: 220 }, { x: 720, y: 360 },
    { x: 790, y: 360 }
];
const CORE = { x: 748, y: 360 };
const SLOTS = [
    { x: 225, y: 245 }, { x: 225, y: 440 }, { x: 455, y: 400 }, { x: 455, y: 280 },
    { x: 650, y: 300 }, { x: 650, y: 455 }, { x: 320, y: 610 }, { x: 760, y: 125 }
];

const STAGES = [
    { key: 'rats', name: '第一层 · 鼠穴', title: '雾鼠群', desc: '鼠群从潮口涌进来。先把第一盏灯架在弯道上。', brief: '守住灯芯，别让鼠群摸到它。' },
    { key: 'drowned', name: '第二层 · 沉船舱', title: '溺亡水手', desc: '泡胀的水手拖着缆绳，皮厚，走得不快。', brief: '火盆的溅射，专治这种挤在一起的怪。' },
    { key: 'boss', name: '第三层 · 暗室深处', title: '灰潮之喉', desc: '墙里的喉口在呼吸。它会不断吐出新的鼠群。', brief: '先清小怪，再用灯阵把喉口烧穿。' }
];

const TOWERS = [
    { id: 'lamp', name: '灯台', glyph: '灯', cost: 3, range: 140, dmg: 2.4, interval: .55, color: T.accentSoft, desc: '单体持续灼烧，优先打最靠近灯芯的怪。' },
    { id: 'brazier', name: '火盆', glyph: '火', cost: 4, range: 120, dmg: 1.5, interval: .95, splash: 54, color: '#ef9361', desc: '落点溅射，怪越多越划算。' },
    { id: 'bell', name: '雾钟', glyph: '雾', cost: 4, range: 150, dmg: .6, interval: 1.0, slow: .45, slowTime: 1.5, color: '#9fd3e6', desc: '敲响雾钟，范围内全部减速并受少量伤害。' }
];

const MONSTERS = {
    rat: { type: 'rat', name: '雾鼠', glyph: '鼠', hp: 4.2, speed: 108, leak: 1, bounty: 1, r: 12 },
    drowned: { type: 'drowned', name: '溺亡水手', glyph: '溺', hp: 13, speed: 76, leak: 2, bounty: 2, r: 17, armor: 1 },
    boss: { type: 'boss', name: '灰潮之喉', glyph: '喉', hp: 180, speed: 52, leak: 5, bounty: 15, r: 38, boss: true }
};

const CORE_MAX = 12;
const START_EMBER = 8;
const CAST_COST = 3;
const CAST_CD = 10;

const segs = [];
let pathTotal = 0;
for (let i = 1; i < PATH.length; i++) {
    const a = PATH[i - 1], b = PATH[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segs.push({ a, b, len, start: pathTotal });
    pathTotal += len;
}

function posAt(dist) {
    const d = Math.max(0, Math.min(pathTotal, dist));
    for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (d <= s.start + s.len) {
            const t = s.len ? (d - s.start) / s.len : 0;
            return { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
        }
    }
    return { x: PATH[PATH.length - 1].x, y: PATH[PATH.length - 1].y };
}

function stagePlan(stage) {
    const q = [];
    const add = (type, n, at, gap) => {
        for (let i = 0; i < n; i++) q.push({ type, at: at + i * gap });
    };
    if (stage === 0) add('rat', 8, 0, .62);
    else if (stage === 1) {
        add('drowned', 6, 0, 1.05);
        add('rat', 4, .45, 1.1);
    } else {
        add('rat', 4, 0, .7);
        add('boss', 1, 2.2, 0);
    }
    return q.sort((a, b) => a.at - b.at);
}

function towerDef(t) {
    return TOWERS.find(x => x.id === t.id) || TOWERS[0];
}

function newBattle(opts) {
    const b = {
        opts: opts || {},
        seat: opts && opts.seat != null ? opts.seat : 0,
        kind: opts && opts.kind ? opts.kind : 'solo',
        name: opts && opts.name ? opts.name : '你',
        char: opts && opts.char ? opts.char : null,
        coreHp: CORE_MAX, coreMax: CORE_MAX,
        ember: START_EMBER,
        stage: 0,
        waveActive: false,
        stageCleared: false,
        waveTime: 0,
        clock: 0,
        spawned: 0,
        kills: 0,
        leaked: 0,
        bossTimer: 6,
        castCd: 0,
        speed: 1,
        paused: false,
        selectedSlot: null,
        towers: Array(SLOTS.length).fill(null),
        monsters: [],
        projectiles: [],
        effects: [],
        queue: [],
        nextId: 1,
        coreFlash: 0,
        over: false, won: false, lost: false,
        rewarded: false,
        retriesUsed: 0,
        log: ['灯油味把你引向灯塔夹层。暗室里有一条路，路的尽头是灯芯。']
    };
    return b;
}

export class EmberRoom {
    host: any;
    layer: Node;
    battle: any = null;
    visible = false;
    board: Node | null = null;
    staticG: Graphics | null = null;
    dynG: Graphics | null = null;
    side: Node | null = null;
    header: Node | null = null;
    bgNode: Node | null = null;
    bgFrame: SpriteFrame | null = null;
    uiAt = 0;
    monsterNodes: Map<number, Node> = new Map();
    stageArt: any = {};
    ending: Node | null = null;
    hudCore: any = null;
    hudStats: any = null;
    hudWaveMeta: any = null;
    hudCastCd: any = null;
    hudLog: any = null;
    killBuf: any = {};
    killBufT = 0;

    constructor(host: any, layer: Node) {
        this.host = host;
        this.layer = layer;
        this.layer.active = false;
    }

    open(opts: any) {
        const b = this.battle;
        if (!b || b.seat !== (opts.seat != null ? opts.seat : 0) || b.kind !== opts.kind || b.won) {
            if (this.ending && this.ending.isValid) this.ending.destroy();
            this.ending = null;
            this.battle = newBattle(opts);
        }
        this.visible = true;
        this.layer.active = true;
        this.buildShell();
        this.applyStageArt();
        this.rebuildStatic();
        this.rebuildSide();
        this.drawDynamic();
    }

    close() {
        this.visible = false;
        this.layer.active = false;
        this.host && this.host.onEmberClosed && this.host.onEmberClosed();
    }

    current() {
        return this.battle ? STAGES[this.battle.stage] : null;
    }

    /* ---------------- 壳 ---------------- */
    buildShell() {
        if (this.board && this.board.isValid) return;
        clearNode(this.layer);
        const shade = uiNode(this.layer, 'EmberShade', 1600, 900);
        shade.addComponent(BlockInputEvents);
        const sg = shade.addComponent(Graphics);
        sg.fillColor = color(T.scrim, 255);
        sg.rect(-800, -450, 1600, 900);
        sg.fill();

        this.bgNode = uiNode(this.layer, 'EmberBg', 1600, 900);
        setPos(this.bgNode, 0, 0);

        this.header = panel(this.layer, 1400, 62, T.panelInk, 228, 10);
        setPos(this.header, 0, 410);
        label(this.header, '余烬暗室 · EMBER ROOM', 22, T.accent, 700, 30, 'left').node.setPosition(-320, 0);
        label(this.header, '阵亡不是终点。守住灯芯，带回一截灯芯。', 12, T.dimSoft, 500, 22, 'right').node.setPosition(320, 0);

        this.board = uiNode(this.layer, 'EmberBoard', 800, 680);
        setPos(this.board, -400, -25);
        const bg = uiNode(this.board, 'StageArt', 800, 680);
        setPos(bg, 0, 0);
        this.bgNode = bg;
        const bgShade = uiNode(this.board, 'StageShade', 800, 680);
        const bgs = bgShade.addComponent(Graphics);
        bgs.fillColor = color('#05090c', 165);
        bgs.rect(-400, -340, 800, 680);
        bgs.fill();

        const staticNode = uiNode(this.board, 'Static', 800, 680);
        this.staticG = staticNode.addComponent(Graphics);
        const dynNode = uiNode(this.board, 'Dynamic', 800, 680);
        this.dynG = dynNode.addComponent(Graphics);

        this.board.on(Node.EventType.TOUCH_END, (e: any) => this.onBoardTouch(e));

        this.side = uiNode(this.layer, 'EmberSide', 580, 760);
        setPos(this.side, 450, -25);
    }

    applyStageArt() {
        if (!this.battle) return;
        const st = STAGES[this.battle.stage];
        const path = `ember/${st.key}/spriteFrame`;
        loadFrame(path).then(frame => {
            if (!this.bgNode || !this.bgNode.isValid) return;
            this.bgNode.removeAllChildren();
            const n = uiNode(this.bgNode, 'art', 800, 680);
            if (frame) {
                const sp = n.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
                sp.type = Sprite.Type.SIMPLE;
                sp.spriteFrame = frame;
                n.getComponent(UITransform).setContentSize(800, 680);
            } else {
                const g = n.addComponent(Graphics);
                g.fillColor = color('#16242b');
                g.rect(-400, -340, 800, 680);
                g.fill();
            }
        });
    }

    /* ---------------- 静态地图 ---------------- */
    mx(x) { return x - 400; }
    my(y) { return 340 - y; }

    rebuildStatic() {
        if (!this.staticG) return;
        const g = this.staticG;
        g.clear();
        // 路径：用圆点铺出走廊，再压一条金线，避免大线段看起来像矩形框
        const pathFill = (radius: number, col: string, alpha: number) => {
            g.fillColor = color(col, alpha);
            for (let i = 1; i < PATH.length; i++) {
                const a = PATH[i - 1], b = PATH[i];
                const len = Math.hypot(b.x - a.x, b.y - a.y);
                const steps = Math.max(1, Math.floor(len / 12));
                for (let k = 0; k <= steps; k++) {
                    const t = k / steps;
                    g.circle(this.mx(a.x + (b.x - a.x) * t), this.my(a.y + (b.y - a.y) * t), radius);
                    g.fill();
                }
            }
        };
        pathFill(18, '#0a1318', 245);
        pathFill(10, '#16252a', 245);
        // 金线：分段画细线
        g.strokeColor = color('#b59a67', 150);
        g.lineWidth = 1.4;
        for (let i = 1; i < PATH.length; i++) {
            const a = PATH[i - 1], b = PATH[i];
            g.moveTo(this.mx(a.x), this.my(a.y));
            g.lineTo(this.mx(b.x), this.my(b.y));
            g.stroke();
        }
        // 转角灯钉
        for (let i = 0; i < PATH.length; i++) {
            const p = PATH[i];
            g.fillColor = color('#d8b678', i === PATH.length - 1 ? 160 : 90);
            g.circle(this.mx(p.x), this.my(p.y), i === PATH.length - 1 ? 5 : 2.5);
            g.fill();
        }
        // 灯芯
        const core = this.battle;
        g.fillColor = color(core && core.coreFlash > 0 ? '#ffdca0' : '#d8a85c', 230);
        g.circle(this.mx(CORE.x), this.my(CORE.y), 24);
        g.fill();
        g.strokeColor = color('#ffe1a6', 220);
        g.lineWidth = 2;
        g.circle(this.mx(CORE.x), this.my(CORE.y), 29);
        g.stroke();

        // 建造位
        for (let i = 0; i < SLOTS.length; i++) {
            const s = SLOTS[i];
            const t = core && core.towers[i];
            const sel = core && core.selectedSlot === i;
            g.fillColor = color(t ? '#17262c' : '#0d171c', 220);
            g.strokeColor = color(sel ? T.accentPale : t ? '#7d9aa0' : '#49636a', sel ? 255 : 180);
            g.lineWidth = sel ? 2.5 : 1.4;
            g.circle(this.mx(s.x), this.my(s.y), 22);
            g.fill();
            g.stroke();
            if (t) {
                const def = towerDef(t);
                g.fillColor = color(def.color, 210);
                g.circle(this.mx(s.x), this.my(s.y), 7);
                g.fill();
            }
        }
        this.drawSlotLabels();
    }

    drawSlotLabels() {
        if (!this.board) return;
        // 保留 Graphic 节点，清掉旧的文字节点
        const olds = this.board.children.filter(c => c.name === 'label' || c.name === 'slotLabel');
        olds.forEach(n => n.destroy());
        for (let i = 0; i < SLOTS.length; i++) {
            const s = SLOTS[i];
            const t = this.battle && this.battle.towers[i];
            const def = t ? towerDef(t) : null;
            const txt = def ? `${def.glyph}${t.level > 1 ? 'Ⅱ' : 'Ⅰ'}` : String(i + 1);
            const col = def ? def.color : '#6f8a90';
            const l = label(this.board, txt, def ? 12 : 10, col, 36, 20, 'center');
            l.node.name = 'slotLabel';
            l.node.setPosition(this.mx(s.x), this.my(s.y));
        }
        // 灯芯文字
        const coreLabel = label(this.board, '芯', 14, '#ffe6b7', 30, 20, 'center');
        coreLabel.node.name = 'slotLabel';
        coreLabel.node.setPosition(this.mx(CORE.x), this.my(CORE.y));
    }

    /* ---------------- 动态渲染 ---------------- */
    drawDynamic() {
        if (!this.dynG || !this.battle) return;
        const b = this.battle;
        const g = this.dynG;
        g.clear();

        // 怪物
        for (const m of b.monsters) {
            if (m.dead || m.gone) continue;
            const rr = m.boss ? 24 : Math.max(14, m.r || 12);
            const col = m.type === 'boss' ? '#c96a72' : m.type === 'drowned' ? '#7fc0c4' : '#b8a06a';
            g.fillColor = color(col, 255);
            g.circle(this.mx(m.x), this.my(m.y), rr);
            g.fill();
            g.strokeColor = color(m.boss ? '#ffd0b0' : '#f2e4c4', 235);
            g.lineWidth = m.boss ? 4 : 2;
            g.circle(this.mx(m.x), this.my(m.y), rr + (m.boss ? 5 : 2));
            g.stroke();
            // 血条
            const hpw = Math.max(6, rr * 2);
            const ratio = Math.max(0, m.hp / m.maxHp);
            g.fillColor = color('#0a0d0e', 220);
            g.rect(this.mx(m.x) - hpw / 2, this.my(m.y) + rr + 7, hpw, 4);
            g.fill();
            g.fillColor = color(ratio > .5 ? '#d7b06a' : '#df6b57', 240);
            g.rect(this.mx(m.x) - hpw / 2, this.my(m.y) + rr + 7, hpw * ratio, 4);
            g.fill();
            if (m.slow > 0) {
                g.strokeColor = color('#8fd1df', 180);
                g.circle(this.mx(m.x), this.my(m.y), rr + 6);
                g.stroke();
            }
        }

        // 弹丸
        for (const p of b.projectiles) {
            if (p.gone) continue;
            g.fillColor = color(p.color || '#f0b27a', 245);
            g.circle(this.mx(p.x), this.my(p.y), 4);
            g.fill();
        }

        // 特效
        for (const e of b.effects) {
            const ratio = Math.max(0, e.life / (e.maxLive || .6));
            if (e.type === 'ring') {
                g.strokeColor = color(e.color || T.accentSoft, Math.round(180 * ratio));
                g.lineWidth = 2;
                g.circle(this.mx(e.x), this.my(e.y), e.r * (1 + (1 - ratio) * .35));
                g.stroke();
            }
        }

        this.updateMonsterGlyphs();
    }

    updateMonsterGlyphs() {
        if (!this.board || !this.battle) return;
        const alive = new Set<number>();
        for (const m of this.battle.monsters) {
            if (m.dead || m.gone) continue;
            alive.add(m.id);
            let n = this.monsterNodes.get(m.id);
            if (!n || !n.isValid) {
                const l = label(this.board, m.glyph || '?', m.boss ? 20 : 12, m.boss ? '#ffe1c0' : '#fff3d6', 32, 24, 'center');
                l.enableOutline = true;
                l.outlineWidth = 2;
                l.outlineColor = color('#1a1008');
                n = l.node;
                n.name = 'monsterLabel';
                this.monsterNodes.set(m.id, n);
            }
            n.setPosition(this.mx(m.x), this.my(m.y));
        }
        for (const [id, n] of this.monsterNodes) {
            if (!alive.has(id)) {
                if (n && n.isValid) n.destroy();
                this.monsterNodes.delete(id);
            }
        }
    }

    /* ---------------- 侧栏 ---------------- */
    rebuildSide() {
        if (!this.side || !this.battle) return;
        const b = this.battle;
        const st = this.current();
        clearNode(this.side);
        if (this.ending && (!this.ending.isValid || !b.over)) {
            if (this.ending.isValid) this.ending.destroy();
            this.ending = null;
        }

        const p = panel(this.side, 560, 760, '#0b151a', 232, 12);
        setPos(p, 0, 0);

        // 内容边界统一为 ±250（与波次面板 / 血条 / 日志块同宽）
        label(p, `${b.name} · 守灯人`, 16, T.text, 500, 24, 'left', true).node.setPosition(0, 330);
        label(p, `${st.name}`, 12, T.accent, 500, 20, 'left', true).node.setPosition(0, 304);
        this.hudCore = label(p, `灯芯 ${Math.ceil(b.coreHp)} / ${b.coreMax}`, 15, b.coreHp <= 3 ? T.danger : T.accentSoft, 500, 24, 'left', true);
        this.hudCore.node.setPosition(0, 270);
        this.hudStats = label(p, `余烬 ${b.ember}   击杀 ${b.kills}   漏怪 ${b.leaked}`, 11, T.dimSoft, 500, 20, 'right', true);
        this.hudStats.node.setPosition(0, 270);
        // 灯芯血条
        const bar = uiNode(p, 'coreBar', 500, 8);
        const bg = bar.addComponent(Graphics);
        bg.fillColor = color('#081012', 230);
        bg.rect(-250, -4, 500, 8);
        bg.fill();
        bg.fillColor = color(b.coreHp <= 3 ? '#df6b57' : '#cfa85f', 235);
        bg.rect(-250, -4, 500 * Math.max(0, b.coreHp / b.coreMax), 8);
        bg.fill();
        setPos(bar, 0, 248);

        // 波次
        const wave = panel(p, 500, 88, '#111e23', 220, 8);
        setPos(wave, 0, 185);
        label(wave, `WAVE ${b.stage + 1} / 3   ·   ${st.title}`, 13, '#bfdadf', 460, 22, 'left', true).node.setPosition(0, 28);
        this.hudWaveMeta = label(wave, b.waveActive ? `进行中 · 已出 ${b.spawned} · 场上 ${b.monsters.length}` : st.brief, 10, T.dim, 460, 20, 'left', true);
        this.hudWaveMeta.node.setPosition(0, 7);
        const startText = b.over ? '暗室已结束'
            : b.waveActive ? '第 ' + (b.stage + 1) + ' 波进行中'
                : b.stageCleared ? (b.stage < 2 ? '进入下一层' : '收下灯芯')
                    : '开始第 ' + (b.stage + 1) + ' 波';
        const start = button(wave, startText, 230, 30, b.waveActive || b.over ? T.btnDisabled : T.btnGreen, () => {
            if (b.over) return;
            if (b.waveActive) return;
            if (b.stageCleared) this.nextStage();
            else this.startWave();
        }, 13, T.accentPale);
        setPos(start.node, 0, -23);

        // 建塔选项
        label(p, '灯台选择  ·  先点地图空位，再点这里建造', 10, T.faint, 500, 18, 'left', true).node.setPosition(0, 122);
        const tw = 162;
        let tx = -250;
        for (const t of TOWERS) {
            const disabled = b.over || b.selectedSlot == null || b.towers[b.selectedSlot] || b.ember < t.cost;
            const bv = button(p, `${t.name}   ${t.cost}`, tw, 42, disabled ? '#152126' : '#1f3035', () => {
                if (this.build(t.id)) this.rebuildSide();
            }, 12, disabled ? '#5f777d' : T.text);
            setPos(bv.node, tx + tw / 2, 86);
            tx += tw + 7;
        }
        label(p, TOWERS.map(t => `${t.name}：${t.desc}`).join('\n'), 9, T.dim, 500, 36, 'left', true).node.setPosition(0, 42);

        // 选中位置
        const sel = b.selectedSlot;
        const selT = sel != null ? b.towers[sel] : null;
        if (sel != null) {
            const info = panel(p, 500, 62, '#101b20', 210, 7);
            setPos(info, 0, -14);
            if (selT) {
                const def = towerDef(selT);
                label(info, `${sel + 1} 号位 · ${def.name} ${selT.level > 1 ? 'Ⅱ' : 'Ⅰ'}`, 12, def.color, 440, 20, 'left', true).node.setPosition(0, 16);
                const upCost = this.upgradeCost(selT);
                const up = button(info, selT.level >= 2 ? '已满级' : `升级 ${upCost}`, 130, 26, selT.level >= 2 || b.ember < upCost ? T.btnDisabled : '#3e4e3a', () => {
                    if (this.upgrade()) this.rebuildSide();
                }, 11, T.accentPale);
                setPos(up.node, -110, -12);
                const sell = button(info, `拆除 +${Math.max(1, Math.floor(selT.spent * .6))}`, 130, 26, T.btnInk, () => {
                    if (this.sell()) this.rebuildSide();
                }, 11, T.accent);
                setPos(sell.node, 40, -12);
            } else {
                label(info, `${sel + 1} 号位 · 空位`, 12, T.accentSoft, 440, 20, 'left', true).node.setPosition(0, 12);
                label(info, '在上方选择灯台建造。', 10, T.dimSoft, 440, 18, 'left', true).node.setPosition(0, -10);
            }
        } else {
            label(p, '点击地图上的空位选择建造点。', 10, T.dim, 500, 18, 'left', true).node.setPosition(0, -14);
        }

        // 倾灯油
        const cast = button(p, '倾灯油 · 全场 5 伤+减速', 270, 32, b.over || b.castCd > 0 || b.ember < CAST_COST ? T.btnDisabled : '#4d3b2b', () => {
            if (this.cast()) this.rebuildSide();
        }, 11, '#f0d2a4');
        setPos(cast.node, -115, -74);
        this.hudCastCd = label(p, b.castCd > 0 ? `冷却 ${Math.ceil(b.castCd)}s` : `就绪 · 需 ${CAST_COST} 余烬`, 11, T.accentSoft, 220, 22, 'left', true);
        this.hudCastCd.node.setPosition(140, -74);
        // 日志
        label(p, '暗室回声', 11, T.accent, 500, 18, 'left', true).node.setPosition(0, -108);
        const logPan = panel(p, 500, 168, '#0a1216', 190, 7);
        setPos(logPan, 0, -200);
        const echo = b.log.slice(-9).reverse().join('\n');
        const echoH = Math.max(16, echo.split('\n').length * 13);
        this.hudLog = label(logPan, echo, 9.5, T.dim, 460, echoH, 'left', true);
        this.hudLog.node.setPosition(0, 84 - 10 - echoH / 2);

        // 控制
        const pause = button(p, b.paused ? '继续' : '暂停', 120, 28, T.btnDisabled, () => { b.paused = !b.paused; this.rebuildSide(); }, 11, T.dimAlt);
        setPos(pause.node, -180, -332);
        const speed = button(p, `${b.speed}×`, 120, 28, T.btnDisabled, () => { b.speed = b.speed === 1 ? 2 : 1; this.rebuildSide(); }, 11, T.dimAlt);
        setPos(speed.node, -40, -332);
        const leave = button(p, '离开暗室', 170, 30, T.btnInk, () => this.close(), 11, T.accent);
        setPos(leave.node, 165, -332);
        label(p, '余烬暗室：守住灯芯，击杀第三层 BOSS 可获得下一局 +1 体力上限。', 9, T.faint, 500, 16, 'left', true).node.setPosition(0, -302);

        if (b.over && (!this.ending || !this.ending.isValid)) this.showEnding(p);
    }

    upgradeCost(t) { return towerDef(t).cost + 2; }

    /* ---------------- 操作 ---------------- */
    onBoardTouch(e: any) {
        if (!this.battle || !this.board) return;
        const ui = e.getUILocation ? e.getUILocation() : e.getLocation();
        const local = this.board.getComponent(UITransform).convertToNodeSpaceAR(new Vec3(ui.x, ui.y, 0));
        const wx = local.x + 400, wy = 340 - local.y;
        let best = -1, bestD = 45;
        for (let i = 0; i < SLOTS.length; i++) {
            const d = Math.hypot(SLOTS[i].x - wx, SLOTS[i].y - wy);
            if (d < bestD) { best = i; bestD = d; }
        }
        if (best >= 0) {
            this.battle.selectedSlot = best;
            this.rebuildStatic();
            this.rebuildSide();
        }
    }

    startWave() {
        const b = this.battle;
        if (!b || b.over || b.waveActive || b.stageCleared) return false;
        b.queue = stagePlan(b.stage);
        b.waveActive = true;
        this.killBuf = {};
        this.killBufT = 0;
        b.waveTime = 0;
        b.spawned = 0;
        b.bossTimer = 6;
        b.projectiles = [];
        b.effects = [];
        b.log.push(`第 ${b.stage + 1} 波开始：${this.current().title}。`);
        this.rebuildSide();
        return true;
    }

    spawn(type) {
        const b = this.battle;
        const def = MONSTERS[type] || MONSTERS.rat;
        const p = posAt(0);
        const m = Object.assign({}, def, {
            id: b.nextId++, dist: 0, x: p.x, y: p.y,
            hp: def.hp, maxHp: def.hp, slow: 0, slowAmt: 0,
            dead: false, gone: false
        });
        b.monsters.push(m);
        b.spawned++;
        return m;
    }

    build(id: string) {
        const b = this.battle;
        if (!b || b.over) return false;
        const def = TOWERS.find(t => t.id === id);
        if (!def) return false;
        const i = b.selectedSlot;
        if (i == null || i < 0 || b.towers[i] || b.ember < def.cost) return false;
        b.ember -= def.cost;
        const p = SLOTS[i];
        b.towers[i] = {
            id: def.id, level: 1, x: p.x, y: p.y,
            range: def.range, dmg: def.dmg, interval: def.interval,
            splash: def.splash || 0, slowAmt: def.slow || 0, slowTime: def.slowTime || 0,
            cd: 0, spent: def.cost
        };
        b.log.push(`在 ${i + 1} 号位架起「${def.name}」。`);
        this.rebuildStatic();
        return true;
    }

    upgrade() {
        const b = this.battle;
        if (!b || b.over) return false;
        const i = b.selectedSlot;
        const t = i != null ? b.towers[i] : null;
        if (!t || t.level >= 2) return false;
        const cost = this.upgradeCost(t);
        if (b.ember < cost) return false;
        b.ember -= cost;
        t.spent += cost;
        t.level = 2;
        t.dmg *= 1.55;
        t.range *= 1.12;
        t.interval *= .88;
        if (t.slowAmt) { t.slowAmt = Math.min(.7, t.slowAmt + .08); t.slowTime += .2; }
        b.log.push(`「${towerDef(t).name}」升至 2 级。`);
        this.rebuildStatic();
        return true;
    }

    sell() {
        const b = this.battle;
        if (!b || b.over) return false;
        const i = b.selectedSlot;
        const t = i != null ? b.towers[i] : null;
        if (!t) return false;
        const refund = Math.max(1, Math.floor(t.spent * .6));
        b.ember += refund;
        b.towers[i] = null;
        b.log.push(`拆掉「${towerDef(t).name}」，回收 ${refund} 余烬。`);
        this.rebuildStatic();
        return true;
    }

    cast() {
        const b = this.battle;
        if (!b || b.over || b.castCd > 0) return false;
        if (b.ember < CAST_COST || !b.monsters.length) return false;
        b.ember -= CAST_COST;
        b.castCd = CAST_CD;
        for (const m of b.monsters) {
            m.slow = Math.max(m.slow, 2);
            m.slowAmt = Math.max(m.slowAmt, .45);
            this.applyDamage(m, 5);
            this.addRing(m.x, m.y, 38, '#f2a35f');
        }
        this.addRing(CORE.x, CORE.y, 120, T.accentSoft);
        b.log.push('你倾倒灯油，整条走廊烧起一圈火。');
        return true;
    }

    /* ---------------- 模拟 ---------------- */
    update(dt: number) {
        if (!this.visible || !this.battle) return;
        const b = this.battle;
        if (!b.paused && !b.over) this.step(Math.min(.05, dt) * (b.speed || 1));
        this.drawDynamic();
        this.uiAt += dt;
        if (this.uiAt > .22) {
            this.uiAt = 0;
            this.syncHud();
        }
    }

    syncHud() {
        const b = this.battle;
        if (!b) return;
        if (this.hudCore && this.hudCore.node && this.hudCore.node.isValid) {
            this.hudCore.string = `灯芯 ${Math.ceil(b.coreHp)} / ${b.coreMax}`;
            this.hudCore.color = color(b.coreHp <= 3 ? T.danger : T.accentSoft);
        }
        if (this.hudStats && this.hudStats.node && this.hudStats.node.isValid) {
            this.hudStats.string = `余烬 ${b.ember}   击杀 ${b.kills}   漏怪 ${b.leaked}`;
        }
        if (this.hudWaveMeta && this.hudWaveMeta.node && this.hudWaveMeta.node.isValid && b.waveActive) {
            this.hudWaveMeta.string = `进行中 · 已出 ${b.spawned} · 场上 ${b.monsters.length}`;
        }
        if (this.hudCastCd && this.hudCastCd.node && this.hudCastCd.node.isValid) {
            this.hudCastCd.string = b.castCd > 0 ? `冷却 ${Math.ceil(b.castCd)}s` : `就绪 · 需 ${CAST_COST} 余烬`;
        }
        if (this.hudLog && this.hudLog.node && this.hudLog.node.isValid) {
            const echo = b.log.slice(-9).reverse().join('\n');
            if (this.hudLog.string !== echo) {
                const h = Math.max(16, echo.split('\n').length * 13);
                this.hudLog.string = echo;
                this.hudLog.node.getComponent(UITransform).setContentSize(460, h);
                this.hudLog.node.setPosition(0, 84 - 10 - h / 2);
            }
        }
    }

    step(dt: number) {
        const b = this.battle;
        if (!b || b.over) return;
        b.clock += dt;
        b.coreFlash = Math.max(0, b.coreFlash - dt);
        b.castCd = Math.max(0, b.castCd - dt);
        this.killBufT += dt;
        this.flushKillBuf();
        this.updateEffects(dt);
        if (!b.waveActive) return;

        b.waveTime += dt;
        while (b.queue.length && b.queue[0].at <= b.waveTime) this.spawn(b.queue.shift().type);

        const boss = b.monsters.find(m => m.boss && !m.dead);
        if (b.stage === 2 && boss) {
            b.bossTimer -= dt;
            if (b.bossTimer <= 0) {
                b.bossTimer = 8;
                this.spawn('rat');
                this.spawn('rat');
                b.log.push('灰潮之喉咳出两只雾鼠。');
            }
        }

        for (const m of b.monsters) {
            if (m.dead || m.gone) continue;
            const slow = m.slow > 0 ? (1 - (m.slowAmt || .45)) : 1;
            m.slow = Math.max(0, m.slow - dt);
            m.dist += m.speed * slow * dt;
            const p = posAt(m.dist);
            m.x = p.x; m.y = p.y;
            if (m.dist >= pathTotal) {
                m.gone = true;
                b.coreHp = Math.max(0, b.coreHp - (m.leak || 1));
                b.leaked++;
                b.coreFlash = .45;
                this.addFloat(CORE.x, CORE.y - 40, '-' + (m.leak || 1), '#ee8a72');
                b.log.push(`「${m.name}」摸到了灯芯，灯芯 -${m.leak || 1}。`);
                if (m.boss || b.coreHp <= 0) {
                    b.coreHp = 0;
                    b.over = true;
                    b.lost = true;
                    b.waveActive = false;
                    this.flushKillBuf(true);
                    b.log.push(m.boss ? '灰潮之喉吞掉了灯芯。暗室重新合拢。' : '灯芯熄灭。暗室重新合拢。');
                    this.rippleMain('fail');
                    this.rebuildSide();
                    return;
                }
            }
        }

        for (const t of b.towers) {
            if (!t) continue;
            t.cd -= dt;
            if (t.cd > 0) continue;
            const target = this.findTarget(t);
            if (!target) { t.cd = 0; continue; }
            t.cd = Math.max(.12, t.interval);
            if (t.slowAmt) {
                for (const m of b.monsters) {
                    if (m.dead || m.gone) continue;
                    if (Math.hypot(m.x - t.x, m.y - t.y) <= t.range) {
                        m.slow = Math.max(m.slow, t.slowTime);
                        m.slowAmt = Math.max(m.slowAmt, t.slowAmt);
                        this.applyDamage(m, t.dmg);
                    }
                }
                this.addRing(t.x, t.y, t.range, 'rgba(159,211,230,.55)', .55);
            } else {
                b.projectiles.push({
                    x: t.x, y: t.y, target: target.id, dmg: t.dmg,
                    splash: t.splash || 0, speed: 520, color: towerDef(t).color
                });
            }
        }

        for (const p of b.projectiles) {
            if (p.gone) continue;
            const target = b.monsters.find(m => m.id === p.target && !m.dead && !m.gone);
            if (!target) { p.gone = true; continue; }
            const dx = target.x - p.x, dy = target.y - p.y;
            const dist = Math.hypot(dx, dy);
            const move = p.speed * dt;
            if (dist <= move + 5) {
                p.gone = true;
                this.addRing(target.x, target.y, p.splash || 18, p.color, .35);
                if (p.splash) {
                    for (const m of b.monsters) {
                        if (m.dead || m.gone) continue;
                        const d = Math.hypot(m.x - target.x, m.y - target.y);
                        if (d <= p.splash) this.applyDamage(m, m === target ? p.dmg : p.dmg * .6);
                    }
                } else {
                    this.applyDamage(target, p.dmg);
                }
            } else {
                p.x += (dx / dist) * move;
                p.y += (dy / dist) * move;
            }
        }

        b.monsters = b.monsters.filter(m => !m.dead && !m.gone);
        b.projectiles = b.projectiles.filter(p => !p.gone);

        if (b.waveActive && !b.queue.length && !b.monsters.length) this.clearWave();
    }

    findTarget(t: any) {
        const b = this.battle;
        let best = null;
        for (const m of b.monsters) {
            if (m.dead || m.gone) continue;
            if (Math.hypot(m.x - t.x, m.y - t.y) <= t.range) {
                if (!best || m.dist > best.dist) best = m;
            }
        }
        return best;
    }

    applyDamage(m: any, amount: number) {
        if (!m || m.dead || m.gone) return;
        const dmg = Math.max(.2, amount - (m.armor || 0));
        m.hp -= dmg;
        this.addFloat(m.x, m.y - (m.r || 10) - 8, '-' + (Math.round(dmg * 10) / 10), '#f0b07a');
        if (m.hp <= 0) {
            m.hp = 0;
            m.dead = true;
            const b = this.battle;
            b.ember += m.bounty || 1;
            b.kills++;
            this.addRing(m.x, m.y, (m.r || 10) + 10, '#e7b270', .45);
            this.killBuf[m.name] = (this.killBuf[m.name] || 0) + 1;
            if (m.boss) b.log.push('灰潮之喉塌成一滩黑水，喉口里露出一截灯芯。');
        }
    }

    flushKillBuf(force = false) {
        const b = this.battle;
        if (!b) return;
        if (!force && this.killBufT < 0.8) return;
        if (!Object.keys(this.killBuf).length) return;
        const count: any = {};
        const prev = b.log[b.log.length - 1] || '';
        if (prev.indexOf('灯火烧穿：') === 0) {
            const body = prev.replace('灯火烧穿：', '').replace(/。$/, '');
            for (const part of body.split('、')) {
                const mm = part.match(/^(.*?)(?:×(\d+))?$/);
                if (!mm || !mm[1]) continue;
                count[mm[1]] = (count[mm[1]] || 0) + (mm[2] ? parseInt(mm[2]) : 1);
            }
        }
        for (const n of Object.keys(this.killBuf)) count[n] = (count[n] || 0) + this.killBuf[n];
        const line = `灯火烧穿：${Object.keys(count).map(k => count[k] > 1 ? `${k}×${count[k]}` : k).join('、')}。`;
        if (prev.indexOf('灯火烧穿：') === 0) b.log[b.log.length - 1] = line;
        else b.log.push(line);
        this.killBuf = {};
        this.killBufT = 0;
    }

    /**
     * 把暗室的战果回写到牌桌，两边不再是两个游戏：
     * 守一波 → 灯油 +1；守一层 → 存活者各回 1 体力；烧穿喉口 → 灯油 +3 且全队回 1；灯芯熄灭 → 灯油 -2。
     */
    rippleMain(kind: string) {
        const g = this.host && this.host.game;
        const s = g && g.s;
        if (!s || !s.players) return;
        const cap = s.oilMax || 12;
        const healAlive = () => {
            s.players.forEach((p: any) => {
                if (p && p.alive && p.hp < p.maxHp) p.hp += 1;
            });
        };
        const put = (text: string, tone = 'normal') => {
            if (g && typeof g.log === 'function') g.log(text, tone);
            else s.log.push({ text, tone, t: s.turnNo });
            // 同步回显到暗室侧栏，让塔防里的玩家当场看到“牌桌发生了什么”
            const b = this.battle;
            if (b && b.log) b.log.push(text);
        };
        if (kind === 'fail') {
            s.oil = Math.max(0, (s.oil || 0) - 2);
            put('暗室的灯塌了：灰潮倒退两步，灯油 -2。', 'bad');
        } else if (kind === 'boss') {
            s.oil = Math.min(cap, (s.oil || 0) + 3);
            healAlive();
            put('灰潮之喉被烧穿：灯油 +3，存活者各回 1 点体力。', 'good');
        } else {
            s.oil = Math.min(cap, (s.oil || 0) + 1);
            put('暗室里守住一波：灯油 +1。', 'good');
            if (kind === 'layer') {
                healAlive();
                put('这一层守住了：存活者各回 1 点体力。', 'good');
            }
        }
        this.host && this.host.queueRender && this.host.queueRender();
    }

    clearWave() {
        const b = this.battle;
        if (!b || b.over) return;
        this.flushKillBuf(true);
        b.waveActive = false;
        if (b.stage >= STAGES.length - 1) {
            b.over = true;
            b.won = true;
            b.coreHp = Math.max(1, b.coreHp);
            b.log.push('灰潮之喉的喉口熄了。你从黑水里捡起一截还燃着的灯芯。');
            if (!b.rewarded) {
                EmberMeta.grant(b.kind, b.seat);
                b.rewarded = true;
            }
            this.rippleMain('boss');
            this.rebuildSide();
            return;
        }
        b.stageCleared = true;
        b.coreHp = Math.min(b.coreMax, b.coreHp + 2);
        b.ember += 5;
        b.log.push('这一层守住了。灯芯回复 2 点，余烬 +5。');
        this.rippleMain('layer');
        this.rebuildStatic();
        this.rebuildSide();
    }

    nextStage() {
        const b = this.battle;
        if (!b || b.over || !b.stageCleared) return false;
        b.stage++;
        b.stageCleared = false;
        b.waveActive = false;
        b.monsters = [];
        b.projectiles = [];
        b.effects = [];
        b.queue = [];
        b.waveTime = 0;
        b.spawned = 0;
        b.bossTimer = 6;
        b.selectedSlot = null;
        b.log.push(`你撬开下一道门。前方是「${this.current().title}」。`);
        this.applyStageArt();
        this.rebuildStatic();
        this.rebuildSide();
        return true;
    }

    retry() {
        const b = this.battle;
        if (!b || !b.lost || b.retriesUsed >= 1) return false;
        if (this.ending && this.ending.isValid) this.ending.destroy();
        this.ending = null;
        this.battle = newBattle(b.opts);
        this.battle.retriesUsed = 1;
        this.battle.log.push('你重新点亮余烬，暗室的门再次打开。');
        this.applyStageArt();
        this.rebuildStatic();
        this.rebuildSide();
        return true;
    }

    updateEffects(dt: number) {
        const b = this.battle;
        for (const e of b.effects) e.life -= dt;
        b.effects = b.effects.filter(e => e.life > 0);
    }

    addFloat(x: number, y: number, text: string, col: string) {
        const b = this.battle;
        if (!b) return;
        b.effects.push({ type: 'text', x, y, text: String(text), color: col || '#f0b07a', life: .9, maxLive: .9 });
        if (b.effects.length > 140) b.effects.shift();
    }

    addRing(x: number, y: number, r: number, col: string, life?: number) {
        const b = this.battle;
        if (!b) return;
        b.effects.push({ type: 'ring', x, y, r, color: col || T.accentSoft, life: life || .6, maxLive: life || .6 });
        if (b.effects.length > 140) b.effects.shift();
    }

    /* ---------------- 结算 ---------------- */
    showEnding(parent: Node) {
        const b = this.battle;
        if (!b || !b.over) return;
        const end = uiNode(this.layer, 'EmberEnding', 1600, 900);
        this.ending = end;
        const g = end.addComponent(Graphics);
        g.fillColor = color('#020506', 190);
        g.rect(-800, -450, 1600, 900);
        g.fill();
        const card = panel(end, 620, 380, '#0d181e', 245, 14);
        setPos(card, 0, 0);
        if (b.won) {
            label(card, '灯芯仍在', 30, T.accent, 560, 40, 'center').node.setPosition(0, 130);
            label(card, '灰潮之喉的喉口熄了。你从黑水里捡起一截还燃着的灯芯。', 13, T.dimSoft, 540, 46, 'center', true).node.setPosition(0, 82);
            label(card, '余烬祝福 · 下一局体力上限 +1', 18, '#cfe4c0', 540, 30, 'center').node.setPosition(0, 20);
            label(card, '该祝福只作用于本座位的下一局，开局时自动生效。', 11, T.faint, 540, 22, 'center').node.setPosition(0, -16);
            const close = button(card, '收下灯芯，离开暗室', 240, 44, T.btnGreen, () => this.close(), 15, T.accentPale);
            setPos(close.node, 0, -100);
        } else {
            label(card, '灯芯熄灭', 30, T.danger, 560, 40, 'center').node.setPosition(0, 130);
            label(card, '暗室重新合拢，雾从墙缝里漫进来。', 13, T.dimSoft, 540, 46, 'center', true).node.setPosition(0, 82);
            label(card, '战败不会带来余烬祝福。', 12, T.faint, 540, 22, 'center').node.setPosition(0, 30);
            if (b.retriesUsed < 1) {
                const retry = button(card, '重新点燃 · 再战一次', 220, 44, T.btnGreen, () => { this.retry(); }, 14, T.accentPale);
                setPos(retry.node, -120, -100);
            }
            const close = button(card, '离开暗室', 180, 44, T.btnInk, () => this.close(), 14, T.accent);
            setPos(close.node, 110, -100);
        }
    }
}
