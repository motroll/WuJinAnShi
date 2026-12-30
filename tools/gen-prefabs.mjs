/**
 * 生成 resources/ui/*.prefab（手写序列化 JSON 太容易错，用脚本产出，可重跑）
 * 运行：node tools/gen-prefabs.mjs
 * 说明：
 *  - 只生成「静态骨架」：底板/描边/头像位/文字位。高亮、描边变化、呼吸、目标环等动态状态仍由代码在
 *    预制体内部添加/改色，不改结构。
 *  - 底板用一张 48×48 的白色 9-slice 图（fill/line），tint 由代码给，所以一份预制体能配所有颜色。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'E:/AIGame/WuJinAnShi/assets/resources/ui';
const FILL = '439bbfe0-8885-42c9-9e93-e050d840b7e9@f9941';
const LINE = 'f9a2e5d5-becf-4cfb-a4ae-d1bcb550e2a4@f9941';

const rnd = () => {
    const cs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let s = '';
    for (let i = 0; i < 22; i++) s += cs[Math.floor(Math.random() * 64)];
    return s;
};

function col(hex, a = 255) {
    const h = hex.replace('#', '');
    return { __type__: 'cc.Color', r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a };
}

function buildPrefab(rootSpec) {
    const o = [null];
    const R = () => o.push(null) - 1;

    const comp = (type, extra) => {
        const cid = R();
        const infoId = R();
        o[infoId] = { __type__: 'cc.CompPrefabInfo', fileId: rnd() };
        o[cid] = Object.assign({
            __type__: type, _name: '', _objFlags: 0, node: null, _enabled: true,
            __prefab: { __id__: infoId }, _id: ''
        }, extra || {});
        return cid;
    };

    const spriteExtra = (sp) => Object.assign({
        _visFlags: 0, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
        _color: col(sp.color || '#ffffff', sp.alpha == null ? 255 : sp.alpha),
        _spriteFrame: sp.frame ? { __uuid__: sp.frame } : null,
        _type: sp.type == null ? 0 : sp.type,          // 0 SIMPLE / 1 SLICED
        _fillType: 0,
        _sizeMode: 0,                                   // CUSTOM：尺寸由节点决定
        _fillCenter: { __type__: 'cc.Vec2', x: 0, y: 0 },
        _fillStart: 0, _fillRange: 0,
        _isTrimmedMode: true, _useGrayscale: false, _atlas: null
    }, sp.extra || {});

    const labelExtra = (lb) => ({        _visFlags: 0, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
        _color: col(lb.color || '#ffffff'),
        _string: lb.text || '',
        _horizontalAlign: lb.align === 'center' ? 1 : lb.align === 'right' ? 2 : 0,
        _verticalAlign: 1,
        _actualFontSize: lb.size, _fontSize: lb.size,
        _fontFamily: 'Microsoft YaHei',
        _lineHeight: Math.round(lb.size * 1.35),
        _overflow: lb.overflow == null ? 0 : lb.overflow,   // 0 NONE / 1 CLAMP / 2 SHRINK
        _enableWrapText: !!lb.wrap,
        _font: null, _isSystemFontUsed: true,
        _isItalic: false, _isBold: false, _isUnderline: false, _underlineHeight: 2,
        _cacheMode: 0
    });

    /**
     * cc.Widget：让子节点跟着父节点尺寸走，而不是靠代码逐次 setContentSize。
     * alignFlags 位：TOP 1 / MID 2 / BOT 4 / LEFT 8 / CENTER 16 / RIGHT 32
     *  - fill: true        → 四边对齐（铺满父节点，45）
     *  - l/r/t/b 数值      → 指定边距
     * _alignMode 2 = ALWAYS（每帧校正，父节点尺寸一变立即跟随）
     */
    const widgetExtra = (wg) => {
        const flags = [];
        if (wg.fill) flags.push(1, 4, 8, 32);
        else {
            if (wg.t != null) flags.push(1);
            if (wg.b != null) flags.push(4);
            if (wg.l != null) flags.push(8);
            if (wg.r != null) flags.push(32);
            if (wg.cx) flags.push(16);
            if (wg.cy) flags.push(2);
        }
        return {
            _visFlags: 0, _alignFlags: flags.reduce((a, b) => a | b, 0),
            _left: wg.l != null ? wg.l : 0, _right: wg.r != null ? wg.r : 0,
            _top: wg.t != null ? wg.t : 0, _bottom: wg.b != null ? wg.b : 0,
            _horizontalCenter: 0, _verticalCenter: 0,
            _isAbsLeft: true, _isAbsRight: true, _isAbsTop: true, _isAbsBottom: true,
            _isAbsHorizontalCenter: true, _isAbsVerticalCenter: true,
            _originalWidth: 0, _originalHeight: 0,
            // AlignMode: ONCE=0, ALWAYS=1, ON_WINDOW_RESIZE=2（引擎 widget.ts:132/138/147）
            _alignMode: wg.mode == null ? 1 : wg.mode
        };
    };

    const node = (spec, parentId) => {
        const nodeId = R();
        const utId = comp('cc.UITransform', {
            _contentSize: { __type__: 'cc.Size', width: spec.w || 0, height: spec.h || 0 },
            _anchorPoint: { __type__: 'cc.Vec2', x: 0.5, y: 0.5 }
        });
        const compIds = [utId];
        if (spec.sprite) compIds.push(comp('cc.Sprite', spriteExtra(spec.sprite)));
        if (spec.label) compIds.push(comp('cc.Label', labelExtra(spec.label)));
        if (spec.widget) compIds.push(comp('cc.Widget', widgetExtra(spec.widget)));
        const pinfoId = R();
        const kids = (spec.children || []).map(c => node(c, nodeId));
        o[pinfoId] = { __type__: 'cc.PrefabInfo', root: { __id__: 1 }, asset: { __id__: 0 }, fileId: rnd() };
        o[nodeId] = {
            __type__: 'cc.Node', _name: spec.name, _objFlags: 0,
            _parent: parentId == null ? null : { __id__: parentId },
            _children: kids.map(i => ({ __id__: i })),
            _active: true,
            _components: compIds.map(i => ({ __id__: i })),
            _prefab: { __id__: pinfoId },
            _lpos: { __type__: 'cc.Vec3', x: spec.x || 0, y: spec.y || 0, z: 0 },
            _lrot: { __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 },
            _lscale: { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 },
            _layer: 33554432,
            _euler: { __type__: 'cc.Vec3', x: 0, y: 0, z: 0 },
            _id: ''
        };
        return nodeId;
    };

    node(rootSpec, null);
    o[0] = {
        __type__: 'cc.Prefab', _name: rootSpec.name, _objFlags: 0, _native: '',
        data: { __id__: 1 }, optimizationPolicy: 0, asyncLoadAssets: false, persistent: false
    };
    return o;
}

/** node 引用回填：组件对象通过 __prefab 无法定位，改为在 node() 里记录 */
function fixNodeRefs(arr) {
    // 每个 cc.Node 的 _components 列出组件 id，反查即可
    arr.forEach((it) => {
        if (it && it.__type__ === 'cc.Node') {
            it._components.forEach((ref) => {
                const c = arr[ref.__id__];
                if (c) c.node = { __id__: arr.indexOf(it) };
            });
        }
    });
    return arr;
}

function write(name, uuid, rootSpec) {
    const arr = fixNodeRefs(buildPrefab(rootSpec));
    fs.writeFileSync(path.join(DIR, `${name}.prefab`), JSON.stringify(arr, null, 2), 'utf8');
    const metaPath = path.join(DIR, `${name}.prefab.meta`);
    let u = uuid;
    if (fs.existsSync(metaPath)) {
        try { u = JSON.parse(fs.readFileSync(metaPath, 'utf8')).uuid || uuid; } catch (e) {}
    }
    fs.writeFileSync(metaPath, JSON.stringify({
        ver: '1.1.50', importer: 'prefab', imported: true, uuid: u,
        files: ['.json'], subMetas: {}, userData: { syncNodeName: name }
    }, null, 2), 'utf8');
    console.log(`${name}.prefab  nodes=${arr.filter(x => x && x.__type__ === 'cc.Node').length}  uuid=${u}`);
}

/* ---------------- Panel：底板 + 描边，尺寸/颜色全由代码给 ---------------- */
write('Panel', 'a1b2c3d4-0001-4a00-9b00-000000000001', {
    name: 'Panel', w: 200, h: 100,
    children: [
        { name: 'Fill', w: 200, h: 100, sprite: { frame: FILL, type: 1, color: '#101820' }, widget: { fill: true } },
        { name: 'Line', w: 200, h: 100, sprite: { frame: LINE, type: 1, color: '#33414c' }, widget: { fill: true } }
    ]
});

/* ---------------- Btn：底板 + 描边 + 居中文字 ---------------- */
write('Btn', 'a1b2c3d4-0002-4a00-9b00-000000000002', {
    name: 'Btn', w: 96, h: 28,
    children: [
        { name: 'Fill', w: 96, h: 28, sprite: { frame: FILL, type: 1, color: '#1b2a33' }, widget: { fill: true } },
        { name: 'Line', w: 96, h: 28, sprite: { frame: LINE, type: 1, color: '#6e5a37' }, widget: { fill: true } },
        {
            name: 'Text', w: 86, h: 24,
            label: { text: '按钮', size: 15, color: '#f0e6d1', align: 'center', overflow: 2 }, widget: { l: 5, r: 5, cy: true }
        }
    ]
});

/* ---------------- Seat：座位骨架（头像位 + 四行信息 + 底部一格） ---------------- */
write('Seat', 'a1b2c3d4-0003-4a00-9b00-000000000003', {
    name: 'Seat', w: 240, h: 122,
    children: [
        { name: 'Fill', w: 240, h: 122, sprite: { frame: FILL, type: 1, color: '#111b21' }, widget: { fill: true } },
        { name: 'Line', w: 240, h: 122, sprite: { frame: LINE, type: 1, color: '#33414c' }, widget: { fill: true } },
        { name: 'Avatar', w: 66, h: 66, x: -75, y: 15, sprite: { frame: null, type: 0, color: '#ffffff' } },
        { name: 'Name', w: 148, h: 20, x: 40, y: 42, label: { text: '席位', size: 14, color: '#f0e2c4', align: 'left' } },
        { name: 'Role', w: 148, h: 18, x: 40, y: 24, label: { text: '角色 · 称号', size: 11, color: '#8ea4aa', align: 'left' } },
        { name: 'Info', w: 148, h: 18, x: 40, y: 6, label: { text: '身份  ♥ 4/4  潮 0  手 0', size: 9.5, color: '#b7c5c9', align: 'left' } },
        { name: 'Equip', w: 148, h: 18, x: 40, y: -13, label: { text: '无装备 / 无判定', size: 10, color: '#9a8f79', align: 'left' } },
        { name: 'HpTag', w: 52, h: 18, x: 86, y: -13, label: { text: '', size: 10, color: '#df7a63', align: 'right' } },
        { name: 'FootTag', w: 84, h: 16, x: -62, y: -40, label: { text: '', size: 10, color: '#8b9ea6', align: 'center' } },
        { name: 'VowTag', w: 112, h: 16, x: -62, y: -40, label: { text: '', size: 10.5, color: '#9fd3ea', align: 'center' } }
    ]
});

/* ---------------- Card：手牌牌面（花色/点数徽标 + 牌名 + 类型） ---------------- */
write('Card', 'a1b2c3d4-0004-4a00-9b00-000000000004', {
    name: 'Card', w: 86, h: 116,
    children: [
        { name: 'Fill', w: 86, h: 116, sprite: { frame: FILL, type: 1, color: '#142128' }, widget: { fill: true } },
        { name: 'Band', w: 80, h: 34, y: 38, sprite: { frame: FILL, type: 1, color: '#cbd5d8', alpha: 26 } },
        { name: 'Line', w: 86, h: 116, sprite: { frame: LINE, type: 1, color: '#cbd5d8' }, widget: { fill: true } },
        { name: 'Badge', w: 76, h: 14, y: 41, label: { text: '潮A', size: 10, color: '#cbd5d8', align: 'left', overflow: 2 } },
        { name: 'Name', w: 72, h: 28, y: 10, label: { text: '牌名', size: 17, color: '#f0e2c4', align: 'center', overflow: 2 } },
        { name: 'Type', w: 76, h: 16, y: -40, label: { text: '基本', size: 9.5, color: '#aebfc0', align: 'center', overflow: 2 } }
    ]
});

/* ---------------- CharCard：开局页角色卡（头像 + 名字 + 称号 + 体力技能 + 提示） ---------------- */
write('CharCard', 'a1b2c3d4-0005-4a00-9b00-000000000005', {
    name: 'CharCard', w: 148, h: 130,
    children: [
        { name: 'Fill', w: 148, h: 130, sprite: { frame: FILL, type: 1, color: '#111c22' }, widget: { fill: true } },
        { name: 'Line', w: 148, h: 130, sprite: { frame: LINE, type: 1, color: '#33434b' }, widget: { fill: true } },
        { name: 'Portrait', w: 64, h: 52, y: 39, sprite: { frame: null, type: 0, color: '#ffffff' } },
        { name: 'CName', w: 136, h: 22, y: -2, label: { text: '角色', size: 16, color: '#efe2c6', align: 'center' } },
        { name: 'Title', w: 136, h: 18, y: -20, label: { text: '称号', size: 11, color: '#8ea4aa', align: 'center' } },
        { name: 'Meta', w: 140, h: 18, y: -37, label: { text: '♥ 4   技能', size: 10, color: '#c8b58b', align: 'center' } },
        { name: 'Hint', w: 136, h: 16, y: -56, label: { text: '点击选择', size: 10, color: '#6f858c', align: 'center' } }
    ]
});

/* ---------------- Banner：横幅（轮次 / 灯务令达成 / 开局身份条） ---------------- */
write('Banner', 'a1b2c3d4-0006-4a00-9b00-000000000006', {
    name: 'Banner', w: 560, h: 32,
    children: [
        { name: 'Fill', w: 560, h: 32, sprite: { frame: FILL, type: 1, color: '#12201c' }, widget: { fill: true } },
        { name: 'Line', w: 560, h: 32, sprite: { frame: LINE, type: 1, color: '#e0bd68' }, widget: { fill: true } },
        { name: 'BText', w: 528, h: 22, y: 0, label: { text: '横幅', size: 13, color: '#f0d18a', align: 'center' } },
        { name: 'BSub', w: 520, h: 17, y: -11, label: { text: '', size: 11.5, color: '#b7c5c9', align: 'left' } }
    ]
});

/* ---------------- ResultCard：结算页的玩家卡 ---------------- */
write('ResultCard', 'a1b2c3d4-0007-4a00-9b00-000000000007', {
    name: 'ResultCard', w: 172, h: 104,
    children: [
        { name: 'Fill', w: 172, h: 104, sprite: { frame: FILL, type: 1, color: '#101f26', alpha: 190 }, widget: { fill: true } },
        { name: 'Line', w: 172, h: 104, sprite: { frame: LINE, type: 1, color: '#33414c' }, widget: { fill: true } },
        { name: 'Portrait', w: 50, h: 50, x: -57, y: 2, sprite: { frame: null, type: 0, color: '#ffffff' } },
        { name: 'RName', w: 96, h: 22, x: 21, y: 30, label: { text: '角色', size: 17, color: '#efe2c6', align: 'left' } },
        { name: 'RRole', w: 96, h: 18, x: 21, y: 12, label: { text: '你 · 议长', size: 10.5, color: '#e7c56b', align: 'left' } },
        { name: 'RState', w: 96, h: 18, x: 21, y: -8, label: { text: '存活 · 4/4', size: 11, color: '#8eae91', align: 'left' } }
    ]
});

console.log('done');
