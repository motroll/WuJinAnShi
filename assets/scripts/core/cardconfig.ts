// @ts-nocheck
/* 卡牌配置：从 resources/config/cards.xml 读，覆盖 data.ts 里的同名定义。
   Cocos 3.8 没有 XmlAsset，所以 cards.xml 用 text 导入（见同名 .meta 的 importer），
   拿到的是一段字符串，这里用一个 40 行的小解析器读，避免依赖 DOM（原生/小游戏也能跑）。 */
import { resources, TextAsset } from 'cc';
import { FH } from './data';

const ENT: any = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unesc(s: string) {
    return String(s).replace(/&(amp|lt|gt|quot|apos);/g, (m: string, k: string) => ENT[k]);
}

export function parseCardsXml(xml: string) {
    const out: any[] = [];
    // 自闭合 <card .../> 与带正文 <card ...>desc</card> 都收
    const re = /<card\b([^>]*?)\/>|<card\b([^>]*)>([\s\S]*?)<\/card>/g;
    let m: any;
    while ((m = re.exec(xml))) {
        const rawAttrs = m[1] != null ? m[1] : m[2];
        const body = m[3] || '';
        const attrs: any = {};
        const ar = /([\w:-]+)\s*=\s*"([^"]*)"/g;
        let a: any;
        while ((a = ar.exec(rawAttrs))) attrs[a[1]] = unesc(a[2]);
        if (!attrs.key) continue;
        const def: any = {
            key: attrs.key,
            name: attrs.name || attrs.key,
            type: attrs.type || 'trick',
            copies: Number(attrs.copies || 1),
            desc: unesc(body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ')).trim()
        };
        if (attrs.slot) def.slot = attrs.slot;
        if (attrs.range) def.range = Number(attrs.range);
        out.push(def);
    }
    return out;
}

/** 覆盖进 FH.CARDS：老 key 保留原插入顺序（牌堆顺序不变），XML 里新增的 key 追加在后面 */
export function applyCards(defs: any[]) {
    for (const d of defs) FH.CARDS[d.key] = Object.assign({}, FH.CARDS[d.key] || {}, d);
    FH.CARD_XML = {
        ok: true,
        count: defs.length,
        copies: defs.reduce((a: number, d: any) => a + (d.copies || 0), 0)
    };
    return defs.length;
}

/** 读不到 / 解析失败就退回 data.ts 的硬编码，不阻塞开屏 */
export async function loadCardConfig() {
    try {
        const asset: any = await new Promise((res, rej) => {
            resources.load('config/cards', TextAsset, (e: any, a: any) => (e ? rej(e) : res(a)));
        });
        const defs = parseCardsXml(asset && asset.text ? asset.text : '');
        if (!defs.length) throw new Error('cards.xml 解析出 0 张牌');
        applyCards(defs);
        return FH.CARD_XML;
    } catch (e: any) {
        FH.CARD_XML = { ok: false, error: String((e && e.message) || e) };
        console.warn('[WJ] cards.xml 未生效，用 data.ts 兜底：', FH.CARD_XML.error);
        return FH.CARD_XML;
    }
}
