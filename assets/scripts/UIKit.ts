/**
 * 雾港·暗潮 · UI 工具
 * 静态骨架走 resources/ui/*.prefab（预制体）；预制体没加载到时回退到 Graphics，
 * 保证任何一步加载失败都还能看到界面。
 */
import { Color, Graphics, instantiate, Label, Layers, Node, Prefab, Sprite, SpriteFrame, UITransform, resources } from 'cc';
import { T } from './core/uitheme';

// 注意：这里必须是「单个、不含空格、不含逗号」的字体名。
// 写成 'Microsoft YaHei, PingFang SC, ...' 这类逗号列表会让 Label 的测量字体与渲染字体不一致
// （测量落到衬线、渲染落到雅黑），表现为「相邻汉字挤在一起、看起来像负字距」。
// 实测：'Microsoft YaHei, PingFang SC, Hiragino Sans GB, sans-serif' → 粘连；
//       '"Microsoft YaHei"' / 'SimHei' / 'sans-serif' → 正常。
export const UI_FONT = 'sans-serif';

/** 预制体登记表：由 WJGame.preload() 灌进来 */
const PF: any = { panel: null, btn: null, seat: null, card: null, charCard: null, banner: null, resultCard: null };

export function setPrefabs(map: any) { Object.assign(PF, map || {}); }
export function hasPrefab(key: string) { return !!PF[key]; }
export function getPrefab(key: string): Prefab | null { return PF[key] || null; }

export function loadPrefab(path: string): Promise<Prefab | null> {
    return new Promise(resolve => {
        resources.load(path, Prefab, (err: any, pf: Prefab) => {
            if (err || !pf) {
                console.warn('[WJ] load prefab failed', path, err && err.message);
                resolve(null);
            } else {
                resolve(pf);
            }
        });
    });
}

function fitChild(n: Node, name: string, w: number, h: number): Node | null {
    const c = n.getChildByName(name);
    if (!c) return null;
    const ut = c.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    return c;
}

function tint(n: Node | null, hex: string, alpha = 255) {
    const s = n && n.getComponent(Sprite);
    if (s) s.color = color(hex, alpha);
}

/** 按预制体画底板；返回 null 表示没有预制体，调用方回退 Graphics */
function prefabPanel(parent: Node, w: number, h: number, fill: string, alpha: number, stroke: string): Node | null {
    if (!PF.panel) return null;
    const n = instantiate(PF.panel) as Node;
    parent.addChild(n);
    const ut = n.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    tint(fitChild(n, 'Fill', w, h), fill, alpha);
    tint(fitChild(n, 'Line', w, h), stroke, 190);
    return n;
}

/** 按 Seat 预制体出座位卡；返回 null 表示回退 */
export function seatCard(parent: Node, w: number, h: number, fill: string, alpha: number, stroke: string): Node | null {
    if (!PF.seat) return null;
    const n = instantiate(PF.seat) as Node;
    parent.addChild(n);
    const ut = n.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    tint(fitChild(n, 'Fill', w, h), fill, alpha);
    tint(fitChild(n, 'Line', w, h), stroke, 190);
    return n;
}

/** 按 CharCard 预制体出开局角色卡；返回 null 表示回退 */
export function charCard(parent: Node, w: number, h: number, fill: string, stroke: string, selected: boolean): Node | null {
    if (!PF.charCard) return null;
    const n = instantiate(PF.charCard) as Node;
    parent.addChild(n);
    const ut = n.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    tint(fitChild(n, 'Fill', w, h), fill, 238);
    tint(fitChild(n, 'Line', w, h), stroke, selected ? 255 : 170);
    return n;
}

/** 手牌/弹窗共用一套牌面：mode='hand' 色带在上，mode='modal' 色带在下；返回 null 表示回退 */
export function cardFace(parent: Node, w: number, h: number, mode: 'hand' | 'modal' = 'hand'): Node | null {
    if (!PF.card) return null;
    const n = instantiate(PF.card) as Node;
    parent.addChild(n);
    const ut = n.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    const bandY = mode === 'hand' ? h / 2 - 20 : -h / 2 + 20;
    const nameY = mode === 'hand' ? 10 : h / 2 - 48;
    const typeY = mode === 'hand' ? -40 : -h / 2 + 20;
    const b = fitChild(n, 'Band', w - 6, 34);
    if (b) b.setPosition(0, bandY);
    const badge = n.getChildByName('Badge');
    if (badge) badge.setPosition(0, h / 2 - 17);
    const name = n.getChildByName('Name');
    if (name) name.setPosition(0, nameY);
    const type = n.getChildByName('Type');
    if (type) type.setPosition(0, typeY);
    if (mode === 'modal') {
        // 弹窗版把牌名压在色带上方，视觉上不留分隔线
        const dec = fitChild(n, 'Band', w - 6, 34);
        if (dec) dec.setPosition(0, bandY);
    }
    return n;
}

/** 按 Banner 预制体出横幅（轮次 / 灯务令 / 身份条） */
export function banner(parent: Node, w: number, h: number, fill: string, fillAlpha: number, stroke: string, strokeAlpha = 230): Node | null {
    if (!PF.banner) return null;
    const n = instantiate(PF.banner) as Node;
    parent.addChild(n);
    const ut = n.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    tint(fitChild(n, 'Fill', w, h), fill, fillAlpha);
    tint(fitChild(n, 'Line', w, h), stroke, strokeAlpha);
    return n;
}

/** 按 ResultCard 预制体出结算玩家卡 */
export function resultCard(parent: Node, w: number, h: number): Node | null {
    if (!PF.resultCard) return null;
    const n = instantiate(PF.resultCard) as Node;
    parent.addChild(n);
    const ut = n.getComponent(UITransform);
    if (ut) ut.setContentSize(w, h);
    const f = fitChild(n, 'Fill', w, h);
    const l = fitChild(n, 'Line', w, h);
    if (f) tint(f, '#101f26', 190);
    if (l) tint(l, T.line, 190);
    return n;
}

/** 改已有底板的配色（高亮、选中态用） */
export function setPanelColors(n: Node, fill?: string, alpha = 230, stroke?: string, strokeAlpha = 190) {
    if (!n || !n.isValid) return;
    if (fill) tint(n.getChildByName('Fill'), fill, alpha);
    if (stroke) tint(n.getChildByName('Line'), stroke, strokeAlpha);
}

/** 给预制体里某个 Sprite 子节点换色（色带、头像这类单一图元） */
export function tintChildOf(n: Node, childName: string, hex: string, alpha = 255, w = 0, h = 0) {
    if (!n || !n.isValid) return null;
    const c = n.getChildByName(childName);
    if (!c) return null;
    if (w && h) fitChild(n, childName, w, h);
    tint(c, hex, alpha);
    return c;
}

export function color(hex: string, alpha = 255): Color {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map(x => x + x).join('') : h;
    return new Color(
        parseInt(full.slice(0, 2), 16),
        parseInt(full.slice(2, 4), 16),
        parseInt(full.slice(4, 6), 16),
        alpha
    );
}

export function uiNode(parent: Node | null, name = 'node', w = 0, h = 0): Node {
    const n = new Node(name);
    n.layer = Layers.Enum.UI_2D;
    const ut = n.addComponent(UITransform);
    ut.setContentSize(w, h);
    ut.setAnchorPoint(0.5, 0.5);
    if (parent) parent.addChild(n);
    return n;
}

export function panel(parent: Node, w: number, h: number, fill = T.panel, alpha = 230, radius = 12, stroke = T.line): Node {
    // 圆角由预制体里的 9-slice 图决定（radius 参数只在回退分支生效）
    const pf = prefabPanel(parent, w, h, fill, alpha, stroke);
    if (pf) return pf;
    const n = uiNode(parent, 'panel', w, h);
    const g = n.addComponent(Graphics);
    g.fillColor = color(fill, alpha);
    g.strokeColor = color(stroke, 190);
    g.lineWidth = 1.5;
    g.roundRect(-w / 2, -h / 2, w, h, radius);
    g.fill();
    g.stroke();
    return n;
}

/** 带暗纹、内框和角花的深色底框，用于弹窗与结算面板。 */
export function ornatePanel(parent: Node, w: number, h: number, fill = '#0b161c', alpha = 248, radius = 14, accent = T.frame): Node {
    const n = panel(parent, w, h, fill, alpha, radius, accent);
    let g = n.getComponent(Graphics) as any;
    if (!g) {
        // 预制体底板是 Sprite，暗纹/罗盘画在它上面的一层 Graphics 里
        const l = n.getChildByName('Line');
        if (l) tint(l, accent, 200);
        g = uiNode(n, 'Ornate', w, h).addComponent(Graphics);
    }
    const l = -w / 2, r = w / 2, b = -h / 2, t = h / 2;

    // 内层细框
    g.strokeColor = color(accent, 95);
    g.lineWidth = 1;
    g.roundRect(l + 8, b + 8, w - 16, h - 16, 10);
    g.stroke();

    // 低对比经纬线
    g.strokeColor = color('#a9c1c2', 14);
    g.lineWidth = 1;
    for (let x = l + 24; x <= r - 24; x += 36) {
        g.moveTo(x, b + 14);
        g.lineTo(x, t - 14);
    }
    for (let y = b + 24; y <= t - 24; y += 36) {
        g.moveTo(l + 14, y);
        g.lineTo(r - 14, y);
    }
    g.stroke();

    // 低对比点阵，避免大面积纯色
    g.fillColor = color('#a9c1c2', 26);
    for (let x = l + 20; x <= r - 20; x += 28) {
        for (let y = b + 20; y <= t - 20; y += 28) {
            g.circle(x, y, 1.05);
        }
    }
    g.fill();

    // 中央罗盘水印
    const cx = 0, cy = 0, rad = Math.min(w, h) * 0.34;
    g.strokeColor = color(accent, 42);
    g.lineWidth = 1;
    g.circle(cx, cy, rad);
    g.circle(cx, cy, rad * 0.78);
    g.stroke();
    g.strokeColor = color(accent, 58);
    for (let i = 0; i < 8; i++) {
        const a = (Math.PI / 4) * i + Math.PI / 8;
        g.moveTo(cx + Math.cos(a) * rad * 0.16, cy + Math.sin(a) * rad * 0.16);
        g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
    }
    g.stroke();

    // 四角折线
    g.strokeColor = color(accent, 105);
    g.lineWidth = 1.4;
    const corner = (sx: number, sy: number) => {
        const x = sx * (w / 2 - 12), y = sy * (h / 2 - 12);
        g.moveTo(x - sx * 30, y);
        g.lineTo(x, y);
        g.lineTo(x, y - sy * 30);
        g.stroke();
    };
    corner(-1, 1);
    corner(1, 1);
    corner(-1, -1);
    corner(1, -1);

    // 顶边中央小菱形
    const oy = t - 11;
    g.strokeColor = color(accent, 120);
    g.lineWidth = 1.2;
    g.moveTo(0, oy + 7);
    g.lineTo(7, oy);
    g.lineTo(0, oy - 7);
    g.lineTo(-7, oy);
    g.close();
    g.stroke();
    return n;
}

export function label(
    parent: Node,
    text: string,
    size = 16,
    col = '#ffffff',
    w = 0,
    h = 0,
    align: 'left' | 'center' | 'right' = 'left',
    wrap = false
): Label {
    const n = uiNode(parent, 'label', w, h);
    const l = n.addComponent(Label);
    l.string = text;
    l.fontSize = size;
    l.lineHeight = Math.round(size * 1.35);
    l.color = color(col);
    l.fontFamily = UI_FONT;
    l.horizontalAlign = align === 'center' ? Label.HorizontalAlign.CENTER : align === 'right' ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.LEFT;
    l.verticalAlign = Label.VerticalAlign.CENTER;
    l.enableWrapText = wrap;
    l.overflow = wrap ? Label.Overflow.CLAMP : Label.Overflow.NONE;
    return l;
}

export interface ButtonView {
    node: Node;
    label: Label;
    bg: Graphics | null;
    setText: (t: string) => void;
    setColor: (c: string) => void;
}

export function button(
    parent: Node,
    text: string,
    w: number,
    h: number,
    bg = T.btnBase,
    cb: () => void,
    size = 15,
    textColor = '#f0e6d1'
): ButtonView {
    if (PF.btn) {
        const n = instantiate(PF.btn) as Node;
        parent.addChild(n);
        const ut = n.getComponent(UITransform);
        if (ut) ut.setContentSize(w, h);
        const f = fitChild(n, 'Fill', w, h);
        const ln = fitChild(n, 'Line', w, h);
        const t = fitChild(n, 'Text', Math.max(20, w - 10), Math.max(12, h - 4));
        tint(f, bg);
        tint(ln, '#6e5a37', 180);
        const l = (t ? t.getComponent(Label) : null) as Label;
        if (l) {
            l.string = text;
            l.fontSize = size;
            l.lineHeight = Math.round(size * 1.35);
            l.color = color(textColor);
        }
        n.on(Node.EventType.TOUCH_END, (e: any) => {
            if (e && e.propagationStopped) return;
            if (e) e.propagationStopped = true;
            cb();
        });
        return {
            node: n,
            label: l,
            bg: null,
            setText: (x: string) => { if (l && l.isValid) l.string = x; },
            setColor: (c: string) => tint(f, c)
        };
    }
    const n = uiNode(parent, 'button', w, h);
    const g = n.addComponent(Graphics);
    const draw = (c: string) => {
        g.clear();
        g.fillColor = color(c);
        g.strokeColor = color('#6e5a37', 180);
        g.lineWidth = 1.2;
        g.roundRect(-w / 2, -h / 2, w, h, 9);
        g.fill();
        g.stroke();
    };
    draw(bg);
    const l = label(n, text, size, textColor, w - 10, h - 4, 'center');
    l.node.setPosition(0, 0);
    n.on(Node.EventType.TOUCH_END, (e: any) => {
        if (e && e.propagationStopped) return;
        if (e) e.propagationStopped = true;
        cb();
    });
    return {
        node: n,
        label: l,
        bg: g,
        setText: (t: string) => { l.string = t; },
        setColor: (c: string) => { draw(c); }
    };
}

export function spriteNode(parent: Node, w: number, h: number, frame: SpriteFrame | null, fallback = '#24343d'): Node {
    const n = uiNode(parent, 'sprite', w, h);
    const ut = n.getComponent(UITransform);
    if (frame) {
        const sp = n.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.type = Sprite.Type.SIMPLE;
        sp.spriteFrame = frame;
        // Sprite 被添加时会按原图尺寸改节点，这里强制回到目标尺寸
        if (ut) ut.setContentSize(w, h);
    } else {
        const bg = n.addComponent(Graphics);
        bg.fillColor = color(fallback);
        bg.roundRect(-w / 2, -h / 2, w, h, 8);
        bg.fill();
    }
    return n;
}

export function loadFrame(path: string): Promise<SpriteFrame | null> {
    return new Promise(resolve => {
        resources.load(path, SpriteFrame, (err: any, sf: SpriteFrame) => {
            if (err || !sf) {
                console.warn('[WJ] load sprite failed', path, err && err.message);
                resolve(null);
            } else {
                resolve(sf);
            }
        });
    });
}

export function clearNode(node: Node | null): void {
    if (!node || !node.isValid) return;
    const children = node.children.slice();
    for (const c of children) {
        c.off(Node.EventType.TOUCH_START);
        c.off(Node.EventType.TOUCH_MOVE);
        c.off(Node.EventType.TOUCH_END);
        c.off(Node.EventType.TOUCH_CANCEL);
        c.removeFromParent();
        c.destroy();
    }
}

export function setPos(n: Node, x: number, y: number): void {
    n.setPosition(x, y, 0);
}
