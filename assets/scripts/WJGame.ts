// @ts-nocheck
/**
 * 《雾港·暗潮》Cocos Creator 主逻辑
 * 场景：Canvas 1600×900 → Game（挂本脚本）
 * 静态界面走 resources/ui/*.prefab（预制体），动态状态（高亮/描边/动画）才用代码；
 * 卡牌数值走 resources/config/cards.xml，data.ts 里的同名定义只作兜底。
 */
import { _decorator, BlockInputEvents, Camera, Component, Graphics, instantiate, Label, Node, Prefab, profiler, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3, view, ResolutionPolicy } from 'cc';
import { FH } from './core/data';
import { loadCardConfig } from './core/cardconfig';
import { T } from './core/uitheme';
import { Game } from './core/engine';
import { EmberMeta } from './core/meta';
import { Progress } from './core/progress';
import { ORDERS, orderById, pick3, nextOf } from './core/orders';
import * as AI from './core/ai';
import { EmberRoom } from './EmberRoom';import Sfx from './core/sfx';import { banner, button, cardFace, charCard, clearNode, color, getPrefab, hasPrefab, label, loadFrame, loadPrefab, ornatePanel, panel, resultCard, seatCard, setPanelColors, setPos, setPrefabs, spriteNode, tintChildOf, uiNode } from './UIKit';

const { ccclass } = _decorator;

const ROLE_NAME: any = { lord: '议长', loyal: '议员', rebel: '纵火者', traitor: '窃灯人' };
// 开局身份条用的一句话目标（与 data.ts 的身份说明同义，压到一行内）
const ROLE_GOAL: any = {
    lord: '与议员一起清除纵火者与窃灯人；灯油见底前必须有人守灯。',
    loyal: '辅佐议长，守住灯，清除所有敌人。',
    rebel: '杀死议长；或者让灯在你活着的时候熄灭。',
    traitor: '等议长与纵火者都出局，最后活下来。'
};
const ROLE_COLOR: any = { lord: T.accent, loyal: T.loyal, rebel: T.danger, traitor: T.traitor };
const TYPE_NAME: any = { basic: '基本', trick: '锦囊', delayed: '延时', equip: '装备' };

@ccclass('WJGame')
export class WJGame extends Component {
    private game: any = null;
    private mode: 'solo' | 'local' = 'solo';
    private selectedChar = 'shenyan';
    private local = false;
    private viewer = 0;
    private pending: any = null;
    private selected: any = null;
    private chosen: string[] = [];
    private needCards = 0;
    private skillId: string | null = null;
    private infoText = '点击手牌查看说明；有合法目标时再点角色确认。';
    private renderQueued = false;
    private resultShown = false;
    // 牌堆档位：null = 按已玩局数自动（前 2 局精简，之后完整），玩家可手动切换
    private deckPref: 'starter' | 'full' | null = null;
    // 首局教学：本局是不是教学局、三步做到哪了（只在内存里，走完/跳过才写存档）
    private tutorGame = false;
    private tutorOn = false;
    private tutorStep: Record<string, boolean> = { look: false, act: false, end: false };
    // 节奏：只缩放 AI 思考与过场停顿，不改规则（每步最长的 650ms 在 ×2 下变成 325ms）
    private speed = 1.5;
    private static readonly SPEEDS = [1, 1.5, 2];

    private bgNode: Node | null = null;
    private setupLayer: Node | null = null;
    private gameLayer: Node | null = null;
    private gateLayer: Node | null = null;
    private modalLayer: Node | null = null;
    private tipLayer: Node | null = null;
    private centerPanel: Node | null = null;
    // 反馈层：出牌残影、伤害飘字等一次性节点，不随 renderGame 重建
    private fxLayer: Node | null = null;
    private oilLabel: Label | null = null;
    private prevHp: number[] = [];
    private prevOil = -1;
    private prevHand: Map<string, { x: number; card: any }> = new Map();
    private prevHandViewer = -1;
    // 呼吸脉冲（当前行动者外框 / 灯油告急）：重建前必须显式停掉，避免 tween 挂在已销毁节点上
    private pulseOps: UIOpacity[] = [];
    // 手感层：受击抖动需要拿到座位卡节点；轮次横幅要知道上一帧是第几轮
    private seatNodes: Node[] = [];
    private prevRound = 0;
    private pendingIdentity = false;
    private emberLayer: Node | null = null;
    private bannerLayer: Node | null = null;
    private emberRoom: EmberRoom | null = null;
    private tableLayer: Node | null = null;
    private handLayer: Node | null = null;
    private skillLayer: Node | null = null;
    private logLayer: Node | null = null;
    private headerLayer: Node | null = null;
    private frames: Record<string, SpriteFrame | null> = {};
    private bgFrame: SpriteFrame | null = null;
    private shadeNode: Node | null = null;
    private designW = 1600;
    private designH = 900;
    /** 弹窗把身份条挤掉了，等弹窗关掉再补放一次 */
    private identityQueued = false;
    /** 本局灯务令的“达成”只播一次 */
    private orderFired = false;
    /** 达成的横幅若被弹窗挡住，等弹窗关掉再放 */
    private orderBannerQueued: string | null = null;

    onLoad() {
        this.applyAdaptiveView();
        try { profiler.hideStats(); } catch (e) {}
        (window as any).__wjGame = this;
        (window as any).__fh = FH;
        try {
            const sp = Number(localStorage.getItem('wj_speed') || this.speed);
            if (WJGame.SPEEDS.indexOf(sp) >= 0) this.speed = sp;
        } catch (e) { /* 隐私模式：用默认 1.5 */ }
        this.buildShell();
        this.preload().then(() => {
            this.showSetup();
            this.relayout();
            // 资源未加载完也可以先看界面
        }).catch((e: any) => {
            console.error('[WJ] preload failed', e);
            this.showSetup();
            this.relayout();
        });
        this.schedule(this.watchResize, 0.4);
    }

    /** 按窗口比例决定设计分辨率，避免 16:9 之外出现黑边。 */
    private applyAdaptiveView() {
        let fw = 1600, fh = 900;
        try {
            const fs = view.getFrameSize();
            fw = fs.width || 1600;
            fh = fs.height || 900;
        } catch (e) {}
        let aspect = fw / fh;
        if (!isFinite(aspect) || aspect <= 0) aspect = 16 / 9;
        aspect = Math.min(3.2, Math.max(1.0, aspect));
        const base = 16 / 9;
        const w = aspect >= base ? Math.round(900 * aspect) : 1600;
        const h = aspect >= base ? 900 : Math.round(1600 / aspect);
        this.designW = w;
        this.designH = h;
        view.setDesignResolutionSize(w, h, ResolutionPolicy.SHOW_ALL);
    }

    private watchResize() {
        try {
            const fs = view.getFrameSize();
            const aspect = fs.width / fs.height;
            const now = Math.min(3.2, Math.max(1.0, aspect));
            const cur = this.designW / this.designH;
            if (Math.abs(now - cur) > 0.01) {
                this.applyAdaptiveView();
                this.relayout();
            }
        } catch (e) {}
    }

    /** 全屏遮罩始终铺满可视区。 */
    private fillScreenRect(g: any) {
        g.rect(-this.designW / 2, -this.designH / 2, this.designW, this.designH);
    }

    /** 背景铺满可视区，顶部/底部条贴边，其余内容保持 16:9 居中。 */
    private relayout() {
        const vw = this.designW, vh = this.designH;
        // 相机视野跟随设计分辨率，否则加高/加宽后画面只渲染 16:9 区域
        const cams = this.node.getComponentsInChildren(Camera as any) || [];
        for (const c of cams) {
            if ((c as any).orthoHeight !== undefined) (c as any).orthoHeight = vh / 2;
        }
        if (this.bgNode) {
            const coverH = Math.max(vh, vw * 9 / 16);
            const coverW = coverH * 16 / 9;
            this.bgNode.getComponent(UITransform)!.setContentSize(coverW, coverH);
        }
        if (this.shadeNode) {
            const g = this.shadeNode.getComponent(Graphics) as any;
            if (g) {
                g.clear();
                g.fillColor = color('#04080c', 120);
                g.rect(-vw / 2, -vh / 2, vw, vh);
                g.fill();
            }
        }
        const dy = (vh - 900) / 2;
        this.headerLayer && this.headerLayer.setPosition(0, dy, 0);
        this.handLayer && this.handLayer.setPosition(0, -dy, 0);
        this.logLayer && this.logLayer.setPosition(0, -dy, 0);
    }

    update(dt: number) {
        if (this.emberRoom) this.emberRoom.update(dt);
    }

    openEmber() {
        if (!this.game || !this.emberLayer) return;
        const s = this.game.s;
        const seat = s.firstDeath != null ? s.firstDeath : this.viewer;
        const p = s.players[seat];
        if (!p) return;
        if (!this.emberRoom) this.emberRoom = new EmberRoom(this, this.emberLayer);
        this.emberRoom.open({
            seat,
            kind: s.mode || (this.local ? 'local' : 'solo'),
            name: p.name,
            char: p.char
        });
    }

    onEmberClosed() {
        this.queueRender();
    }

    /* ================= 场景骨架 ================= */

    private buildShell() {
        const ut = this.node.getComponent(UITransform) || this.node.addComponent(UITransform);
        ut.setContentSize(1600, 900);
        ut.setAnchorPoint(0.5, 0.5);

        this.bgNode = uiNode(this.node, 'Background', 1600, 900);
        setPos(this.bgNode, 0, 0);

        this.setupLayer = uiNode(this.node, 'SetupLayer', 1600, 900);
        this.gameLayer = uiNode(this.node, 'GameLayer', 1600, 900);
        this.tipLayer = uiNode(this.node, 'TipLayer', 1600, 900);
        this.gateLayer = uiNode(this.node, 'GateLayer', 1600, 900);
        this.emberLayer = uiNode(this.node, 'EmberLayer', 1600, 900);
        // 横幅层压在弹窗之下：横幅是“顺手看一眼”的信息，弹窗是“必须做决定”的，绝不能盖在弹窗正文上
        // （开局身份条和鸣灯弹窗几乎同时出现，所以弹窗一开就把横幅收走，关掉后再补一次身份条）
        this.bannerLayer = uiNode(this.node, 'BannerLayer', 1600, 900);
        this.modalLayer = uiNode(this.node, 'ModalLayer', 1600, 900);
        this.emberLayer.active = false;
        this.gameLayer.active = false;
        this.gateLayer.active = false;
        this.modalLayer.active = false;

        this.headerLayer = uiNode(this.gameLayer, 'Header', 1600, 900);
        this.tableLayer = uiNode(this.gameLayer, 'Table', 1600, 900);
        this.handLayer = uiNode(this.gameLayer, 'Hand', 1600, 900);
        this.skillLayer = uiNode(this.gameLayer, 'Skills', 1600, 900);
        this.logLayer = uiNode(this.gameLayer, 'Log', 1600, 900);
        this.fxLayer = uiNode(this.gameLayer, 'Fx', 1600, 900);

        // 背景压暗，保证文字可读
        const shade = uiNode(this.node, 'Shade', 1600, 900);
        this.shadeNode = shade;
        const g = shade.addComponent(Graphics) as any;
        g.fillColor = color('#04080c', 120);
        this.fillScreenRect(g);
        g.fill();
        shade.setSiblingIndex(1);

        // 浏览器要求首次手势后才能播放声音：任何一次点击都尝试解锁音频
        this.node.on(Node.EventType.TOUCH_START, () => Sfx.resume());
        this.node.on(Node.EventType.MOUSE_DOWN, () => Sfx.resume());
        (window as any).__sfx = Sfx;
    }

    /** 换令：只在本局还没换过时生效，且只在开局页那三条里轮换（避免刷新出“最简单的一条”） */
    private swapOrder(cur: any) {
        if (!cur) return;
        if (!Progress.canSwap()) {
            Sfx.play('deny');
            this.setupToast('本局已经换过一次灯务令了，打完这一局才能再换。');
            return;
        }
        const nid = nextOf(cur.id, Progress.plays());
        const nd = orderById(nid);
        if (!nd) return;
        Progress.setOrder(nid);
        Progress.markSwap();
        Sfx.play('draw');
        this.showSetup();
        this.setupToast(`已换成：${nd.title}。本局不能再换，打完这一局恢复。`);
    }

    private async preload() {
        await loadCardConfig();
        // 界面骨架：先挂预制体，后面所有面板/按钮/座位都从预制体实例化
        const [pfPanel, pfBtn, pfSeat, pfCard, pfChar, pfBanner, pfResult] = await Promise.all([
            loadPrefab('ui/Panel'), loadPrefab('ui/Btn'), loadPrefab('ui/Seat'), loadPrefab('ui/Card'),
            loadPrefab('ui/CharCard'), loadPrefab('ui/Banner'), loadPrefab('ui/ResultCard')
        ]);
        setPrefabs({ panel: pfPanel, btn: pfBtn, seat: pfSeat, card: pfCard, charCard: pfChar, banner: pfBanner, resultCard: pfResult });
        (window as any).__wjPrefab = {
            panel: !!pfPanel, btn: !!pfBtn, seat: !!pfSeat, card: !!pfCard,
            charCard: !!pfChar, banner: !!pfBanner, resultCard: !!pfResult
        };
        this.bgFrame = await loadFrame('bg/spriteFrame');
        if (this.bgFrame && this.bgNode) {
            const old = this.bgNode.getComponent(Graphics);
            if (old) old.destroy();
            const sp = this.bgNode.addComponent(Sprite);
            sp.spriteFrame = this.bgFrame;
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
        }
        const ids = Object.keys(FH.CHARACTERS);
        const list = await Promise.all(ids.map(async (id: string) => {
            const f = await loadFrame(`portraits/${id}/spriteFrame`);
            return { id, f };
        }));
        for (const it of list) this.frames[it.id] = it.f;
    }

    /* ================= 开局 / 选角 ================= */

    /** 已完成的局数（本地记录），用于决定首局是否用精简牌堆 */
    private playCount(): number {
        return Progress.plays();
    }

    /** 当前该用哪档牌堆：玩家手动切过就听玩家的，否则三张阶梯牌全解锁前用精简池 */
    private deckTier(): 'starter' | 'full' {
        if (this.deckPref) return this.deckPref;
        return Progress.allUnlocked() ? 'full' : 'starter';
    }

    private deckKeysOf(tier: 'starter' | 'full'): string[] | undefined {
        return tier === 'starter' ? Progress.deckKeys() : undefined;
    }

    /** 首局教学：只有第一次单人局、还没走过教学时才开 */
    private tutorShouldRun(): boolean {
        return this.mode === 'solo' && this.playCount() === 0 && !Progress.tutorDone();
    }

    /** 教学三步：看牌 → 动手 → 交回合。顺序约束但不强制，任何一步完成就往前推 */
    private tutorTick() {
        if (!this.tutorOn) return;
        if (!this.tutorStep.look || !this.tutorStep.act || !this.tutorStep.end) return;
        this.finishTutor(false);
    }

    private finishTutor(skipped: boolean) {
        if (!this.tutorOn) return;
        this.tutorOn = false;
        Progress.setTutorDone();
        this.infoText = skipped
            ? '教学已跳过。规则随时可查：出牌 → 选目标 → 确认。'
            : '你会出牌和抢灯了。把这一局打完，下一局开始「鸣灯宣告」：先宣布要熄灭谁，兑现摸牌、落空弃牌。';
        this.tutorBanner(skipped ? '教学跳过' : '教学完成');
        Sfx.play(skipped ? 'deny' : 'win');
        this.queueRender();
    }

    private tutorBanner(text: string) {
        if (!this.bannerLayer || !this.bannerLayer.isValid) return;
        const w = 260, h = 40;
        const n = uiNode(this.bannerLayer, 'tutorBanner', w, h);
        n.setPosition(0, 160);
        const g = n.addComponent(Graphics) as any;
        g.fillColor = color('#0a1216', 190);
        g.roundRect(-w / 2, -h / 2, w, h, 8);
        g.fill();
        g.strokeColor = color(T.good, 230);
        g.lineWidth = 1.6;
        g.stroke();
        label(n, text, 18, '#c8ebc4', 200, 26, 'center').node.setPosition(0, 0);
        const op = n.addComponent(UIOpacity);
        op.opacity = 0;
        tween(op).to(0.18, { opacity: 255 }).delay(0.9).to(0.34, { opacity: 0 }).start();
        tween(n)
            .to(0.24, { position: new Vec3(0, 148, 0) }, { easing: 'quadOut' })
            .delay(0.96)
            .call(() => { if (n.isValid) n.destroy(); })
            .start();
    }

    /** 局内教练条：只在教学局出现，压在灯塔面板上方的空档里（座位 2 底边 174、灯塔顶边 72） */
    private renderTutor() {
        if (!this.tutorOn || !this.tableLayer) return;
        const steps = [
            { k: 'look', t: '点一张手牌，先看清它是什么' },
            { k: 'act', t: '把牌打出去，或点「泼油」抢一次灯' },
            { k: 'end', t: '点「结束出牌」，把回合交出去' }
        ];
        let cur = steps.length;
        for (let i = 0; i < steps.length; i++) { if (!this.tutorStep[steps[i].k]) { cur = i; break; } }
        const w = 900, h = 34;
        const bar = panel(this.tableLayer, w, h, '#0b1a17', 232, 9);
        setPos(bar, 0, 122);
        const head = cur < steps.length ? `教学 ${cur + 1}/${steps.length} · ${steps[cur].t}` : '教学完成';
        label(bar, head, 13, cur < steps.length ? '#e3c37a' : T.good, 560, 26, 'left', true).node.setPosition(-170, 0);
        for (let i = 0; i < steps.length; i++) {
            const done = !!this.tutorStep[steps[i].k];
            const dot = uiNode(bar, `tutorDot${i}`, 14, 14);
            setPos(dot, 240 + i * 22, 0);
            const g = dot.addComponent(Graphics) as any;
            g.fillColor = color(done ? T.good : '#2b3a3a', 255);
            g.circle(0, 0, 5);
            g.fill();
        }
        const skip = button(bar, '跳过教学', 84, 24, '#22302f', () => this.finishTutor(true), 11, T.body);
        setPos(skip.node, 392, 0);
    }

    /** 开局页的临时提示条（局内信息条只在牌桌上有，开局页另开一条） */
    private setupToast(text: string) {
        if (!this.setupLayer) return;
        const n = label(this.setupLayer, text, 13.5, T.accent, 760, 30, 'center', true);
        setPos(n.node, 190, -372);
        const node = n.node;
        this.scheduleOnce(() => { if (node && node.isValid) node.destroy(); }, 2.2);
    }

    private showSetup() {
        if (!this.setupLayer) return;
        this.gameLayer && (this.gameLayer.active = false);
        this.modalLayer && (this.modalLayer.active = false);
        this.gateLayer && (this.gateLayer.active = false);
        this.setupLayer.active = true;
        clearNode(this.setupLayer);
        // 从牌桌退回开局页时，2.8 秒的身份条可能还没走完，会悬在角色网格上
        this.bannerLayer && clearNode(this.bannerLayer);

        const tier = this.deckTier();
        const deckKeys = this.deckKeysOf(tier);
        const deckCount = deckKeys
            ? deckKeys.reduce((n: number, k: string) => n + (FH.CARDS[k].copies || 0), 0)
            : Object.keys(FH.CARDS).reduce((n: number, k: string) => n + (FH.CARDS[k].copies || 0), 0);
        label(this.setupLayer, '雾港 · 暗潮', 44, T.text, 660, 58, 'left').node.setPosition(-470, 385);
        label(this.setupLayer, `四身份 · 24 名角色 · ${deckKeys ? deckKeys.length : Object.keys(FH.CARDS).length} 种牌 ${deckCount} 张 · 灯油正在耗尽`, 15, T.body, 660, 30, 'left').node.setPosition(-470, 345);

        // 顶部状态条：左边这条局的灯务令，右边航程进度（两件事都在开始前要看见）
        const statusBar = panel(this.setupLayer, 980, 28, '#0d171d', 236, 10);
        setPos(statusBar, 190, 411);
        const orderId = Progress.order();
        const orderDef = orderId ? orderById(orderId) : null;
        const tutorPending = this.tutorShouldRun();
        const orderLeft = orderDef
            ? `灯务令 · ${orderDef.title}`
            : tutorPending
                ? '灯务令 · 首局教学（第 2 局起可选）'
                : '灯务令 · 未领取（在左下选一条）';
        label(statusBar, orderLeft, 12.5, orderDef ? T.accentSoft : T.faint, 600, 24, 'left', true).node.setPosition(-180, 0);
        const playedNow = Progress.plays();
        const offerNow = Progress.offer();
        const cycleNow = playedNow - Progress.claims() * Progress.step();
        const voyageRight = offerNow
            ? `航程 补给待领 · 已打 ${playedNow} 局`
            : Progress.allUnlocked() && !offerNow && !Progress.order()
                ? `航程 已打 ${playedNow} 局`
                : Progress.allUnlocked()
                    ? `航程 已打 ${playedNow} 局 · 牌已全解锁`
                    : `航程 已打 ${playedNow} 局 · 再打 ${Progress.step() - (cycleNow % Progress.step())} 局给补给`;
        // 有令时状态条右端多一颗「换令」：令里有两条要看身份，开局前不知道身份，必须留一个改口的入口
        // 不跟补给二选一抢位：领补给那一刻正是最想换令的时候，两颗一起给
        const canSwap = !!orderDef;
        // 让出按钮位置后右侧只剩 230 宽：带令时去掉「航程 」前缀，两行字都不许挤
        const voyageText = canSwap && voyageRight.indexOf('航程 补给待领') === 0
            ? voyageRight.replace('航程 ', '')
            : canSwap
                ? voyageRight.replace('航程 已打', '已打').replace(' · 牌已全解锁', ' · 全解锁')
                : voyageRight;
        label(statusBar, voyageText, canSwap ? 11 : 12, offerNow ? T.accentSoft : T.dim, canSwap ? 230 : 360, 24, 'right', true)
            .node.setPosition(canSwap ? 205 : 300, 0);
        if (canSwap) {
            const swapped = !Progress.canSwap();
            const sw = button(statusBar, swapped ? '本局已换' : '换令', 96, 24,
                swapped ? '#1a232a' : '#22303a', () => this.swapOrder(orderDef), 11.5,
                swapped ? '#5d6b70' : T.body);
            setPos(sw.node, 396, 0);
        }

        const side = panel(this.setupLayer, 380, 640, '#101a20', 238);
        setPos(side, -540, -8);
        label(side, '对局模式', 18, T.accent, 320, 28, 'left').node.setPosition(0, 285);
        const soloBtn = button(side, this.mode === 'solo' ? '单人 · 人机局' : '单人 · 人机局', 300, 42, this.mode === 'solo' ? '#3b4a39' : T.btnBase, () => {
            this.mode = 'solo';
            this.showSetup();
        }, 15);
        setPos(soloBtn.node, 0, 235);
        const localBtn = button(side, '本机 · 四人热座', 300, 42, this.mode === 'local' ? '#3b4a39' : T.btnBase, () => {
            this.mode = 'local';
            this.showSetup();
        }, 15);
        setPos(localBtn.node, 0, 185);

        label(side, this.mode === 'solo' ? '你执掌一名角色，其余三人由 AI 接管。' : '四名玩家轮流使用同一台设备，传屏后再看手牌。', 12, T.dim, 320, 48, 'left', true).node.setPosition(0, 132);
        label(side, '本局角色', 16, T.accent, 320, 26, 'left').node.setPosition(0, 82);
        const pickName = this.mode === 'local' ? '随机分配 4 名角色' : `${FH.CHARACTERS[this.selectedChar].name} · ${FH.CHARACTERS[this.selectedChar].title}`;
        label(side, pickName, 16, '#efe4ce', 160, 28, 'left').node.setPosition(-80, 50);

        // 牌堆档位：默认前 2 局精简，点一下手动切换（切过之后就一直听玩家的）
        const deckBtn = button(side, tier === 'starter' ? `牌堆 精简 ${Progress.deckKeys().length} 种` : `牌堆 完整 ${Object.keys(FH.CARDS).length} 种`,
            134, 34, tier === 'starter' ? '#2b3a33' : T.btnBase, () => {
                this.deckPref = this.deckTier() === 'starter' ? 'full' : 'starter';
                Sfx.play('draw');
                this.showSetup();
            }, 12);
        setPos(deckBtn.node, 93, 50);

        // 航程与令的进度都搬到顶部状态条了，这里留一行呼吸空间
        const start = button(side, this.mode === 'local' ? '开始四人热座' : '进入雾港', 300, 52, '#7a6038', () => this.startGame(), 19, T.btnText);
        setPos(start.node, 0, -18);

        const rules = button(side, '查看规则 / 卡牌说明', 300, 38, T.btnBase, () => this.showRules(), 14);
        setPos(rules.node, 0, -78);

        const offer = offerNow;
        if (offer) {
            // 补给待领：把提示块换成二选一（只在这一屏出现，选完就恢复提示）
            const boxH = offer.card ? 180 : 130;
            const box = panel(side, 320, boxH, '#131f19', 240, 8);
            setPos(box, 0, -218);
            label(box, offer.card ? '航程补给 · 二选一' : '航程补给 · 只剩祝福', 14, T.accent, 292, 22, 'left').node.setPosition(0, boxH / 2 - 22);
            label(box, offer.card ? `还剩 ${offer.left} 张牌没解锁` : '阶梯牌已全部解锁', 11, T.dim, 292, 18, 'left').node.setPosition(0, boxH / 2 - 44);
            if (offer.card) {
                const cardName = FH.CARDS[offer.card].name;
                const b1 = button(box, `解锁「${cardName}」`, 288, 42, '#3b4a39', () => {
                    Progress.claimCard();
                    Sfx.play('win');
                    this.showSetup();
                    this.setupToast(`已解锁「${cardName}」：精简牌堆从 ${(Progress.deckKeys().length)} 种起，这张会被发进来。`);
                }, 13, '#f0e6cf');
                setPos(b1.node, 0, boxH / 2 - 82);
            }
            const b2 = button(box, '换一次余烬祝福（下局体力 +1）', 288, 42, T.btnBase, () => {
                Progress.claimBlessing();
                Sfx.play('heal');
                this.showSetup();
                this.setupToast('已领取余烬祝福：下一局体力上限 +1。');
            }, 12);
            setPos(b2.node, 0, offer.card ? boxH / 2 - 130 : -20);
        } else if (!orderDef && !tutorPending) {
            // 没有待领补给、也还没接令：把这一格用来选一条灯务令
            const box = panel(side, 320, 200, '#141a20', 240, 8);
            setPos(box, 0, -222);
            label(box, '灯务令 · 选一条', 14, T.accentSoft, 292, 22, 'left').node.setPosition(0, 82);
            label(box, '完成后多换一次航程补给', 11, T.dim, 292, 18, 'left').node.setPosition(0, 61);
            pick3(playedNow).forEach((o: any, i: number) => {
                const b = button(box, o.title, 288, 40, '#1e2b28', () => {
                    Progress.setOrder(o.id);
                    Sfx.play('draw');
                    this.showSetup();
                    this.setupToast(`已接下灯务令：${o.title}。${o.hint || ''}`);
                }, 12.5, '#dfe8e2');
                setPos(b.node, 0, 34 - i * 46);
            });
        } else {
            const bonusTip = EmberMeta.pending(this.mode, 0) ? '\n· 余烬祝福生效：本局体力上限 +1。' : '';
            // 教学局的提示只讲三步，别把六条完整规则一起塞给第一次打开的人
            const bodyTip = tutorPending
                ? '提示：\n· 首局是教学局：只发 击 / 挡 / 药 三种牌。\n· 三步：点手牌看说明 → 点角色选目标 → 确认出牌；\n  不想出牌就点「泼油」抢一次灯，再「结束出牌」。\n· 鸣灯宣告、灯务令、航程补给从第二局起陆续开放。'
                : '提示：\n· 悬停手牌看说明，点击选牌。\n· 选牌后点击高亮角色确认目标。\n· 出牌阶段可“泼油 / 续灯”，抢灯或护灯。\n· 灯灭且纵火者存活＝纵火者胜，议长须守灯。\n· 首位阵亡者可进入“余烬暗室”塔防。\n· 每 3 局发一次航程补给，二选一。';
            // 高度按行数算，并把整块居中在「查看规则」按钮与面板底沿之间：固定高度会在短文案时留一大片空
            const tipText = bodyTip + bonusTip;
            const tipH = tipText.split('\n').length * 18 + 20;
            label(side, tipText, 12, '#91a8ae', 320, tipH, 'left', true).node.setPosition(0, -213);
        }

        // 角色详情条
        const detail = panel(this.setupLayer, 980, 86, '#0d171d', 235, 10);
        setPos(detail, 190, 345);
        const c = FH.CHARACTERS[this.selectedChar];
        const skillText = (c.skills || []).map((sid: string) => {
            const s = FH.SKILLS[sid];
            return `${s.name}（${s.type === 'locked' ? '锁定' : s.type === 'active' ? '主动' : '触发'}）`;
        }).join(' · ');
        label(detail, `${c.name} · ${c.title}    体力 ${c.maxHp}    ${skillText}`, 13, '#d9c9a6', 940, 30, 'left').node.setPosition(0, 18);
        label(detail, `“${c.quote}”  ${c.lore || ''}`, 12, T.dim, 940, 34, 'left', true).node.setPosition(0, -16);

        // 24 人网格
        const ids = Object.keys(FH.CHARACTERS);
        const cols = 6;
        const cw = 148, ch = 142;
        const startX = -270 + cw / 2;
        const startY = 218;
        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            const row = Math.floor(i / cols);
            const col = i % cols;
            this.makeCharCard(this.setupLayer, id, startX + col * (cw + 7), startY - row * (ch + 12), cw, ch, id === this.selectedChar && this.mode === 'solo');
        }
    }

    private makeCharCard(parent: Node, id: string, x: number, y: number, w: number, h: number, selected: boolean) {
        const c = FH.CHARACTERS[id];
        // 角色卡骨架来自 CharCard 预制体，选中态只改配色
        let n = charCard(parent, w, h, selected ? '#213638' : '#111c22', selected ? T.accentSoft : '#33434b', selected);
        if (n) {
            n.name = `char_${id}`;
            setPos(n, x, y);
        } else {
            n = uiNode(parent, `char_${id}`, w, h);
            setPos(n, x, y);
            const g = n.addComponent(Graphics) as any;
            g.fillColor = color(selected ? '#213638' : '#111c22', 238);
            g.strokeColor = color(selected ? T.accentSoft : '#33434b', selected ? 255 : 170);
            g.lineWidth = selected ? 2 : 1;
            g.roundRect(-w / 2, -h / 2, w, h, 10);
            g.fill();
            g.stroke();
        }

        const frame = this.frames[id] || null;
        let portrait = n.getChildByName('Portrait');
        if (portrait) {
            const put = portrait.getComponent(UITransform);
            if (put) put.setContentSize(64, 52);
            const sp = portrait.getComponent(Sprite);
            if (sp) sp.spriteFrame = frame;
            setPos(portrait, 0, 39);
        } else {
            portrait = spriteNode(n, 64, 52, frame, '#1d2a31');
            setPos(portrait, 0, 39);
        }
        if (!frame) {
            label(portrait, c.name.slice(0, 1), 22, '#7f959c', 58, 44, 'center').node.setPosition(0, 0);
        }
        this.seatField(n, 'CName', c.name, 16, T.text, w - 12, 22, 'center', 0, -2);
        this.seatField(n, 'Title', c.title, 11, '#8ea4aa', w - 12, 18, 'center', 0, -20);
        this.seatField(n, 'Meta', `♥ ${c.maxHp}   ${(c.skills || []).map((sid: string) => FH.SKILLS[sid].name).join(' · ')}`, 10, '#c8b58b', w - 8, 18, 'center', 0, -37);
        this.seatField(n, 'Hint', this.mode === 'local' ? '随机池' : (selected ? '已选择' : '点击选择'), 10, selected ? T.accentSoft : T.faint, w - 12, 16, 'center', 0, -56);

        n.on(Node.EventType.TOUCH_END, (e: any) => {
            if (e && e.propagationStopped) return;
            if (e) e.propagationStopped = true;
            if (this.mode === 'local') {
                this.infoText = '本机四人局会从 24 名角色中随机抽取 4 名；如需指定角色，请切换单人人机局。';
                return;
            }
            this.selectedChar = id;
            this.showSetup();
        });
    }

    private startGame() {
        if (!this.setupLayer) return;
        const ids = Object.keys(FH.CHARACTERS);
        const shuffle = (arr: any[]) => {
            const a = arr.slice();
            for (let i = a.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [a[i], a[j]] = [a[j], a[i]];
            }
            return a;
        };

        const roleOrder = shuffle(FH.ROLE_ORDER.slice());
        let chars: string[];
        const tutor = this.tutorShouldRun();
        if (this.mode === 'solo') {
            chars = [this.selectedChar, ...shuffle(ids.filter((x: string) => x !== this.selectedChar)).slice(0, 3)];
        } else {
            chars = shuffle(ids).slice(0, 4);
        }
        const names = this.mode === 'solo' ? ['你', '鸦影', '铁面', '渡客'] : ['玩家一', '玩家二', '玩家三', '玩家四'];
        // 同桌三家的性子是固定的：鸦影压得凶、铁面留牌守灯、渡客爱赌大的。玩家能读人，AI 也不再是同一份拷贝
        const PERSONA_BY_NAME: any = { 鸦影: 'fierce', 铁面: 'steady', 渡客: 'gambler' };
        const players = chars.map((charId, i) => ({
            idx: i,
            charId,
            name: names[i],
            role: roleOrder[i],
            isAI: this.mode === 'solo' ? i !== 0 : false,
            persona: this.mode === 'solo' ? (PERSONA_BY_NAME[names[i]] || 'balanced') : 'balanced',
            emberBonus: EmberMeta.consume(this.mode === 'solo' ? 'solo' : 'local', i)
        }));
        if (tutor) {
            // 教学局：你固定是议长（目标清楚：守灯），另外三人洗牌分配，且只发 击/挡/药
            const rest = shuffle(FH.ROLE_ORDER.filter((r: string) => r !== 'lord'));
            players[0].role = 'lord';
            for (let i = 1; i < players.length; i++) players[i].role = rest[i - 1];
        }

        const game: any = new (Game as any)({
            mode: this.mode,
            players,
            oilEnabled: true,
            oil: 8,
            seed: (Date.now() & 0x7fffffff),
            deckKeys: tutor ? (FH.TUTOR_KEYS as string[]) : this.deckKeysOf(this.deckTier())
        });
        this.game = game;
        this.tutorGame = tutor;
        this.tutorOn = tutor;
        this.tutorStep = { look: false, act: false, end: false };
        this.local = this.mode === 'local';
        this.viewer = 0;
        this.pending = null;
        this.selected = null;
        this.chosen = [];
        this.needCards = 0;
        this.skillId = null;
        this.resultShown = false;
        game.io = this.makeIO(game);

        this.setupLayer.active = false;
        this.gameLayer && (this.gameLayer.active = true);
        this.modalLayer && (this.modalLayer.active = false);
        this.gateLayer && (this.gateLayer.active = false);
        this.infoText = tutor
            ? '教学局 · 你执掌议长，牌堆只有击/挡/药 · 先点一张手牌看说明。'
            : (this.mode === 'local' ? '传屏后由当前玩家操作。' : '你的回合：点击手牌出牌。');
        // 新局重置反馈基线，避免开局就冒一堆飘字
        this.prevHp = [];
        this.prevOil = -1;
        this.prevHand = new Map();
        this.prevHandViewer = -1;
        this.prevRound = 0;
        this.seatNodes = [];
        this.pendingIdentity = true;
        this.identityQueued = false;
        this.orderFired = false;
        this.orderBannerQueued = null;
        this.renderGame();

        game.run().then((s: any) => {
            if (!this.resultShown) this.showResult(s);
        }).catch((e: any) => {
            console.error('[WJ] game run error', e);
            this.infoText = '牌局出现异常，请重新开局。';
            this.queueRender();
        });
    }

    /* ================= IO 桥 ================= */

    private makeIO(game: any) {
        return {
            request: async (req: any) => {
                const p = game.s.players[req.player];
                // 教学局：鸣灯 / 低语不进教学范围，直接按“不宣告、不递牌”结算，别让第一次打开的人连点两个弹窗
                if (this.tutorOn && (req.type === 'vow' || req.type === 'whisper')) return {};
                if (p && p.isAI) {
                    // AI 思考：原来 180 + 步数×2、上限 650ms，四家轮一圈就是 2 秒多纯等
                    await this.sleep(Math.min(420, 130 + game.s.turnNo) / this.speed);
                    try {
                        return AI.decide(game, req);
                    } catch (e) {
                        console.error('[WJ] AI error', e, req);
                        return this.fallbackAI(req);
                    }
                }
                await this.ensureViewer(req.player);
                // 鸣灯 / 低语第一次露面时先讲清代价，讲过一次就不再打扰
                if ((req.type === 'vow' || req.type === 'whisper') && !Progress.tipDone(req.type)) {
                    await this.showMechTip(req.type);
                    Progress.setTipDone(req.type);
                }
                return new Promise((resolve: any) => {
                    this.pending = { req, resolve };
                    this.selected = null;
                    this.chosen = [];
                    this.needCards = 0;
                    this.skillId = null;
                    this.infoText = this.promptFor(req);
                    this.queueRender();
                    if (req.type === 'playAction') {
                        this.closeModal();
                        // playAction 不弹窗，直接操作牌桌
                    } else {
                        this.showModal(req);
                    }
                });
            },
            notify: (ev: any) => {
                this.onNotify(ev);
            },
            pause: (ms: number) => this.sleep((ms || 0) / this.speed)
        };
    }

    private fallbackAI(req: any): any {
        if (req.type === 'yesNo') return { yes: true };
        if (req.type === 'choice') return { id: req.options && req.options[0] ? req.options[0].id : null };
        if (req.type === 'chooseCards') return { cardIds: [] };
        if (req.type === 'pickCard') return req.zones && req.zones[0] ? { zone: req.zones[0].zone, slot: req.zones[0].slot } : null;
        if (req.type === 'chooseTake') return { cardIds: req.cards && req.cards[0] ? [req.cards[0].id] : [] };
        if (req.type === 'viewHand') return { cardId: null };
        if (req.type === 'respond') return null;
        return { end: true };
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, Math.max(0, ms || 0)));
    }

    private async ensureViewer(idx: number) {
        if (!this.local) {
            this.viewer = 0;
            return;
        }
        if (idx === this.viewer) return;
        await this.showGate(idx);
        this.viewer = idx;
        this.pendingIdentity = true; // 传屏结束后，接过设备的人先看清自己是谁
    }

    private showGate(idx: number): Promise<void> {
        return new Promise(resolve => {
            if (!this.gateLayer) { resolve(); return; }
            this.stashBanners();
            this.gateLayer.active = true;
            clearNode(this.gateLayer);
            const shade = uiNode(this.gateLayer, 'GateShade', 1600, 900);
            shade.addComponent(BlockInputEvents);
            const g = shade.addComponent(Graphics) as any;
            g.fillColor = color('#050a0d', 255);
            this.fillScreenRect(g);
            g.fill();
            const p = this.game ? this.game.s.players[idx] : null;
            label(this.gateLayer, '雾港 · 传屏', 34, T.accent, 600, 54, 'center').node.setPosition(0, 240);
            label(this.gateLayer, `${p ? p.name : '下一位'} · 请接过设备`, 22, T.text, 700, 44, 'center').node.setPosition(0, 150);
            label(this.gateLayer, '上一位玩家的手牌与技能栏已隐藏。\n请确认周围玩家没有偷看，再点击下方按钮。', 14, T.dim, 720, 80, 'center', true).node.setPosition(0, 50);
            const b = button(this.gateLayer, '我准备好了', 260, 56, '#7a6038', () => {
                this.gateLayer && (this.gateLayer.active = false);
                clearNode(this.gateLayer);
                resolve();
            }, 19, T.btnText);
            setPos(b.node, 0, -90);
        });
    }

    private promptFor(req: any): string {
        const p = this.game ? this.game.s.players[req.player] : null;
        if (req.type === 'playAction') return `${p ? p.name : ''} 的出牌阶段：点击手牌出牌，或点击“结束出牌”。`;
        if (req.type === 'respond') {
            if (req.need === 'block') return '请响应：打出一张「挡」抵消「击」，或选择不响应。';
            if (req.need === 'strike') return '决斗中：打出一张「击」，否则受到伤害。';
            if (req.need === 'heal') return '有人濒死：是否打出一张「药」救援？';
            return '请作出响应。';
        }
        if (req.type === 'chooseCards') return `${req.reason || '选择卡牌'}：请选择 ${req.count || 1} 张牌。`;
        if (req.type === 'viewHand') return req.text || '观看手牌。';
        if (req.type === 'chooseTake') return req.text || '选择获得的牌。';
        if (req.type === 'pickCard') return req.reason || '选择一张牌。';
        if (req.type === 'choice') return req.text || '请选择。';
        if (req.type === 'yesNo') return req.text || '请选择是 / 否。';
        if (req.type === 'vow') return '鸣灯：公开指定一个本回合要伤到的目标。';
        if (req.type === 'whisper') return '低语：向一名存活者递出一张手牌。';
        return '请操作。';
    }

    private onNotify(ev: any) {
        if (!this.game) return;
        if (ev && ev.type === 'gameStart') this.infoText = '对局开始。';
        if (ev && ev.type === 'turnStart') {
            const p = this.game.s.players[ev.player];
            if (p) this.infoText = `第 ${ev.round || this.game.s.round} 轮 · ${p.name} 的回合`;
        }
        if (ev && ev.type === 'dying') {
            const p = this.game.s.players[ev.player];
            if (p) this.infoText = `${p.name} 濒死，等待「药」。`;
        }
        if (ev && ev.type === 'win') this.infoText = ev.winner ? ev.winner.text : '牌局结束';
        if (ev && ev.type === 'death') Sfx.play('death');
        if (ev && ev.type === 'vow') {
            const p = this.game.s.players[ev.player];
            const t = this.game.s.players[ev.target];
            if (p && t) this.infoText = `${p.name} 鸣灯宣告：本轮要熄灭 ${t.name} 的灯。`;
        }
        if (ev && ev.type === 'vowSettle') {
            const p = this.game.s.players[ev.player];
            if (p) this.infoText = `${p.name} 的鸣灯${ev.kept ? '兑现，摸一张牌' : '落空，弃一张牌'}。`;
        }
        if (ev && ev.type === 'whisper') {
            const from = this.game.s.players[ev.from];
            const to = this.game.s.players[ev.to];
            const cname = ev.card ? FH.CARDS[ev.card.key].name : '一张牌';
            if (from && to) this.infoText = `${from.name} 低语 ${to.name}：递出「${cname}」，全场可见。`;
        }
        this.queueRender();
    }

    private queueRender() {
        if (this.renderQueued) return;
        this.renderQueued = true;
        this.scheduleOnce(() => {
            this.renderQueued = false;
            this.renderGame();
        }, 0.06);
    }

    /* ================= 牌桌渲染 ================= */

    private seatPos(i: number): [number, number] {
        switch (i) {
            case 0: return [0, -160];
            case 1: return [-470, 35];
            case 2: return [0, 235];
            case 3: return [470, 35];
            default: return [0, 0];
        }
    }

    private seatLabel(i: number): string {
        if (i === this.viewer) return '你';
        if (i === (this.viewer + 1) % 4) return '下家';
        if (i === (this.viewer + 2) % 4) return '对家';
        return '上家';
    }

    private cycleSpeed() {
        const i = WJGame.SPEEDS.indexOf(this.speed);
        this.speed = WJGame.SPEEDS[(i + 1) % WJGame.SPEEDS.length];
        try { localStorage.setItem('wj_speed', String(this.speed)); } catch (e) { /* noop */ }
        this.infoText = `节奏 ×${this.speed}：只影响 AI 思考与过场停顿，出牌、结算等规则不变。`;
        Sfx.play('draw');
        this.queueRender();
    }

    private renderGame() {
        if (!this.game || !this.gameLayer || !this.gameLayer.active) return;
        this.stopPulses();
        clearNode(this.headerLayer);
        clearNode(this.tableLayer);
        clearNode(this.handLayer);
        clearNode(this.skillLayer);
        clearNode(this.logLayer);
        this.hideCardTip();

        const s = this.game.s;
        const me = s.players[this.viewer];
        const current = s.players[s.current];
        const header = panel(this.headerLayer, 1400, 58, T.panelInk, 220, 8);
        setPos(header, 0, 398);
        // 顶栏内容带：与 1400 宽面板对齐（左右各留 24 内边距），左右端点锚定，不用居中漂移
        label(header, `雾港 · 暗潮    第 ${s.round} 轮    ${current ? current.name + ' 的回合' : ''}`, 20, T.accent, 700, 34, 'left', true).node.setPosition(-326, 0);
        this.oilLabel = label(header, `牌堆 ${s.deck.length}  ·  弃牌 ${s.discard.length}  ·  灯油 ${s.oil}/${s.oilMax}${s.oil <= 0 ? '（已耗尽）' : ''}`, 15, T.body, 520, 30, 'right', true);
        this.oilLabel.node.setPosition(416, 0);

        const promptBar = panel(this.headerLayer, 1120, 36, '#111c22', 230, 8);
        setPos(promptBar, 0, 350);
        // 灯务令进度：接了令才占位置，挂在提示条左端（和节奏开关同一条带，不额外堆一层浮字）
        const ord = this.activeOrder();
        const ordState = ord ? this.orderState(ord) : null;
        if (ord && ordState) {
            label(promptBar, this.infoText, 13, '#d8c59e', 690, 30, 'center', true).node.setPosition(-12, 0);
            const done = ordState.ok;
            const chip = button(promptBar, `灯务令 · ${ordState.prog || ord.title}`, 184, 26,
                done ? '#4a3a1f' : '#22303a', () => this.showOrderModal(ord, ordState), 11.5,
                done ? '#f2d493' : T.body);
            setPos(chip.node, -452, 0);
        } else {
            label(promptBar, this.infoText, 13, '#d8c59e', 880, 30, 'center', true).node.setPosition(-112, 0);
        }
        // 灯油账本：把散在日志里的公开动作（谁泼油 / 谁续灯 / 谁鸣灯兑现）变成一张能翻的账
        const led = button(promptBar, '灯油账本', 76, 26, '#22303a', () => this.showOilLedger(), 11.5, T.body);
        setPos(led.node, 374, 0);
        // 节奏开关：挂在提示条右端（和提示条同一条带，比悬在屏幕角落更像控件）
        const spBtn = button(promptBar, `节奏 ×${this.speed}`, 88, 26, '#22303a', () => this.cycleSpeed(), 12, T.body);
        setPos(spBtn.node, 500, 0);

        // 令达成的那一帧给一次明确反馈：芯片变金 + 一条横幅 + 音效，之后不再重复
        if (ord && ordState && ordState.ok && !this.orderFired) {
            this.orderFired = true;
            this.infoText = `灯务令达成：${ord.title} · 航程补给 +1`;
            const txt = `灯务令达成 · ${ord.title}`;
            // 弹窗开着时横幅会被压在下面，先记账，关掉弹窗再放，不能让“达成”这个瞬间被吞掉
            if (this.modalLayer && this.modalLayer.active) this.orderBannerQueued = txt;
            else this.orderBanner(txt);
            Sfx.play('win');
        }

        for (let i = 0; i < 4; i++) this.renderSeat(i);
        if (this.tutorOn) this.renderTutor();

        // 轮次推进：换轮时给一条短横幅，让节奏有“翻页”的感觉（开局第一轮不报）
        if (s.round !== this.prevRound) {
            if (this.prevRound > 0 && !s.winner) this.roundBanner(s.round);
            this.prevRound = s.round;
        }
        // 开局身份条：只在每局第一次“看得见牌桌”的渲染上出现，2.8 秒自动收走，不挡操作
        if (this.pendingIdentity && !(this.modalLayer && this.modalLayer.active)) {
            this.pendingIdentity = false;
            this.identityBanner(me);
        }

        // 中央状态
        const center = panel(this.tableLayer, 300, 104, '#0c161c', 220, 10);
        this.centerPanel = center;
        setPos(center, 0, 20);
        label(center, '灰潮灯塔', 20, T.loyal, 260, 26, 'center').node.setPosition(0, 28);
        label(center, `当前：${current ? current.name : '—'}`, 13, T.text, 260, 22, 'center').node.setPosition(0, 4);
        label(center, `灯油 ${s.oil}  ·  死亡 ${s.players.filter((p: any) => !p.alive).length}`, 12, T.dim, 260, 20, 'center').node.setPosition(0, -18);
        // 灯灭的后果取决于纵火者还在不在：还在就是纵火者直接胜，不在才回到掉血
        const rebelAlive = s.players.some((p: any) => p.role === 'rebel' && p.alive);
        if (s.oilEnabled && s.oil <= 0) {
            label(center, rebelAlive ? '灯已熄：纵火者得手' : '灰潮漫塔：全体 -1，议长再 -1', 11, T.danger, 290, 18, 'center').node.setPosition(0, -40);
        } else if (s.oilEnabled && s.oil <= 3) {
            label(center, rebelAlive ? `灯将熄：只剩 ${s.oil} 点，灭灯纵火者即胜` : `灯将熄：只剩 ${s.oil} 点，归零即漫塔`, 11, '#e0a86a', 290, 18, 'center').node.setPosition(0, -40);
            // 灯油告急：中央灯塔整块红光呼吸，眼睛在手上也能被余光提醒
            this.breathe(center, 300, 104, T.danger, 6, 45, 220, 0.62);
        } else if (s.oilEnabled) {
            label(center, rebelAlive ? '灯还亮着：灯灭则纵火者得手' : '灯还亮着：灯灭后议长额外失血', 11, T.dim, 290, 18, 'center').node.setPosition(0, -40);
        }

        this.renderHand(me);
        this.renderSkills(me);
        this.renderLog();
        this.renderActions(me);
        this.feedFx();
    }

    /* ================= 呼吸脉冲（当前行动者 / 灯油告急） ================= */

    private stopPulses() {
        this.pulseOps.forEach((op) => {
            if (op && op.isValid) {
                Tween.stopAllByTarget(op);
                op.opacity = 0; // 停在呼吸中途会留一圈亮描边，直接压黑
            }
        });
        this.pulseOps = [];
        // 兜底：透明度组件可能已被换掉/回收，按名字把残留的呼吸环整颗隐藏
        if (this.tableLayer && this.tableLayer.isValid) {
            const rings: Node[] = [];
            const walk = (n: Node) => {
                if (n.name === 'pulseRing') rings.push(n);
                n.children.forEach(walk);
            };
            walk(this.tableLayer);
            rings.forEach((n) => (n.active = false));
        }
    }

    /** 给节点套一圈会呼吸的描边，返回透明度组件（调用方无需管理，renderGame 会统一停掉） */
    private breathe(parent: Node, w: number, h: number, stroke: string, pad = 5, lo = 90, hi = 235, period = 0.85) {
        const ring = uiNode(parent, 'pulseRing', w + pad * 2, h + pad * 2);
        const g = ring.addComponent(Graphics) as any;
        g.strokeColor = color(stroke, 240);
        g.lineWidth = 2.4;
        g.roundRect(-w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad * 2, 13);
        g.stroke();
        const op = ring.addComponent(UIOpacity);
        op.opacity = hi;
        tween(op)
            .repeatForever(tween(op).to(period, { opacity: lo }, { easing: 'sineInOut' }).to(period, { opacity: hi }, { easing: 'sineInOut' }))
            .start();
        this.pulseOps.push(op);
        return op;
    }

    private feedFx() {
        const s = this.game.s;
        // 体力变化飘字：只对“看得见”的变化冒字，避免换人重绘时满屏乱跳
        s.players.forEach((p: any, i: number) => {
            const prev = this.prevHp[i];
            if (prev != null && prev !== p.hp) {
                const [x, y] = this.seatPos(i);
                const hh = i === 0 ? 132 : 122;
                const up = p.hp > prev;
                this.floatText(up ? `+${p.hp - prev}` : `-${prev - p.hp}`, x, y + hh / 2 + 12, up ? T.good : '#ee8a72', 24);
                if (!up) this.hitSeat(i);
                Sfx.play(up ? 'heal' : 'hit');
            }
            this.prevHp[i] = p.hp;
        });
        // 灯油变化：数字脉冲；降到 3 以下才转红，避免每轮 -1 都闪红
        if (this.prevOil >= 0 && s.oil !== this.prevOil && this.oilLabel && this.oilLabel.isValid) {
            const down = s.oil < this.prevOil;
            Sfx.play('oil');
            const n = this.oilLabel.node;
            const tint = !down ? T.good : (s.oil <= 3 ? '#e08a6a' : null);
            if (tint) this.oilLabel.color = color(tint);
            tween(n)
                .to(0.12, { scale: new Vec3(1.12, 1.12, 1) })
                .to(0.18, { scale: new Vec3(1, 1, 1) })
                .call(() => {
                    if (tint && this.oilLabel && this.oilLabel.isValid) this.oilLabel.color = color(T.body);
                })
                .start();
        }
        this.prevOil = s.oil;
    }

    private floatText(text: string, x: number, y: number, col: string, size = 28) {
        if (!this.fxLayer || !this.fxLayer.isValid) return;
        const l = label(this.fxLayer, text, size, col, 160, 40, 'center');
        l.node.setPosition(x, y);
        const op = l.node.addComponent(UIOpacity);
        op.opacity = 0;
        tween(op).to(0.08, { opacity: 255 }).delay(0.55).to(0.35, { opacity: 0 }).start();
        tween(l.node)
            .to(0.85, { position: new Vec3(x, y + 40, 0) }, { easing: 'quadOut' })
            .call(() => { if (l.node && l.node.isValid) l.node.destroy(); })
            .start();
    }

    /** 受击：席位卡左右一抖 + 一层红闪，不看日志也知道谁掉血了 */
    private hitSeat(i: number) {
        const n = this.seatNodes[i];
        if (!n || !n.isValid) return;
        const base = n.position.clone();
        Tween.stopAllByTarget(n);
        n.setPosition(base.x, base.y, 0);
        const amp = 6;
        tween(n)
            .to(0.05, { position: new Vec3(base.x + amp, base.y, 0) })
            .to(0.06, { position: new Vec3(base.x - amp, base.y, 0) })
            .to(0.05, { position: new Vec3(base.x + amp * 0.5, base.y, 0) })
            .to(0.06, { position: new Vec3(base.x, base.y, 0) })
            .start();
        const w = i === 0 ? 300 : 240;
        const h = i === 0 ? 132 : 122;
        const flash = uiNode(n, 'hitFlash', w, h);
        const g = flash.addComponent(Graphics) as any;
        g.fillColor = color('#d9503c', 68);
        g.roundRect(-w / 2, -h / 2, w, h, 12);
        g.fill();
        g.strokeColor = color('#ff8a72', 205);
        g.lineWidth = 1.8;
        g.roundRect(-w / 2, -h / 2, w, h, 12);
        g.stroke();
        const op = flash.addComponent(UIOpacity);
        op.opacity = 0;
        tween(op)
            .to(0.06, { opacity: 255 })
            .to(0.28, { opacity: 0 })
            .call(() => { if (flash.isValid) flash.destroy(); })
            .start();
    }

    /* ---------- 灯务令：局内进度与详情 ---------- */

    /** 本局接了令才有（教学局不挂）；判定口径和结算页完全一致，避免“局内说达成、结算说没达成” */
    private activeOrder(): any {
        if (this.tutorOn) return null;
        const id = Progress.order();
        return id ? orderById(id) : null;
    }

    private orderState(ord: any): any {
        const s = this.game && this.game.s;
        if (!s || !ord) return null;
        const me: any = s.players[this.viewer] || s.players[0];
        const mySide = me.role === 'lord' || me.role === 'loyal' ? 'lord' : me.role;
        const ctx = { stat: s.stat || {}, role: me.role, won: !!(s.winner && s.winner.faction === mySide), round: s.round || 0, over: !!s.winner };
        let ok = false;
        let prog = '';
        try { ok = !!ord.test(ctx); prog = ord.prog ? ord.prog(ctx) : ''; } catch (e) { ok = false; }
        return { ok, prog };
    }

    /** 达成瞬间的一条横幅：复用教练条那条空档（y=122），宽度按字数收，2.4 秒自己收走 */
    private orderBanner(text: string) {
        if (!this.bannerLayer || !this.bannerLayer.isValid) return;
        const w = Math.min(560, Math.max(300, Math.round(text.length * 13.5) + 48)), h = 32, y = 122;
        // 骨架来自 Banner 预制体，只有动画和文字是运行时给的
        let n = banner(this.bannerLayer, w, h, '#12201c', 236, T.accentSoft, 230);
        if (n) {
            n.name = 'orderBanner';
            n.setPosition(0, y - 8);
            const t = n.getChildByName('BText');
            const lb = t && t.getComponent(Label);
            if (lb) { lb.string = text; lb.fontSize = 13; lb.lineHeight = 18; lb.color = color(T.accentPale); }
            const sub = n.getChildByName('BSub');
            if (sub) sub.active = false;
        } else {
            n = uiNode(this.bannerLayer, 'orderBanner', w, h);
            n.setPosition(0, y - 8);
            const g = n.addComponent(Graphics) as any;
            g.fillColor = color('#12201c', 236);
            g.roundRect(-w / 2, -h / 2, w, h, 8);
            g.fill();
            g.strokeColor = color(T.accentSoft, 230);
            g.lineWidth = 1.6;
            g.roundRect(-w / 2, -h / 2, w, h, 8);
            g.stroke();
            label(n, text, 13, T.accentPale, w - 32, 22, 'center').node.setPosition(0, 0);
        }
        const op = n.addComponent(UIOpacity);
        op.opacity = 0;
        tween(op).to(0.18, { opacity: 255 }).delay(1.8).to(0.4, { opacity: 0 }).start();
        tween(n).to(0.2, { position: new Vec3(0, y, 0) }, { easing: 'quadOut' })
            .delay(2.1).call(() => { if (n.isValid) n.destroy(); }).start();
    }

    /** 灯油账本：全场公开动作的汇总表（不新增任何隐藏信息，只是替玩家数） */
    private showOilLedger() {
        if (!this.modalLayer || !this.game || !this.game.s) return;
        this.stashBanners();
        this.modalLayer.active = true;
        clearNode(this.modalLayer);
        const shade = uiNode(this.modalLayer, 'LedgerShade', 1600, 900);
        shade.addComponent(BlockInputEvents);
        const sg = shade.addComponent(Graphics) as any;
        sg.fillColor = color(T.scrim, 220);
        this.fillScreenRect(sg);
        sg.fill();

        const s = this.game.s;
        const main = ornatePanel(this.modalLayer, 760, 370, T.panelDeep, 250, 14, T.frame);
        setPos(main, 0, 0);
        label(main, '灯油账本', 19, T.accent, 680, 28, 'center').node.setPosition(0, 140);
        label(main, '全是公开动作——日志里发生过什么，这里替你数清楚。没数到的（低语、递给谁）仍然要靠自己盯。', 11.5, T.faint, 680, 20, 'center').node.setPosition(0, 112);
        const rule = uiNode(main, 'LedgerRule', 680, 2);
        const rg = rule.addComponent(Graphics) as any;
        rg.fillColor = color(T.frame, 180);
        rg.rect(-340, -1, 680, 2);
        rg.fill();
        setPos(rule, 0, 92);

        // 列：名字 / 泼油 / 续灯 / 鸣灯（兑现 · 落空）
        const cx = { name: -270, pour: -40, feed: 70, vow: 210 };
        label(main, '席位', 11, T.faint, 216, 18, 'left').node.setPosition(cx.name, 70);
        label(main, '泼油', 11, T.faint, 90, 18, 'center').node.setPosition(cx.pour, 70);
        label(main, '续灯', 11, T.faint, 90, 18, 'center').node.setPosition(cx.feed, 70);
        label(main, '鸣灯 兑现·落空', 11, T.faint, 170, 18, 'center').node.setPosition(cx.vow, 70);

        s.players.forEach((p: any, i: number) => {
            const y = 44 - i * 30;
            const mine = i === this.viewer;
            const nm = `${p.name}${mine && p.name !== '你' ? '（你）' : ''}${p.alive ? '' : ' · 已沉'}`;
            label(main, nm, 13, mine ? T.text : p.alive ? T.dimAlt : T.faint, 216, 22, 'left').node.setPosition(cx.name, y);
            const st: any = p.stat || {};
            // 泼油偏红、续灯偏青：光看颜色就知道这人是往灯里加水还是往里泼水
            const pour = st.pour || 0;
            const feed = st.feed || 0;
            label(main, String(pour), 13, pour > 0 ? '#df9a86' : T.faint, 90, 22, 'center').node.setPosition(cx.pour, y);
            label(main, String(feed), 13, feed > 0 ? '#8fc3c9' : T.faint, 90, 22, 'center').node.setPosition(cx.feed, y);
            const hit = st.vowHit || 0;
            const miss = st.vowMiss || 0;
            label(main, hit + miss ? `${hit} · ${miss}` : '—', 13, hit >= miss && hit > 0 ? '#cbd8c6' : miss > 0 ? '#c9a79a' : T.faint, 170, 22, 'center').node.setPosition(cx.vow, y);
        });

        label(main, '泼油把灯推向熄灭（灯灭则纵火者得手），续灯把灯拉回来；鸣灯目标被打断不算落空，因此不计入。', 11, T.faint, 680, 20, 'center').node.setPosition(0, -78);
        label(main, '怎么读：160 局实测里，纵火者 96.9% 一次都没续过灯，而“泼油最多的人”只有 30.6% 是他。', 11, T.faint, 680, 20, 'center').node.setPosition(0, -98);
        this.modalButton(main, '知道了', 200, 46, 0, -146, T.btnInk, () => this.closeModal(), 15);
    }

    private showOrderModal(ord: any, state: any) {
        if (!this.modalLayer) return;
        this.stashBanners();
        this.modalLayer.active = true;
        clearNode(this.modalLayer);
        const shade = uiNode(this.modalLayer, 'OrderShade', 1600, 900);
        shade.addComponent(BlockInputEvents);
        const g = shade.addComponent(Graphics) as any;
        g.fillColor = color(T.scrim, 220);
        this.fillScreenRect(g);
        g.fill();

        const main = ornatePanel(this.modalLayer, 700, 330, T.panelDeep, 250, 14, T.frame);
        setPos(main, 0, 0);
        label(main, `灯务令 · ${ord.title}`, 19, T.accent, 620, 28, 'center').node.setPosition(0, 117);
        const rule = uiNode(main, 'OrderRule', 620, 2);
        rule.addComponent(Graphics);
        const rg = rule.getComponent(Graphics) as any;
        rg.fillColor = color(T.frame, 180);
        rg.rect(-310, -1, 620, 2);
        rg.fill();
        setPos(rule, 0, 92);
        // 正文左对齐：详情页读起来像一张条子，而不是四行居中的口号
        label(main, ord.hint || '', 12.5, '#a9bcc0', 620, 34, 'left', true).node.setPosition(0, 66);
        label(main, `进度：${state.prog || '—'}`, 13.5, state.ok ? '#8fd6a8' : '#cfd9db', 620, 22, 'left', true).node.setPosition(0, 30);
        label(main, '达成后：航程补给 +1（换一张被扣下的阶梯牌，或一次余烬祝福）', 11.5, T.faint, 620, 20, 'left', true).node.setPosition(0, 2);
        label(main, '本局没做完不会换目标：它会跟着你进下一局，进度从零重算。', 11.5, T.faint, 620, 20, 'left', true).node.setPosition(0, -24);
        // 令里两条要看身份，而身份是开局才发的：明确告诉玩家“能改口”，以及改口在哪
        label(main, '想改口：打完这局回开局页，点状态条右端的「换令」，每局限一次。', 11.5, T.dim, 620, 20, 'left', true).node.setPosition(0, -50);
        this.modalButton(main, state.ok ? '已达成 · 知道了' : '知道了', 200, 46, 0, -104,
            state.ok ? '#4a3a1f' : T.btnInk, () => this.closeModal(), 15);
    }

    /** 轮次横幅：上下两排座位之间的窄条，滑入、停留、淡出，约 1.2 秒 */    private roundBanner(round: number) {
        if (!this.bannerLayer || !this.bannerLayer.isValid) return;
        const w = 300, h = 40, y = 148;
        let n = banner(this.bannerLayer, w, h, '#0a1216', 168, '#c9a35f', 220);
        if (n) {
            n.name = 'roundBanner';
            n.setPosition(0, y + 12);
            const t = n.getChildByName('BText');
            const lb = t && t.getComponent(Label);
            if (lb) { lb.string = `第 ${round} 轮`; lb.fontSize = 19; lb.lineHeight = 26; lb.color = color(T.accent); }
            const sub = n.getChildByName('BSub');
            if (sub) sub.active = false;
            // 两侧短横线是随宽度变的装饰，单独一层 Graphics
            const deco = uiNode(n, 'Deco', w, h);
            const dg = deco.addComponent(Graphics) as any;
            dg.strokeColor = color('#c9a35f', 220);
            dg.lineWidth = 1.6;
            dg.moveTo(-w / 2 + 14, 0); dg.lineTo(-w / 2 + 58, 0); dg.stroke();
            dg.moveTo(w / 2 - 58, 0); dg.lineTo(w / 2 - 14, 0); dg.stroke();
        } else {
            n = uiNode(this.bannerLayer, 'roundBanner', w, h);
            n.setPosition(0, y + 12);
            const g = n.addComponent(Graphics) as any;
            g.fillColor = color('#0a1216', 168);
            g.roundRect(-w / 2, -h / 2, w, h, 8);
            g.fill();
            g.strokeColor = color('#c9a35f', 220);
            g.lineWidth = 1.6;
            g.moveTo(-w / 2 + 14, 0); g.lineTo(-w / 2 + 58, 0); g.stroke();
            g.moveTo(w / 2 - 58, 0); g.lineTo(w / 2 - 14, 0); g.stroke();
            label(n, `第 ${round} 轮`, 19, T.accent, 150, 26, 'center').node.setPosition(0, 0);
        }
        Sfx.play('round');
        const op = n.addComponent(UIOpacity);
        op.opacity = 0;
        tween(op).to(0.16, { opacity: 255 }).delay(0.6).to(0.3, { opacity: 0 }).start();
        tween(n)
            .to(0.22, { position: new Vec3(0, y, 0) }, { easing: 'quadOut' })
            .delay(0.78)
            .call(() => { if (n.isValid) n.destroy(); })
            .start();
    }

    /** 开局身份条：2.8 秒内告诉你“你是谁、要干什么”，到期自己收走，不挡操作 */
    private identityBanner(me: any) {
        if (!this.bannerLayer || !this.bannerLayer.isValid || !me) return;
        const info: any = { name: ROLE_NAME[me.role] || me.role, desc: ROLE_GOAL[me.role] || '', color: ROLE_COLOR[me.role] || T.accentWarm };
        // 位置：座位 0 上沿 -94、灯塔面板下沿 -32，只有这一条 60px 的空档；原先压在 -256 会盖住动作行和手牌上沿
        const w = 700, h = 46, y = -63;
        let n = banner(this.bannerLayer, w, h, T.panelInk, 242, info.color || T.accentWarm, 225);
        if (n) {
            n.name = 'identityBanner';
            n.setPosition(0, y - 10);
            const t = n.getChildByName('BText');
            const lb = t && t.getComponent(Label);
            if (lb) {
                lb.string = `你是 ${me.char.name} · ${info.name}`;
                lb.fontSize = 16; lb.lineHeight = 22;
                lb.color = color(info.color || T.accentWarm);
                lb.horizontalAlign = Label.HorizontalAlign.LEFT;
                const ut = t.getComponent(UITransform);
                if (ut) ut.setContentSize(w - 40, 20);
                t.setPosition(0, 9);
            }
            const sub = n.getChildByName('BSub');
            const sb = sub && sub.getComponent(Label);
            if (sb) {
                sb.string = info.desc || '';
                sb.fontSize = 11.5; sb.lineHeight = 16;
                sb.color = color(T.dimAlt);
                sb.horizontalAlign = Label.HorizontalAlign.LEFT;
                const ut = sub.getComponent(UITransform);
                if (ut) ut.setContentSize(w - 40, 17);
                sub.setPosition(0, -11);
            }
        } else {
            n = uiNode(this.bannerLayer, 'identityBanner', w, h);
            n.setPosition(0, y - 10);
            const g = n.addComponent(Graphics) as any;
            g.fillColor = color(T.panelInk, 242);
            g.roundRect(-w / 2, -h / 2, w, h, 10);
            g.fill();
            g.strokeColor = color(info.color || T.accentWarm, 225);
            g.lineWidth = 1.6;
            g.roundRect(-w / 2, -h / 2, w, h, 10);
            g.stroke();
            label(n, `你是 ${me.char.name} · ${info.name}`, 16, info.color || T.accentWarm, w - 40, 20, 'left', true).node.setPosition(0, 9);
            label(n, info.desc || '', 11.5, T.dimAlt, w - 40, 17, 'left', true).node.setPosition(0, -11);
        }
        const op = n.addComponent(UIOpacity);
        op.opacity = 0;
        tween(op).to(0.2, { opacity: 255 }).delay(2.2).to(0.4, { opacity: 0 }).start();
        tween(n)
            .to(0.24, { position: new Vec3(0, y, 0) }, { easing: 'quadOut' })
            .delay(2.6)
            .call(() => { if (n.isValid) n.destroy(); })
            .start();
    }

    // 出牌残影：从手牌位置升起、放大淡出，让“这张牌出去了”有个交代
    private ghostCard(card: any, x: number) {
        if (!this.fxLayer || !this.fxLayer.isValid) return;
        const def = FH.CARDS[card.key];
        if (!def) return;
        Sfx.play('draw');
        const w = 86, h = 116;
        const n = uiNode(this.fxLayer, 'ghost', w, h);
        n.setPosition(x, -346);
        const suit = FH.SUITS[card.suit] || { color: T.dimAlt, name: '?' };
        const g = n.addComponent(Graphics) as any;
        g.fillColor = color(T.cardBg, 235);
        g.strokeColor = color(suit.color, 210);
        g.lineWidth = 1.4;
        g.roundRect(-w / 2, -h / 2, w, h, 9);
        g.fill();
        g.stroke();
        label(n, def.name, 17, T.text, w - 14, 28, 'center').node.setPosition(0, 10);
        const op = n.addComponent(UIOpacity);
        op.opacity = 150;
        tween(op).delay(0.06).to(0.34, { opacity: 0 }).start();
        tween(n)
            .to(0.46, { position: new Vec3(x, -238, 0), scale: new Vec3(1.12, 1.12, 1) }, { easing: 'quadOut' })
            .call(() => { if (n.isValid) n.destroy(); })
            .start();
    }

    private roleText(p: any): string {
        if (!p) return '—';
        if (p.roleRevealed || p.idx === this.viewer) return ROLE_NAME[p.role] || p.role;
        return '身份未知';
    }

    /** 座位卡上的文字：Seat 预制体里有同名 Label 就复用，没有才现场建（回退路径） */
    private seatField(seat: Node, name: string, text: string, size: number, col: string, w: number, h: number, align: 'left' | 'center' | 'right', x: number, y: number) {
        const c = seat.getChildByName(name);
        const l = c ? (c.getComponent(Label) as Label) : null;
        if (l && c) {
            l.string = text;
            l.fontSize = size;
            l.lineHeight = Math.round(size * 1.35);
            l.color = color(col);
            l.horizontalAlign = align === 'center' ? Label.HorizontalAlign.CENTER : align === 'right' ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.LEFT;
            const ut = c.getComponent(UITransform);
            if (ut) ut.setContentSize(w, h);
            c.active = !!text;
            setPos(c, x, y);
            return l;
        }
        const nl = label(seat, text, size, col, w, h, align);
        nl.node.setPosition(x, y);
        return nl;
    }

    private renderSeat(i: number) {
        if (!this.tableLayer) return;
        const p = this.game.s.players[i];
        if (!p) return;
        const [x, y] = this.seatPos(i);
        const w = i === 0 ? 300 : 240;
        const h = i === 0 ? 132 : 122;
        const n = seatCard(this.tableLayer, w, h, p.idx === this.viewer ? '#1b2b30' : '#111b21', 235, T.line)
            || panel(this.tableLayer, w, h, p.idx === this.viewer ? '#1b2b30' : '#111b21', 235, 12);
        setPos(n, x, y);
        this.seatNodes[i] = n;
        // 当前角色高亮：静态金边 + 呼吸外框，让“现在轮到谁”在场上一眼可见
        // 预制体底板是 Sprite、没有 Graphics，所以金边改成把整条描边换成金色
        if (p.idx === this.game.s.current && p.alive) {
            const g = n.getComponent(Graphics) as any;
            if (g) {
                g.strokeColor = color(T.accent, 230);
                g.lineWidth = 2;
                g.roundRect(-w / 2, -h / 2, w, h, 12);
                g.stroke();
            } else {
                setPanelColors(n, null as any, 0, T.accent, 235);
            }
            this.breathe(n, w, h, T.accent, 5, 70, 240, 0.82);
        }
        // 选牌后的合法目标 / 已选目标高亮
        const isLegal = !!(this.selected && this.selected.legal && this.selected.legal.includes(i));
        const isTarget = !!(this.selected && this.selected.targets && this.selected.targets.includes(i));
        if (isLegal || isTarget) {
            const ring = uiNode(n, 'targetRing', w, h);
            const rg = ring.addComponent(Graphics) as any;
            rg.strokeColor = color(isTarget ? T.accentPale : '#72d8c6', 255);
            rg.lineWidth = isTarget ? 3.2 : 2.2;
            rg.roundRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4, 13);
            rg.stroke();
            if (isTarget) {
                // 放右下角：右上角是姓名行（"渡客 · 上家"会顶到角标上），右下只有 4 行信息列之外的空白
                label(ring, '目标', 10, T.accentPale, 46, 18, 'center').node.setPosition(w / 2 - 30, -h / 2 + 14);
            }
        }
        if (!p.alive) {
            const shade = uiNode(n, 'dead', w, h);
            const g = shade.addComponent(Graphics) as any;
            g.fillColor = color('#050708', 172);
            g.rect(-w / 2, -h / 2, w, h);
            g.fill();
        }

        const frame = this.frames[p.charId] || null;
        // 头像位来自 Seat 预制体，代码只换图；没有预制体时才现场建
        let portrait = n.getChildByName('Avatar');
        if (portrait) {
            const put = portrait.getComponent(UITransform);
            if (put) put.setContentSize(66, 66);
            const psp = portrait.getComponent(Sprite);
            if (psp) psp.spriteFrame = frame;
            setPos(portrait, -w / 2 + 45, 15);
        } else {
            portrait = spriteNode(n, 66, 66, frame, '#203039');
            setPos(portrait, -w / 2 + 45, 15);
        }
        if (!frame) label(portrait, p.char.name.slice(0, 1), 24, T.dim, 62, 58, 'center').node.setPosition(0, 0);
        if (!p.alive) {
            // 阵亡标记只落在头像上，避免压住右侧信息列
            const mark = uiNode(n, 'deadMark', 66, 66);
            setPos(mark, -w / 2 + 45, 15);
            const mg = mark.addComponent(Graphics) as any;
            mg.strokeColor = color('#b0675c', 215);
            mg.lineWidth = 2;
            mg.moveTo(-24, -24); mg.lineTo(24, 24); mg.stroke();
            mg.moveTo(-24, 24); mg.lineTo(24, -24); mg.stroke();
            mg.fillColor = color('#080b0c', 215);
            mg.rect(-33, -33, 66, 15);
            mg.fill();
            label(mark, '已阵亡', 10, '#dba99b', 66, 14, 'center').node.setPosition(0, -25);
        }

        const seatTag = this.seatLabel(i);
        this.seatField(n, 'Name', seatTag === p.name ? p.name : `${p.name}  ·  ${seatTag}`, 14, p.idx === this.viewer ? T.text : T.dimAlt, w - 92, 20, 'left', 40, 42);
        this.seatField(n, 'Role', `${p.char.name} · ${p.char.title}`, 11, '#8ea4aa', w - 92, 18, 'left', 40, 24);
        this.seatField(n, 'Info', `${this.roleText(p)}  ♥ ${p.hp}/${p.maxHp}  潮 ${p.chao}  手 ${p.hand.length}`, 9.5, ROLE_COLOR[p.role] || T.dimAlt, w - 92, 18, 'left', 40, 6);

        // 装备 / 判定
        const eq: string[] = [];
        if (p.equips && p.equips.weapon) eq.push(`武·${FH.CARDS[p.equips.weapon.key].name}`);
        if (p.equips && p.equips.armor) eq.push(`甲·${FH.CARDS[p.equips.armor.key].name}`);
        if (p.equips && p.equips.mount) eq.push(`骑·${FH.CARDS[p.equips.mount.key].name}`);
        if (p.judge && p.judge.length) eq.push(`判·${p.judge.map((c: any) => FH.CARDS[c.key].name).join('/')}`);
        this.seatField(n, 'Equip', eq.length ? eq.join('  ') : '无装备 / 无判定', 10, '#9a8f79', w - 92, 18, 'left', 40, -13);

        // 空体力的小提示
        const hpText = !p.alive ? '' : p.hp <= 0 ? '濒死' : p.hp === 1 ? '残血' : '';
        this.seatField(n, 'HpTag', hpText, 10, T.danger, 52, 18, 'right', w / 2 - 34, -13);

        // 鸣灯宣告（公开信息）——放在头像下方，避免挤压右侧文字列
        const vowN = n.getChildByName('VowTag');
        const footN = n.getChildByName('FootTag');
        let footed = false;
        if (p.alive && p.vow != null) {
            const vt = this.game.s.players[p.vow];
            this.seatField(n, 'VowTag', `鸣灯→${vt ? vt.name : '—'}`, 10.5, p.vowKept ? '#8fd6a8' : '#9fd3ea', 112, 16, 'center', -w / 2 + 58, -40);
            footed = true;
        } else if (p.alive && p.isAI) {
            // 同一格空着时放“性子”：鸣灯更紧要，有宣告就先让位。玩家由此可以读人（鸦影压得凶 / 铁面留牌 / 渡客赌大）
            const pf = (AI as any).PERSONAS && (AI as any).PERSONAS[p.persona];
            if (pf && p.persona !== 'balanced') {
                // 带前缀，避免"激进/稳健"这类词悬空看不出在说什么
                this.seatField(n, 'FootTag', `性子 ${pf.label}`, 10, '#8b9ea6', 84, 16, 'center', -w / 2 + 58, -40);
                footed = true;
            }
        }
        if (vowN) vowN.active = p.alive && p.vow != null;
        if (footN) footN.active = footed && (!p.alive || p.vow == null);

        n.on(Node.EventType.TOUCH_END, (e: any) => {
            if (e && e.propagationStopped) return;
            if (e) e.propagationStopped = true;
            this.onSeat(i);
        });
    }

    private renderHand(me: any) {
        if (!this.handLayer || !me) return;
        const cards = me.hand || [];
        if (me.idx !== this.viewer || !me.alive) {
            label(this.handLayer, me.alive ? '手牌已隐藏' : '你已阵亡，无法出牌', 14, T.faint, 700, 22, 'center').node.setPosition(0, me.alive ? -350 : -378);
            this.prevHand = new Map();
            this.prevHandViewer = me.idx;
            return;
        }
        if (!cards.length) {
            label(this.handLayer, '手牌为空', 14, T.faint, 500, 22, 'center').node.setPosition(0, -350);
            this.prevHand = new Map();
            return;
        }
        const n = cards.length;
        const cw = n <= 10 ? 86 : 70;
        const step = Math.min(cw + 4, 900 / n);
        const total = step * (n - 1) + cw;
        const start = -total / 2 + cw / 2;
        // 只看同一视角下的“消失的牌”，换人查看手牌时不冒残影
        if (this.prevHandViewer === this.viewer) {
            const cur = new Set(cards.map((c: any) => c.id));
            this.prevHand.forEach((v, id) => { if (!cur.has(id)) this.ghostCard(v.card, v.x); });
        }
        this.prevHand = new Map(cards.map((c: any, i: number) => [c.id, { x: start + i * step, card: c }]));
        this.prevHandViewer = this.viewer;
        for (let i = 0; i < n; i++) {
            this.renderHandCard(cards[i], start + i * step, -346, cw, 116);
        }
    }

    private renderHandCard(card: any, x: number, y: number, w: number, h: number) {
        if (!this.handLayer) return;
        const def = FH.CARDS[card.key];
        const selected = this.selected && this.selected.cardId === card.id;
        // 轮到自己时，“此刻打不出去”的牌直接压暗，省得点了才发现没目标
        const me = this.game.s.players[this.viewer];
        const myTurn = !!me && me.alive && me.idx === this.game.s.current;
        const usable = !myTurn || this.game.cardUsable(me, card);
        const suit = FH.SUITS[card.suit] || { color: T.dimAlt, name: '?' };
        const frameCol = selected ? T.accentSoft : suit.color;

        // 牌面骨架来自 Card 预制体；只有花色底纹、内框、分割线这些随花色变的装饰还用代码画
        let n = cardFace(this.handLayer, w, h);
        if (n) {
            n.name = `hand_${card.id}`;
            setPos(n, x, y);
            setPanelColors(n, selected ? '#34413b' : T.cardBg, 242, frameCol, selected ? 255 : 200);
            const band = n.getChildByName('Band');
            const bs = band && band.getComponent(Sprite);
            if (bs) bs.color = color(suit.color, 26);
            const badge = n.getChildByName('Badge');
            const bl = badge && badge.getComponent(Label);
            if (bl) { bl.string = `${suit.name}${FH.numLabel(card.num)}`; bl.color = color(suit.color); }
            const nameL = n.getChildByName('Name');
            const nl = nameL && nameL.getComponent(Label);
            if (nl) { nl.string = def.name; nl.color = color(usable ? T.text : '#8d9a9c'); }
            const typeL = n.getChildByName('Type');
            const tl = typeL && typeL.getComponent(Label);
            if (tl) { tl.string = TYPE_NAME[def.type] || def.type; tl.color = color(usable ? T.body : '#78868a'); }
        } else {
            n = uiNode(this.handLayer, `hand_${card.id}`, w, h);
            setPos(n, x, y);
            const g = n.addComponent(Graphics) as any;
            g.fillColor = color(selected ? '#34413b' : T.cardBg, 242);
            g.strokeColor = color(frameCol, selected ? 255 : 200);
            g.lineWidth = selected ? 2.4 : 1.2;
            g.roundRect(-w / 2, -h / 2, w, h, 9);
            g.fill();
            g.fillColor = color(suit.color, 26);
            g.roundRect(-w / 2 + 3, -h / 2 + 3, w - 6, 34, 7);
            g.fill();
            g.strokeColor = color(frameCol, selected ? 255 : 200);
            g.lineWidth = selected ? 2.4 : 1.2;
            g.roundRect(-w / 2, -h / 2, w, h, 9);
            g.stroke();
            g.strokeColor = color(T.hairline, 26);
            g.lineWidth = 1;
            g.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 6);
            g.stroke();

            const badge = label(n, `${suit.name}${FH.numLabel(card.num)}`, 10, suit.color, w - 10, 14, 'left');
            badge.node.setPosition(0, h / 2 - 17);
            badge.overflow = Label.Overflow.SHRINK;
            const nameL = label(n, def.name, 17, usable ? T.text : '#8d9a9c', w - 14, 28, 'center');
            nameL.node.setPosition(0, 10);
            nameL.overflow = Label.Overflow.SHRINK;
            const typeL = label(n, TYPE_NAME[def.type] || def.type, 9.5, usable ? T.body : '#78868a', w - 10, 16, 'center');
            typeL.node.setPosition(0, -40);
            typeL.overflow = Label.Overflow.SHRINK;

            const lineG = n.getComponent(Graphics) as any;
            lineG.strokeColor = color(suit.color, 75);
            lineG.lineWidth = 1;
            lineG.moveTo(-w / 2 + 9, -4);
            lineG.lineTo(w / 2 - 9, -4);
            lineG.stroke();
        }

        // 花色分割线（预制体里放不了 Graphics 指令，运行时补一层，排在文字下面）
        if (n.getChildByName('Band')) {
            let deco = n.getChildByName('Decor');
            if (!deco) {
                deco = uiNode(n, 'Decor', w, h);
                deco.addComponent(Graphics);
                deco.setSiblingIndex(3);
            }
            const dg = deco.getComponent(Graphics) as any;
            dg.clear();
            // 内层细框 + 花色分割线（原来和底板画在同一层 Graphics 上，现在单独一层）
            dg.strokeColor = color(T.hairline, 26);
            dg.lineWidth = 1;
            dg.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 6);
            dg.stroke();
            dg.strokeColor = color(suit.color, 75);
            dg.lineWidth = 1;
            dg.moveTo(-w / 2 + 9, -4);
            dg.lineTo(w / 2 - 9, -4);
            dg.stroke();
        }

        n.on(Node.EventType.TOUCH_END, (e: any) => {
            if (e && e.propagationStopped) return;
            if (e) e.propagationStopped = true;
            this.onCardClick(card);
        });
        n.on(Node.EventType.MOUSE_ENTER, () => this.showCardTip(def, card, x));
        n.on(Node.EventType.MOUSE_LEAVE, () => this.hideCardTip());
        // 压暗放在最后，连牌面一起变灰，但不影响点击与悬停
        if (!usable) {
            const op = n.addComponent(UIOpacity);
            op.opacity = 128;
        }
    }

    private showCardTip(def: any, card: any, x: number) {
        if (!this.tipLayer) return;
        this.hideCardTip();
        // 牌面说明条（620×140）：落在中央“灰潮灯塔”状态条的同一位置上——那里只有
        // 顶栏已重复的回合/灯油信息，盖住它不会遮到自己席位卡的体力、手牌、鸣灯目标。
        const tw = 620, th = 140;
        const tip = panel(this.tipLayer, tw, th, '#0a151b', 255, 10, '#556760');
        setPos(tip, 0, 16);
        // 说明条整块盖住中央状态条，先把状态条隐藏，避免文字透出来
        if (this.centerPanel && this.centerPanel.isValid) this.centerPanel.active = false;
        const suit = FH.SUITS[card.suit] || { name: '?', color: T.dimAlt };
        const typeName = TYPE_NAME[def.type] || def.type;
        const tc = def.type === 'basic' ? '#91aa88' : def.type === 'trick' ? '#d2b06f' : def.type === 'delayed' ? '#c87a63' : '#87adb2';

        const accent = uiNode(tip, 'TipAccent', 3, th - 14);
        const ag = accent.addComponent(Graphics) as any;
        ag.fillColor = color(tc, 170);
        ag.roundRect(-1.5, -(th - 14) / 2, 3, th - 14, 1.5);
        ag.fill();
        setPos(accent, -tw / 2 + 6, 0);

        const seal = uiNode(tip, 'SuitSeal', 32, 32);
        const sg = seal.addComponent(Graphics) as any;
        sg.fillColor = color(suit.color, 34);
        sg.strokeColor = color(suit.color, 190);
        sg.lineWidth = 1;
        sg.circle(0, 0, 16);
        sg.fill();
        sg.stroke();
        setPos(seal, -272, 42);
        label(seal, suit.name, 15, suit.color, 30, 30, 'center').node.setPosition(0, 0);

        const nameL = label(tip, def.name, 22, '#f1e3c5', 240, 30, 'left', true);
        nameL.node.setPosition(-120, 42);
        nameL.overflow = Label.Overflow.SHRINK;

        const meta = label(tip, `${typeName} · ${suit.name}${FH.numLabel(card.num)}`, 11, tc, 180, 20, 'right', true);
        meta.node.setPosition(210, 40);

        const divider = uiNode(tip, 'TipDivider', 560, 1);
        const dg = divider.addComponent(Graphics) as any;
        dg.fillColor = color(tc, 80);
        dg.rect(-280, 0, 560, 1);
        dg.fill();
        setPos(divider, 0, 22);

        label(tip, def.desc || '无额外效果。', 11, '#c3d2d4', 560, 48, 'left', true).node.setPosition(0, -4);
        const why = this.unusableHint(card);
        label(tip, why ? `此刻用不出：${why}` : '点击这张牌出牌 · 再点高亮角色确认目标', 9.5, why ? '#cf9481' : '#8a9ea3', 560, 16, 'left', true).node.setPosition(0, -48);
    }

    /** 悬停说明条底部那句提示：轮到本人时，说清这张牌为什么灰着 */
    private unusableHint(card: any): string {
        const me = this.game ? this.game.s.players[this.viewer] : null;
        if (!me || !me.alive || me.idx !== this.game.s.current) return '';
        if (this.game.cardUsable(me, card)) return '';
        switch (card.key) {
            case 'strike':
                return (me.flags.attackUsed || 0) >= this.game.attackLimit(me) ? '本回合的攻击次数已用完' : '射程内没有可攻击的目标';
            case 'heal':
                return '体力已满，不需要治疗';
            case 'block':
                return '「挡」只能在被攻击时响应打出';
            case 'seize':
                return '距离 1 内没有带牌的人';
            case 'dismantle':
                return '其他人身上没有可拆的牌';
            case 'ember':
            case 'blackout':
                return '目标判定区已有同名延时牌';
            default:
                return '此刻没有合法目标';
        }
    }

    private hideCardTip() {
        if (this.centerPanel && !this.centerPanel.isValid) this.centerPanel = null;
        if (this.centerPanel) this.centerPanel.active = true;
        if (!this.tipLayer) return;
        clearNode(this.tipLayer);
    }

    private renderSkills(me: any) {
        if (!this.skillLayer || !me || me.idx !== this.viewer || !me.alive) return;
        const active = (me.char.skills || []).filter((sid: string) => FH.SKILLS[sid] && FH.SKILLS[sid].type === 'active');
        if (!active.length) return;
        let x = -620;
        for (const sid of active) {
            const usable = this.game.skillUsable(me, sid);
            const meta = FH.SKILLS[sid];
            const b = button(this.skillLayer, meta.name, 116, 34, usable ? '#263b3e' : '#182328', () => {
                if (this.pending && this.pending.req.type === 'playAction') this.onSkill(sid);
            }, 13, usable ? T.accentSoft : '#61757b');
            setPos(b.node, x + 58, -258);
            if (!usable) b.node.active = false;
            // 「·限」这类状态后缀会把 4 个字挤在一起，改成右上角小角标
            if (meta.limit) {
                const tag = label(b.node, '限', 10, usable ? T.accentSoft : '#61757b', 18, 13, 'center');
                setPos(tag.node, 39, 9);
            }
            x += 124;
        }
    }

    private renderActions(me: any) {
        if (!this.skillLayer || !me) return;
        const ROW_Y = -258;
        const canAct = this.pending && this.pending.req.type === 'playAction' && me.idx === this.viewer && me.alive;
        if (canAct) {
            const s = this.game.s;
            // 右侧锚定：从“结束出牌”开始向左依次紧排，避免出现忽大忽小的空档
            let right = 581;
            const end = button(this.skillLayer, '结束出牌', 112, 34, '#3a2e22', () => this.endPlay(), 14, T.accent);
            setPos(end.node, right - 56, ROW_Y);
            right -= 112 + 9;
            if (this.selected) {
                const ok = button(this.skillLayer, '确认', 86, 34, T.btnGreen, () => this.confirmSelection(), 15, T.accentPale);
                setPos(ok.node, right - 43, ROW_Y);
                right -= 86 + 9;
            }
            const canOil = s.oilEnabled && !me.flags.oilActed && me.hand.length > 0;
            if (canOil && s.oil > 0) {
                const b = button(this.skillLayer, '泼油', 84, 34, '#4a2c26', () => this.doOil(false), 14, '#f0c3a8');
                setPos(b.node, right - 42, ROW_Y);
                right -= 84 + 9;
            }
            if (canOil && s.oil < (s.oilMax || 12)) {
                const b = button(this.skillLayer, '续灯', 84, 34, '#243b3a', () => this.doOil(true), 14, '#a8ded0');
                setPos(b.node, right - 42, ROW_Y);
                right -= 84 + 9;
            }
        }
        if (this.game && this.game.s && this.game.s.firstDeath != null) {
            const me = this.game.s.players[this.viewer];
            if (me && (!me.alive || this.local) && (this.viewer === this.game.s.firstDeath || this.local)) {
                const ember = button(this.skillLayer, '进入余烬暗室', 190, 38, '#7a5a32', () => this.openEmber(), 13, T.btnText);
                setPos(ember.node, 0, -330);
            }
        }
    }

    private renderLog() {
        if (!this.logLayer) return;
        // 右侧栏与顶栏右边界对齐（screen 1500），并收在动作行之上，避免贴边框
        const p = panel(this.logLayer, 210, 190, '#0a1218', 210, 10);
        setPos(p, 595, -135);
        label(p, '航海记录', 14, T.accent, 186, 22, 'left', true).node.setPosition(0, 73);
        const logs = this.game.s.log.slice(-7).map((l: any) => {
            const t = String(l.text || '').replace(/\n/g, ' · ');
            return t.length > 16 ? t.slice(0, 16) + '…' : t;
        });
        const bodyH = Math.max(17, logs.length * 16.4);
        // 顶对齐：紧贴标题下方往下长，不把空档留在中间
        const body = label(p, logs.join('\n'), 10, T.dimSoft, 178, bodyH, 'left', true);
        body.node.setPosition(0, 56 - bodyH / 2);
        label(p, '规则提示：雾灯 / 灯油 / 身份', 9, T.faint, 186, 16, 'left', true).node.setPosition(0, -80);
    }

    private renderSelectionHint() {
        if (!this.skillLayer) return;
        const sel = this.selected;
        const def = sel.cardId ? FH.CARDS[sel.cardId] : null;
        if (!def) return;
        const txt = sel.targets.length
            ? `已选择「${def.name}」→ ${sel.targets.map((i: number) => this.game.s.players[i].name).join('、')}`
            : `已选择「${def.name}」，请点击高亮角色选择目标`;
        label(this.skillLayer, txt, 11, T.accentSoft, 700, 18, 'center').node.setPosition(0, -226);
    }

    /* ================= 手牌 / 角色交互 ================= */

    private onCardClick(card: any) {
        if (this.tutorOn && !this.tutorStep.look) {
            // 第一步（看牌）只要真正点开过手牌就成立，不必看完再点下一步
            this.tutorStep.look = true;
            this.tutorTick();
        }
        const req = this.pending ? this.pending.req : null;
        if (!req || req.type !== 'playAction' || req.player !== this.viewer) {
            const def = FH.CARDS[card.key];
            this.infoText = `${def.name}｜${FH.SUITS[card.suit].name}${FH.numLabel(card.num)}｜${TYPE_NAME[def.type]}：${def.desc}`;
            this.queueRender();
            return;
        }
        if (this.uiSkillCards()) {
            this.toggleSkillCost(card);
            return;
        }
        const me = this.game.s.players[this.viewer];
        const legal = this.game.legalTargetsFor(me, card);
        const def = FH.CARDS[card.key];
        this.infoText = `${def.name}｜${TYPE_NAME[def.type]}：${def.desc}`;
        if (!legal || !legal.length) {
            this.selected = null;
            // 点了一张灰着的牌：给个闷响 + 说清原因，别让人以为是点击没生效
            Sfx.play('deny');
            const why = this.unusableHint(card);
            this.infoText += why ? `（此刻用不出：${why}）` : '（当前无法使用）';
            this.queueRender();
            return;
        }
        this.selected = { kind: 'card', cardId: card.id, cardKey: card.key, legal: legal.slice(), targets: [] };
        this.infoText = `已选「${def.name}」· ${TYPE_NAME[def.type] || def.type}｜${legal.length === 1 ? '目标已锁定，点击“确认”出牌。' : '请点击高亮角色选择目标。'}`;
        if (card.key === 'surge') {
            this.selected.targets = legal.slice();
        } else if (card.key === 'supply') {
            this.selected.targets = [];
        } else if (legal.length === 1) {
            this.selected.targets = [legal[0]];
        }
        // 装备 / 查看顶牌 / 对自己使用的牌直接结算，减少点击
        if (def.type === 'equip' || card.key === 'probe' || card.key === 'heal') {
            this.selected.targets = [legal[0]];
            this.queueRender();
            return;
        }
        this.queueRender();
    }

    private onSeat(idx: number) {
        if (!this.selected || !this.pending || this.pending.req.type !== 'playAction') return;
        if (this.uiSkillCards()) return;
        if (!this.selected.legal.includes(idx)) {
            this.infoText = '该角色不是合法目标。';
            this.queueRender();
            return;
        }
        if (this.selected.cardKey === 'surge') {
            // 群潮：默认选中所有合法目标，点击角色切换
            if (this.selected.targets.includes(idx)) this.selected.targets = this.selected.targets.filter((x: number) => x !== idx);
            else this.selected.targets.push(idx);
        } else {
            this.selected.targets = [idx];
        }
        const picked = this.selected.targets.map((i: number) => this.game.s.players[i].name).join('、');
        this.infoText = this.selected.cardKey
            ? `已选择「${FH.CARDS[this.selected.cardKey].name}」→ ${picked || '未选择'}，点击“确认”出牌。`
            : `已选择目标：${picked || '未选择'}，点击“确认”。`;
        this.queueRender();
    }

    private onSkill(sid: string) {
        if (!this.pending || this.pending.req.type !== 'playAction') return;
        const me = this.game.s.players[this.viewer];
        if (!this.game.skillUsable(me, sid)) {
            this.infoText = '该技能当前不可用（已发动过 / 资源不足 / 无合法目标）。';
            this.queueRender();
            return;
        }
        const meta = FH.SKILLS[sid];
        const legal = this.game.skillTargetsFor(me, sid);
        this.selected = { kind: 'skill', skillId: sid, legal: (legal || []).slice(), targets: [], cards: [] };
        this.skillId = sid;
        if (meta.costCards) {
            this.needCards = meta.costCards;
            this.chosen = [];
            this.infoText = `「${meta.name}」需要先选择 ${meta.costCards} 张手牌作为弃牌。`;
            this.queueRender();
            return;
        }
        if (legal && legal.length === 1) {
            this.selected.targets = [legal[0]];
            this.infoText = `「${meta.name}」目标：${this.game.s.players[legal[0]].name}，点击确认。`;
        } else {
            this.infoText = `「${meta.name}」请点击高亮角色选择目标。`;
        }
        this.queueRender();
    }

    private uiSkillCards(): boolean {
        return !!(this.selected && this.selected.kind === 'skill' && this.needCards > 0);
    }

    private toggleSkillCost(card: any) {
        if (!this.selected || !this.uiSkillCards()) return;
        if (this.chosen.includes(card.id)) {
            this.chosen = this.chosen.filter((x: string) => x !== card.id);
        } else {
            if (this.chosen.length >= this.needCards) this.chosen.shift();
            this.chosen.push(card.id);
        }
        this.selected.cards = this.chosen.slice();
        this.infoText = `弃牌 ${this.chosen.length}/${this.needCards}；再点击角色选择目标。`;
        if (this.chosen.length === this.needCards) {
            const me = this.game.s.players[this.viewer];
            const legal = this.game.skillTargetsFor(me, this.skillId);
            this.selected.legal = (legal || []).slice();
            if (legal && legal.length === 1) this.selected.targets = [legal[0]];
        }
        this.queueRender();
    }

    private confirmSelection() {
        if (!this.selected || !this.pending) return;
        if (this.selected.kind === 'card') {
            const card = this.game.s.players[this.viewer].hand.find((c: any) => c.id === this.selected.cardId);
            if (!card) return;
            const targets = this.selected.targets || [];
            if (!this.game.canUseCard(this.game.s.players[this.viewer], card, targets)) {
                this.infoText = '目标不合法，请重新选择。';
                this.queueRender();
                return;
            }
            this.resolve({ kind: 'card', cardId: card.id, targets });
            return;
        }
        if (this.selected.kind === 'skill') {
            if (this.needCards > 0 && this.chosen.length < this.needCards) {
                this.infoText = `还需弃 ${this.needCards - this.chosen.length} 张手牌。`;
                this.queueRender();
                return;
            }
            this.resolve({
                kind: 'skill',
                skill: this.selected.skillId,
                targets: this.selected.targets || [],
                cards: this.chosen.slice()
            });
        }
    }

    private endPlay() {
        if (!this.pending) return;
        this.resolve({ end: true });
    }

    private doOil(feed: boolean) {
        if (!this.pending || this.pending.req.type !== 'playAction') return;
        this.resolve({ kind: feed ? 'feedOil' : 'takeOil' });
    }

    private resolve(value: any) {
        const p = this.pending;
        // 教学：出牌 / 泼油 / 结束出牌都算“动手”，走完三步就收教练条
        if (this.tutorOn) {
            if (value && value.end) this.tutorStep.end = true;
            else if (value && value.kind) this.tutorStep.act = true;
            this.tutorTick();
        }
        this.pending = null;
        this.selected = null;
        this.chosen = [];
        this.needCards = 0;
        this.skillId = null;
        this.closeModal();
        this.infoText = this.local ? '等待下一位玩家…' : '等待 AI 行动…';
        this.queueRender();
        if (p) p.resolve(value);
    }

    /* ================= 弹窗 ================= */

    private closeModal() {
        if (!this.modalLayer) return;
        this.modalLayer.active = false;
        clearNode(this.modalLayer);
        // 弹窗期间被压住的身份条，现在补一次（否则第一次见鸣灯的人根本看不到“你是谁”）
        if (this.identityQueued) {
            this.identityQueued = false;
            this.pendingIdentity = true;
            this.queueRender();
        }
        if (this.orderBannerQueued) {
            const t = this.orderBannerQueued;
            this.orderBannerQueued = null;
            this.orderBanner(t);
        }
    }

    /** 弹窗/传屏一开，先收走还在飘的横幅，并把身份条记账到关闭后补放 */
    private stashBanners() {
        let had = this.pendingIdentity;
        if (this.bannerLayer && this.bannerLayer.isValid) {
            this.bannerLayer.children.slice().forEach((c: any) => {
                if (c.name === 'identityBanner') had = true;
                if (c.isValid) c.destroy();
            });
        }
        if (had) {
            this.pendingIdentity = false;
            this.identityQueued = true;
        }
    }

    /** 机制首次说明卡：比单行脚注多给两句“为什么值得做”，看完直接进真正的选择弹窗 */
    private showMechTip(kind: string): Promise<void> {
        return new Promise((resolve: any) => {
            if (!this.modalLayer) { resolve(); return; }
            this.stashBanners();
            this.modalLayer.active = true;
            clearNode(this.modalLayer);
            const shade = uiNode(this.modalLayer, 'TipShade', 1600, 900);
            shade.addComponent(BlockInputEvents);
            const g = shade.addComponent(Graphics) as any;
            g.fillColor = color(T.scrim, 220);
            this.fillScreenRect(g);
            g.fill();

            const main = ornatePanel(this.modalLayer, 760, 392, T.panelDeep, 250, 14, T.frame);
            setPos(main, 0, 0);
            const isVow = kind === 'vow';
            label(main, isVow ? '鸣灯 · 第一次遇到' : '低语 · 第一次遇到', 24, T.accent, 660, 36, 'left').node.setPosition(0, 148);
            const rule = uiNode(main, 'TipRule', 660, 2);
            rule.addComponent(Graphics);
            const rg = rule.getComponent(Graphics) as any;
            rg.fillColor = color(T.frame, 180);
            rg.rect(-330, -1, 660, 2);
            rg.fill();
            setPos(rule, 0, 116);

            const lines = isVow ? [
                '你的回合开始时，可以当众指一个人的灯：这一轮伤到他就算兑现。',
                '兑现 → 摸 1 张牌；落空 → 弃 1 张牌；目标被别人先熄了，不罚。',
                '不宣告没有任何代价——想藏身份时，跳过它也是一种打法。'
            ] : [
                '回合结束前，你可以把一张手牌塞给一个活着的人，他收下，你少一张。',
                '牌名和收牌人全场可见：递牌等于当众表态，也可能是在买人心。',
                '手牌满了要弃牌时，把它送给更需要的人，比扔掉划算。'
            ];
            for (let i = 0; i < lines.length; i++) {
                const y = 74 - i * 50;
                const dot = label(main, '·', 15, '#c9a45c', 20, 20, 'center');
                dot.node.setPosition(-322, y + 1);
                label(main, lines[i], 13.5, '#b6c6c9', 620, 44, 'left', true).node.setPosition(12, y);
            }
            label(main, '这一说明只出现一次，之后弹窗里只留一行脚注。', 11.5, T.faint, 660, 20, 'center').node.setPosition(0, -72);
            const b = button(main, isVow ? '去宣告' : '去递牌', 220, 50, '#7a6038', () => {
                this.closeModal();
                resolve();
            }, 17, T.btnText);
            setPos(b.node, 0, -138);
        });
    }

    private showModal(req: any) {
        if (!this.modalLayer) return;
        this.stashBanners();
        this.modalLayer.active = true;
        clearNode(this.modalLayer);
        const shade = uiNode(this.modalLayer, 'ModalShade', 1600, 900);
        shade.addComponent(BlockInputEvents);
        const g = shade.addComponent(Graphics) as any;
        g.fillColor = color(T.scrim, 220);
        this.fillScreenRect(g);
        g.fill();

        const main = ornatePanel(this.modalLayer, 820, 520, T.panelDeep, 250, 14, T.frame);
        setPos(main, 0, 0);
        label(main, this.modalTitle(req), 24, T.accent, 760, 36, 'left').node.setPosition(0, 220);
        const bodyText = (req.type === 'vow' || req.type === 'whisper') ? this.promptFor(req) : (req.text || this.promptFor(req));
        label(main, bodyText, 13, T.body, 760, 50, 'left', true).node.setPosition(0, 180);

        if (req.type === 'yesNo') {
            this.modalButton(main, '是', 180, 50, 210, -80, T.btnGreen, () => this.resolve({ yes: true }));
            this.modalButton(main, '否', 180, 50, -30, -80, '#3a2e22', () => this.resolve({ yes: false }));
            return;
        }
        if (req.type === 'choice') {
            const opts = req.options || [];
            const w = 190;
            const total = opts.length * (w + 16) - 16;
            let x = -total / 2 + w / 2;
            for (const o of opts) {
                this.modalButton(main, o.label || o.id, w, 64, x, -40, '#263b3e', () => this.resolve({ id: o.id }), 14);
                x += w + 16;
            }
            return;
        }
        if (req.type === 'pickCard') {
            const zones = req.zones || [];
            const w = 200;
            const total = zones.length * (w + 14) - 14;
            let x = -total / 2 + w / 2;
            for (const z of zones) {
                const txt = z.label || `${z.zone}${z.slot ? '/' + z.slot : ''}`;
                this.modalButton(main, txt, w, 58, x, -30, '#263b3e', () => this.resolve({ zone: z.zone, slot: z.slot, index: z.index }), 13);
                x += w + 14;
            }
            this.modalButton(main, '取消', 140, 38, 0, -210, T.btnInk, () => this.resolve(null), 13);
            return;
        }
        if (req.type === 'respond') return this.showRespond(req, main);
        if (req.type === 'vow' || req.type === 'whisper') return this.showTargetPick(req, main);
        if (req.type === 'chooseCards') return this.showChooseCards(req, main);
        if (req.type === 'chooseTake') return this.showChooseTake(req, main);
        if (req.type === 'viewHand') return this.showViewHand(req, main);
        this.modalButton(main, '确定', 160, 44, 0, -190, '#3a2e22', () => this.resolve(null));
    }

    private modalTitle(req: any): string {
        if (req.type === 'respond') {
            if (req.need === 'block') return '响应 · 挡';
            if (req.need === 'strike') return '决斗 · 击';
            if (req.need === 'heal') return '濒死求援 · 药';
            return '响应';
        }
        if (req.type === 'chooseCards') return `选择 ${req.count || 1} 张牌`;
        if (req.type === 'vow') return '鸣灯 · 公开宣告';
        if (req.type === 'whisper') return '雾中低语 · 递牌';
        if (req.type === 'viewHand') return '观看手牌';
        if (req.type === 'chooseTake') return '选择获得的牌';
        if (req.type === 'pickCard') return '选择区域';
        if (req.type === 'yesNo') return '确认';
        if (req.type === 'choice') return '选择行动';
        return '雾港 · 交互';
    }

    private modalButton(parent: Node, text: string, w: number, h: number, x: number, y: number, bg: string, cb: () => void, size = 15) {
        const b = button(parent, text, w, h, bg, cb, size);
        setPos(b.node, x, y);
        return b;
    }

    private showTargetPick(req: any, main: Node) {
        const targets: number[] = req.targets || [];
        const w = 210, h = 96, gap = 20;
        const cols = Math.min(3, Math.max(1, targets.length));
        for (let i = 0; i < targets.length; i++) {
            const idx = targets[i];
            const col = i % cols;
            const row = Math.floor(i / cols);
            const rowCount = Math.min(cols, targets.length - row * cols);
            const rowW = rowCount * w + (rowCount - 1) * gap;
            const x = -rowW / 2 + w / 2 + col * (w + gap);
            const y = 34 - row * 108;
            const p = this.game.s.players[idx];
            const n = panel(main, w, h, '#22343a', 245, 10);
            setPos(n, x, y);
            label(n, p.name, 17, T.text, w - 24, 26, 'center').node.setPosition(0, 20);
            label(n, `${this.seatLabel(idx)} · ♥${p.hp} · 手${p.hand.length}`, 12, T.dim, w - 24, 20, 'center').node.setPosition(0, -8);
            n.on(Node.EventType.TOUCH_END, (e: any) => {
                if (e) e.propagationStopped = true;
                this.resolve({ target: idx });
            });
        }
        if (targets.length > 3) {
            label(main, `共 ${targets.length} 名可选目标`, 11, T.faint, 760, 18, 'center').node.setPosition(0, 34 - 108 * Math.ceil(targets.length / cols) + 22);
        }
        label(main, req.type === 'vow'
            ? '伤及目标摸 1 张，落空弃 1 张；宣告对全场公开。'
            : '收牌人摸 1 张；牌名与收牌人都会公开。',
            11, '#8a9a92', 700, 18, 'center').node.setPosition(0, -95);
        this.modalButton(main, req.type === 'vow' ? '不宣告' : '放弃低语', 180, 46, 0, -185, T.btnInk, () => this.resolve({ target: null }), 15);
    }

    private showRespond(req: any, main: Node) {
        const me = this.game.s.players[req.player];
        const need = req.need;
        let keys: string[] = [];
        if (need === 'block') keys = ['block'];
        if (need === 'strike') keys = ['strike'];
        if (need === 'heal') keys = ['heal'];
        const cards = (me.hand || []).filter((c: any) => keys.includes(c.key));
        const use = (card: any) => this.resolve({ cardId: card.id });
        let y = 80;
        if (cards.length) {
            const n = cards.length;
            const cw = 84;
            const step = Math.min(cw + 8, 720 / n);
            const start = -(step * (n - 1) + cw) / 2 + cw / 2;
            for (let i = 0; i < n; i++) {
                this.modalCard(main, cards[i], start + i * step, y, cw, 104, () => use(cards[i]));
            }
            label(main, '点击一张牌打出；也可以选择不响应。', 11, T.dim, 740, 20, 'center').node.setPosition(0, 0);
        } else {
            label(main, '你手里没有可响应的牌。', 14, T.dim, 720, 24, 'center').node.setPosition(0, 40);
        }
        if (need === 'block') {
            if (req.options && req.options.fog) {
                this.modalButton(main, '使用「雾灯罩」判定', 220, 42, -130, -170, '#3e4e3a', () => this.resolve({ special: 'fog' }), 13);
            }
            if (req.options && req.options.equip) {
                this.modalButton(main, '弃置一张装备区牌', 220, 42, 130, -170, '#3e4e3a', () => this.resolve({ special: 'equip' }), 13);
            }
        }
        this.modalButton(main, need === 'heal' ? '不救' : '不响应', 160, 40, 0, -230, T.btnInk, () => this.resolve(null), 13);
        if (need === 'strike') {
            label(main, '决斗会一直进行，未打出「击」的一方受到 1 点伤害。', 11, T.danger, 760, 20, 'center').node.setPosition(0, -205);
        }
    }

    private showChooseCards(req: any, main: Node) {
        const cards = req.cards || [];
        const count = req.count || 1;
        const n = cards.length;
        const cols = Math.min(6, n);
        const cw = 96, ch = 116;
        const rows = Math.ceil(n / cols);
        const totalW = cols * (cw + 10) - 10;
        const startX = -totalW / 2 + cw / 2;
        const startY = rows === 1 ? 55 : 75;
        const stepY = 128;
        for (let i = 0; i < n; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const rowCount = Math.min(cols, n - row * cols);
            const rowW = rowCount * (cw + 10) - 10;
            const rowStartX = -rowW / 2 + cw / 2;
            const card = cards[i];
            const nnode = this.modalCard(main, card, rowStartX + col * (cw + 10), startY - row * stepY, cw, ch, () => {
                if (this.chosen.includes(card.id)) this.chosen = this.chosen.filter((x: string) => x !== card.id);
                else {
                    if (this.chosen.length >= count) this.chosen.shift();
                    this.chosen.push(card.id);
                }
                this.refreshModalSelect(main, cards, count, cw);
            });
            if (this.chosen.includes(card.id)) this.markSelected(nnode);
        }
        label(main, `已选 ${this.chosen.length}/${count}`, 12, T.accentSoft, 160, 20, 'center').node.setPosition(-310, -190);
        this.modalButton(main, '取消', 180, 46, -102, -190, T.btnInk, () => this.resolve(null), 15);
        this.modalButton(main, '确认选择', 180, 46, 102, -190, T.btnGreen, () => {
            if (this.chosen.length !== count) {
                // 允许少选时由引擎兜底；这里严格按请求数量
                if (this.chosen.length < count) {
                    this.infoText = `还需要选择 ${count - this.chosen.length} 张。`;
                    return;
                }
            }
            this.resolve({ cardIds: this.chosen.slice() });
        }, 15);
    }

    private refreshModalSelect(main: Node, cards: any[], count: number, cw: number) {
        // 重建整个弹窗，保证选中边框与按钮文字同步
        if (!this.pending) return;
        this.showModal(this.pending.req);
    }

    private showChooseTake(req: any, main: Node) {
        const cards = req.cards || [];
        const max = req.max || 1;
        const n = cards.length;
        const cw = 108;
        const step = 124;
        const total = n * step - (step - cw);
        const start = -total / 2 + cw / 2;
        for (let i = 0; i < n; i++) {
            const card = cards[i];
            const node = this.modalCard(main, card, start + i * step, 40, cw, 104, () => {
                if (this.chosen.includes(card.id)) this.chosen = this.chosen.filter((x: string) => x !== card.id);
                else {
                    if (this.chosen.length >= max) this.chosen.shift();
                    this.chosen.push(card.id);
                }
                this.showModal(this.pending.req);
            });
            if (this.chosen.includes(card.id)) this.markSelected(node);
        }
        label(main, `已选 ${this.chosen.length}/${max}`, 12, T.accentSoft, 260, 20, 'center').node.setPosition(-260, -190);
        this.modalButton(main, '确认', 160, 44, 260, -190, T.btnGreen, () => this.resolve({ cardIds: this.chosen.slice() }), 15);
    }

    private showViewHand(req: any, main: Node) {
        const target = this.game.s.players[req.target];
        const cards = target ? target.hand || [] : [];
        if (!cards.length) {
            label(main, '手牌为空', 14, T.dim, 720, 24, 'center').node.setPosition(0, 30);
        } else {
            const n = cards.length;
            const cols = Math.min(7, n);
            const cw = 94, ch = 104;
            const rows = Math.ceil(n / cols);
            const totalW = cols * (cw + 8) - 8;
            const startX = -totalW / 2 + cw / 2;
            const startY = rows === 1 ? 40 : 78;
            for (let i = 0; i < n; i++) {
                const card = cards[i];
                const col = i % cols;
                const row = Math.floor(i / cols);
                const rowCount = Math.min(cols, n - row * cols);
                const rowW = rowCount * (cw + 8) - 8;
                const rowStartX = -rowW / 2 + cw / 2;
                this.modalCard(main, card, rowStartX + col * (cw + 8), startY - row * 116, cw, ch, () => this.resolve({ cardId: card.id }));
            }
        }
        this.modalButton(main, '关闭 / 不选', 180, 42, 0, -210, T.btnInk, () => this.resolve({ cardId: null }), 14);
    }

    private modalCard(parent: Node, card: any, x: number, y: number, w: number, h: number, cb: () => void): Node {
        const def = FH.CARDS[card.key];
        const suit = FH.SUITS[card.suit] || { color: T.dimAlt, name: '?' };
        // 弹窗牌面复用 Card 预制体（mode='modal'：色带在底部、无分隔线）
        let n = cardFace(parent, w, h, 'modal');
        if (n) {
            n.name = `modal_card_${card.id}`;
            setPos(n, x, y);
            setPanelColors(n, '#16242a', 245, suit.color, 210);
            const band = n.getChildByName('Band');
            if (band) tintChildOf(n, 'Band', suit.color, 26, w - 6, 34);
            // 内细框是随尺寸变的装饰层
            const deco = uiNode(n, 'Deco', w, h);
            const dg = deco.addComponent(Graphics) as any;
            dg.strokeColor = color(T.hairline, 26);
            dg.lineWidth = 1;
            dg.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 6);
            dg.stroke();
            deco.setSiblingIndex(3);
        } else {
            n = uiNode(parent, `modal_card_${card.id}`, w, h);
            setPos(n, x, y);
            const g = n.addComponent(Graphics) as any;
            g.fillColor = color('#16242a', 245);
            g.strokeColor = color(suit.color, 210);
            g.lineWidth = 1.4;
            g.roundRect(-w / 2, -h / 2, w, h, 9);
            g.fill();
            g.stroke();
            // 底部花色色带：与手牌牌面同一套版式（花色角标 / 牌名 / 分隔线 / 色带内类型）
            g.fillColor = color(suit.color, 26);
            g.roundRect(-w / 2 + 3, -h / 2 + 3, w - 6, 34, 7);
            g.fill();
            g.strokeColor = color(T.hairline, 26);
            g.lineWidth = 1;
            g.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 6);
            g.stroke();
        }
        const badge = n.getChildByName('Badge');
        const bl = badge && badge.getComponent(Label);
        if (bl) {
            bl.string = `${suit.name}${FH.numLabel(card.num)}`;
            bl.color = color(suit.color);
            bl.horizontalAlign = Label.HorizontalAlign.LEFT;
            const but = badge.getComponent(UITransform);
            if (but) but.setContentSize(w - 10, 14);
            badge.setPosition(0, h / 2 - 17);
        } else {
            const lbl = label(n, `${suit.name}${FH.numLabel(card.num)}`, 10, suit.color, w - 10, 14, 'left');
            lbl.node.setPosition(0, h / 2 - 17);
            lbl.overflow = Label.Overflow.SHRINK;
        }
        const nameNode = n.getChildByName('Name');
        const nl = nameNode && nameNode.getComponent(Label);
        if (nl) {
            nl.string = def.name;
            nl.fontSize = 17; nl.lineHeight = 24;
            nl.color = color(T.text);
            nameNode.setPosition(0, h / 2 - 48);
        } else {
            const nameL = label(n, def.name, 17, T.text, w - 14, 26, 'center');
            nameL.node.setPosition(0, h / 2 - 48);
            nameL.overflow = Label.Overflow.SHRINK;
        }
        const typeNode = n.getChildByName('Type');
        const tl = typeNode && typeNode.getComponent(Label);
        if (tl) {
            tl.string = TYPE_NAME[def.type] || def.type;
            tl.fontSize = 10; tl.lineHeight = 14;
            tl.color = color(T.body);
            typeNode.setPosition(0, -h / 2 + 20);
        } else {
            const typeL = label(n, TYPE_NAME[def.type] || def.type, 10, T.body, w - 10, 16, 'center');
            typeL.node.setPosition(0, -h / 2 + 20);
            typeL.overflow = Label.Overflow.SHRINK;
        }
        if (!n.getChildByName('Deco')) {
            const line = n.getComponent(Graphics) as any;
            if (line) {
                line.strokeColor = color(suit.color, 75);
                line.lineWidth = 1;
                line.moveTo(-w / 2 + 9, h / 2 - 62);
                line.lineTo(w / 2 - 9, h / 2 - 62);
                line.stroke();
            }
        }
        n.on(Node.EventType.TOUCH_END, (e: any) => {
            if (e && e.propagationStopped) return;
            if (e) e.propagationStopped = true;
            cb();
        });
        return n;
    }

    private markSelected(n: Node) {
        let g = n.getComponent(Graphics) as any;
        if (!g) g = n.addComponent(Graphics) as any;
        g.strokeColor = color(T.accentSoft, 255);
        g.lineWidth = 3;
        const ut = n.getComponent(UITransform) as any; g.roundRect(-ut.contentSize.width / 2, -ut.contentSize.height / 2, ut.contentSize.width, ut.contentSize.height, 8);
        g.stroke();
    }

    private showRules() {
        if (!this.modalLayer) return;
        this.modalLayer.active = true;
        clearNode(this.modalLayer);
        const shade = uiNode(this.modalLayer, 'RulesShade', 1600, 900);
        shade.addComponent(BlockInputEvents);
        const g = shade.addComponent(Graphics) as any;
        g.fillColor = color(T.scrim, 225);
        this.fillScreenRect(g);
        g.fill();
        const main = ornatePanel(this.modalLayer, 980, 580, T.panelDeep, 248, 14, '#6b5a3a');
        const ruleTitle = label(main, '雾港 · 暗潮 · 规则速查', 26, T.accent, 900, 36, 'left');
        ruleTitle.node.getComponent(UITransform).setAnchorPoint(0, 0.5);
        ruleTitle.node.setPosition(-460, 258);
        const ruleArr = [
            '目标：四身份暗局。议长与议员要清除纵火者与窃灯人；纵火者要杀死议长，或让灯油归零时自己仍然活着；窃灯人要先助议长死亡，再成为最后存活者。',
            '',
            '回合：准备 → 判定 → 摸牌（2 张） → 出牌 → 弃牌（手牌上限 = 体力，最低 1） → 结束。',
            '',
            '资源：潮力每回合 +1，上限 3；部分技能消耗潮力。灯油每轮 -1，归零后每轮全体失去 1 点体力。',
            '',
            '灯油争夺（每回合各限一次）：泼油＝弃 1 张牌，灯油 -2，摸 1 张；续灯＝弃 1 张牌，灯油 +2，摸 1 张。',
            '灯灭之后：纵火者只要还活着就直接获胜——所以议长阵营必须守灯，纵火者要泼油拖熄；若纵火者已出局，灯灭只让每轮全体 -1 体力、议长再额外 -1。',
            '',
            '鸣灯：轮到你时公开宣告一名目标。本回合伤到他＝摸 1 张，没伤到＝弃 1 张（他已先被别人熄灭则不罚）。',
            '低语：已阵亡的玩家每轮可向一名存活者递出一张牌，这张牌对全场公开。',
            '',
            '卡牌基础：击（需目标打出挡）、挡、药、探（看牌堆顶）、给（摸牌）、拆（弃牌）、夺（拿牌）、决（决斗）。',
            '卡牌延时 / 群伤：潮（群伤）、烬（延时判定）、熄（封锁技能）；装备牌进入武器 / 护甲 / 坐骑区。',
            '',
            '身份：议长 4 体力，其余 3 体力；议长阵亡后，窃灯人需先助议长死亡再清场。',
            '',
            '交互：点击手牌查看说明；有合法目标时再点角色；技能栏只显示当前可用主动技。',
            '本机四人：每次换人前会黑屏传屏，避免看到上一位玩家的手牌。'
        ];
        // 正文框高度贴合内容行数（19 行 × 18.9），顶对齐到标题下方，避免中间空洞
        const ruleH = ruleArr.length * 18.9 + 6;
        label(main, ruleArr.join('\n'), 13.5, '#b7c9cd', 920, ruleH, 'left', true).node.setPosition(0, 232 - ruleH / 2);
        this.modalButton(main, '关闭', 180, 46, 0, -215, T.btnInk, () => this.closeModal(), 14);
    }

    /* ================= 结算 ================= */

    /** 结算页“读人”判词：把账本里的原料变成一句能用的结论 */
    private readOpponent(s: any) {
        if (!s || !s.players) return '';
        const rebels: any[] = s.players.filter((p: any) => p.role === 'rebel');
        if (!rebels.length) return '';
        const rebel: any = rebels.slice().sort((a: any, b: any) => ((b.stat && b.stat.pour) || 0) - ((a.stat && a.stat.pour) || 0))[0];
        const me: any = s.players[this.viewer] || s.players[0];
        const iAmRebel = me && me.role === 'rebel';
        const pf: any = (AI as any).PERSONAS && (AI as any).PERSONAS[rebel.persona];
        const ost: any = rebel.stat || {};
        const own = ost.pour || 0;
        const fed = ost.feed || 0;
        const othersFed = s.players.some((q: any) => q.idx !== rebel.idx && ((q.stat && q.stat.feed) || 0) > 0);
        const name = `${rebel.name}${pf ? `（${pf.label}）` : ''}`;
        // 实测 160 局：纵火者 96.9% 一次都没续过灯（别人至少续过一次），而“泼油最多”只有 30.6%（接近 25% 的瞎猜）
        // 所以判词教的是“从不续灯”，不是“泼油最多”
        let head: string;
        if (fed === 0 && othersFed) head = `读人：纵火者 ${name} 一次都没续过灯（泼油 ${own} 次）——守灯的人会往回添油，他只往下泼`;
        else if (fed === 0) head = `读人：纵火者 ${name} 没续过灯，可这局也没人续灯，账本读不出他`;
        else head = `读人：纵火者 ${name} 泼油 ${own} 次、还续过 ${fed} 次灯——他这局装过好人，光看账本抓不住`;
        if (iAmRebel) return `${head}。这局你就是他，下次坐议长那边再练读人。`;
        return head + '。';
    }

    private showResult(s: any) {
        this.resultShown = true;
        // 一局打完才计数：每 3 局给一次航程补给
        Progress.addPlay();
        // 结算页要压住牌桌：残留的呼吸描边会透过半透明遮罩，先停掉
        this.stopPulses();
        Sfx.play('win');
        if (!this.modalLayer) return;
        this.modalLayer.active = true;
        clearNode(this.modalLayer);
        const shade = uiNode(this.modalLayer, 'ResultShade', 1600, 900);
        shade.addComponent(BlockInputEvents);
        const g = shade.addComponent(Graphics) as any;
        g.fillColor = color(T.scrim, 250);
        this.fillScreenRect(g);
        g.fill();
        const gs0 = this.game && this.game.s;
        const hasEmber = !!(gs0 && gs0.firstDeath != null && (gs0.mode === 'local' || gs0.firstDeath === this.viewer));
        const pH = hasEmber ? 560 : 480;
        const top = pH / 2;
        const main = ornatePanel(this.modalLayer, 820, pH, T.panelDeep, 250, 14, T.frame);
        const win = s.winner || { text: '牌局结束' };
        const yTitle = top - 16 - 26;
        label(main, win.text, 34, win.faction === 'lord' ? T.accent : win.faction === 'rebel' ? T.danger : T.traitor, 700, 52, 'center').node.setPosition(0, yTitle);
        const ySub = yTitle - 26 - 8 - 13;
        label(main, `共 ${s.turnNo} 回合 · 第 ${s.round} 轮 · 阵亡 ${s.players.filter((p: any) => !p.alive).length} 人`, 14, '#9fb0bd', 700, 26, 'center').node.setPosition(0, ySub);
        const n = s.players.length;
        const cw = 172, gap = 10;
        const total = n * cw + (n - 1) * gap;
        const x0 = -(total / 2) + cw / 2;
        const yCards = ySub - 13 - 16 - 52;
        const reveals: any[] = [];
        s.players.forEach((p: any, i: number) => {
            const roleColor = p.role === 'lord' ? T.accent : p.role === 'rebel' ? T.danger : T.traitor;
            // 玩家卡骨架来自 ResultCard 预制体，身份文字的淡入仍由代码控制
            let cp = resultCard(main, cw, 104);
            if (cp) {
                cp.name = `result_${i}`;
                setPos(cp, x0 + i * (cw + gap), yCards);
            } else {
                cp = panel(main, cw, 104, '#101f26', 190, 7);
                setPos(cp, x0 + i * (cw + gap), yCards);
            }
            const frame = this.frames[p.charId] || null;
            let portrait = cp.getChildByName('Portrait');
            if (portrait) {
                const put = portrait.getComponent(UITransform);
                if (put) put.setContentSize(50, 50);
                const psp = portrait.getComponent(Sprite);
                if (psp) psp.spriteFrame = frame;
                setPos(portrait, -57, 2);
            } else {
                portrait = spriteNode(cp, 50, 50, frame, '#1d2a31');
                setPos(portrait, -57, 2);
            }
            if (!frame) label(portrait, p.char.name.slice(0, 1), 18, '#7f959c', 44, 44, 'center').node.setPosition(0, 0);
            this.seatField(cp, 'RName', p.char.name, 17, T.text, 96, 22, 'left', 21, 30);
            const roleLbl = this.seatField(cp, 'RRole', `${i === this.viewer ? '你' : p.name} · ${ROLE_NAME[p.role]}`, 10.5, roleColor, 96, 18, 'left', 21, 12);
            const rop = roleLbl.node.getComponent(UIOpacity) || roleLbl.node.addComponent(UIOpacity);
            rop.opacity = 0;
            reveals.push({ node: roleLbl.node, op: rop, i });
            this.seatField(cp, 'RState', `${p.alive ? '存活' : '阵亡'} · ${p.hp}/${p.maxHp}`, 11, p.alive ? '#8eae91' : '#b16b5f', 96, 18, 'left', 21, -8);
        });
        // 身份逐张揭晓：先揭别人、最后揭自己，把“谁是纵火者”这一刻留出来
        const seq = reveals.filter((r: any) => r.i !== this.viewer).concat(reveals.filter((r: any) => r.i === this.viewer));
        seq.forEach((r: any, k: number) => {
            this.scheduleOnce(() => {
                if (!r.node || !r.node.isValid || !r.op || !r.op.isValid) return;
                tween(r.op).to(0.22, { opacity: 255 }).start();
            }, 0.4 + k * 0.17);
        });
        const yRule = yCards - 52 - 26;
        const rule = uiNode(main, 'ResultRule', 680, 1);
        const rg = rule.addComponent(Graphics) as any;
        rg.fillColor = color('#3b4b4b', 150);
        rg.rect(-340, 0, 680, 1);
        rg.fill();
        setPos(rule, 0, yRule);
        // 复盘用的三个数：谁在守灯（续灯）、谁在泼油、灯是哪一轮熄的
        const st: any = s.stat || {};
        const vowTotal = (st.vowHit || 0) + (st.vowMiss || 0);
        const vowTxt = vowTotal ? `鸣灯兑现 ${st.vowHit}/${vowTotal}` : '鸣灯 0';
        const darkTxt = st.darkRound ? `灯灭于第 ${st.darkRound} 轮` : (s.oilEnabled ? '灯一直亮着' : '灯油未启用');
        label(main, `泼油 ${st.pour || 0} · 续灯 ${st.feed || 0} · ${vowTxt} · ${darkTxt}`, 11.5, T.dim, 700, 20, 'center').node.setPosition(0, yRule - 25);
        // 读人判词：把账本里的原料变成一句话——谁最像纵火者、第几轮就该看出来（结算页本来就揭身份，这里只是给个“下次怎么读”）
        const readTxt = this.readOpponent(s);
        if (readTxt) label(main, readTxt, 11.5, '#9fb6ad', 700, 26, 'center', true).node.setPosition(0, yRule - 52);

        // 灯务令：达成立刻换一次额外补给；没达成就留到下一局，不改目标
        const curOrderId = Progress.order();
        const curOrder = curOrderId ? orderById(curOrderId) : null;
        if (curOrder) {
            const me: any = s.players[this.viewer] || s.players[0];
            const mySide = me.role === 'lord' || me.role === 'loyal' ? 'lord' : me.role;
            const ctx = { stat: st, role: me.role, won: !!(s.winner && s.winner.faction === mySide) };
            let ok = false;
            try { ok = !!curOrder.test(ctx); } catch (e) { ok = false; }
            const progTxt = curOrder.prog ? curOrder.prog(ctx) : '';
            if (ok) {
                Progress.clearOrder();
                Progress.grantBonus();
                label(main, `灯务令达成：${curOrder.title} · 航程补给 +1`, 12, T.accentSoft, 700, 20, 'center').node.setPosition(0, yRule - 80);
                this.scheduleOnce(() => Sfx.play('heal'), 0.6);
            } else {
                label(main, `灯务令未达成：${curOrder.title}（${progTxt}）· 留到下一局`, 11.5, T.faint, 700, 20, 'center').node.setPosition(0, yRule - 80);
            }
        }
        label(main, '潮声暂歇，余烬未冷。', 11, T.faint, 700, 18, 'center').node.setPosition(0, yRule - (curOrder ? 102 : 78));
        if (this.tutorGame) {
            // 教学局结束要把“下一局会多出什么”说清楚，否则第二局突然冒弹窗最劝退
            label(main, '教学局到此为止 · 下一局开始：开局公开「鸣灯」宣告目标，兑现摸一张、落空弃一张；左下可接一条灯务令。', 11, '#8aa8a4', 700, 34, 'center', true).node.setPosition(0, yRule - (curOrder ? 134 : 110));
        }
        const yBtn = -top + 22 + 26;
        this.modalButton(main, '再来一局', 200, 52, -130, yBtn, T.btnGreen, () => {
            this.closeModal();
            this.startGame();
        }, 17);
        this.modalButton(main, '返回开局', 200, 52, 130, yBtn, '#3a2e22', () => {
            this.closeModal();
            this.showSetup();
        }, 17);
        if (hasEmber) {
            const ember = button(main, '进入余烬暗室', 220, 42, '#7a5a32', () => this.openEmber(), 14, T.btnText);
            setPos(ember.node, 0, yBtn + 26 + 14 + 21);
        }
    }
}





