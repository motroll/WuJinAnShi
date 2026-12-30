// @ts-nocheck
/* 《雾港·暗潮》 · AI 决策 */
import { FH } from './data';

/* 对手风格：只改权重与“愿不愿意继续出牌”，不改任何规则与判定。
   目的是让四个 AI 不再是同一个人的四份拷贝——同桌会同时出现“压上来打”和“留牌守灯”的人。
   风格挂在玩家名上（鸦影/铁面/渡客），同一局里稳定，玩家可以读人。 */
export const PERSONAS = {
    // 系数由 tools/sim-persona.mjs 实测定档（见 README「对手性子」）：
    // 初版 fierce atk1.18 / gambler oil1.25 会把阵营胜率推到 议长50.5 / 纵火28.5 / 窃灯21，
    // 压到下面这组后回到 51.0 / 24.5 / 24.5，同时三人出牌量仍拉开 1.7 倍（17.4 / 11.3 / 10.1）。
    balanced: { label: '均衡', atk: 1.0, heal: 1.0, support: 1.0, oil: 1.0, eagerness: 45, vowMin: 1 },
    fierce: { label: '激进', atk: 1.1, heal: 0.85, support: 0.95, oil: 1.06, eagerness: 40, vowMin: 1 },
    steady: { label: '稳健', atk: 0.88, heal: 1.2, support: 1.15, oil: 1.0, eagerness: 52, vowMin: 2 },
    gambler: { label: '赌徒', atk: 1.05, heal: 0.9, support: 0.9, oil: 1.14, eagerness: 38, vowMin: 1 }
};
export function personaOf(p) {
    return (p && PERSONAS[p.persona]) || PERSONAS.balanced;
}

function def(card) { return FH.CARDS[card.key]; }
  function value(card) {
    const d = def(card);
    if (d.type === 'equip') return 42;
    return FH.CARD_VALUE[card.key] || 30;
  }
  function isAlly(game, ai, q) {
    if (!q || q.idx === ai.idx) return true;
    if (ai.role === 'lord' || ai.role === 'loyal') {
      if (q.role === 'lord') return true;
      return (game.s.rebelScore[q.idx] || 0) <= -1;
    }
    if (ai.role === 'rebel') return (game.s.rebelScore[q.idx] || 0) >= 1;
    return false;
  }

  function enemyWeight(game, ai, q) {
    if (!q || q.idx === ai.idx) return -999;
    const score = game.s.rebelScore[q.idx] || 0;
    if (ai.role === 'lord' || ai.role === 'loyal') {
      if (q.role === 'lord') return -999;
      if (score < 0) return -50;
      return score * 4 + (q.hp <= 1 ? 6 : 0) + 1;
    }
    if (ai.role === 'rebel') {
      if (q.role === 'lord') return 110 + (q.hp <= 2 ? 20 : 0);
      if (score >= 1) return -50;
      return (-score) * 3 + (q.hp <= 1 ? 8 : 0) + 2;
    }
    if (ai.role === 'traitor') {
      const alive = game.alivePlayers().length;
      if (q.role === 'lord') return alive <= 2 ? 95 : 4;
      return 8 + q.hp * 3;
    }
    return 0;
  }

  function bestTarget(game, ai, filter) {
    let best = null, w = -999;
    for (const q of game.alivePlayers()) {
      if (q.idx === ai.idx) continue;
      if (filter && !filter(q)) continue;
      let v = enemyWeight(game, ai, q);
      if (v <= 0) continue;
      // 不盯着同一个人打：连续回合换目标，避免无证据时集火
      if (ai.flags && ai.flags.aiLast === q.idx) v -= 2.2;
      // 同权重时随机挑，避免永远选中座位靠前的玩家
      v += Math.random() * 0.8;
      if (v > w) { w = v; best = q; }
    }
    return { target: best, weight: w };
  }

  function reachable(game, ai, q) {
    return game.distance(ai.idx, q.idx) <= game.range(ai);
  }

  function cheapest(p, n, filter) {
    return p.hand.filter(c => !filter || filter(c))
      .slice()
      .sort((a, b) => value(a) - value(b))
      .slice(0, n);
  }

  function equipValue(game, p, card) {
    const d = def(card);
    const cur = p.equips[d.slot];
    if (!cur) return 62;
    if (d.slot === 'weapon') return (d.range || 1) > (def(cur).range || 1) ? 60 : 10;
    return 8;
  }

  function choosePlay(game, p) {
    const cands = [];
    const push = (score, payload) => { if (score > 0) cands.push({ score, payload }); };
    const inRangeEnemy = bestTarget(game, p, q => reachable(game, p, q));
    const me = p;

    for (const c of p.hand) {
      const d = def(c);
      const key = c.key;
      if (key === 'block') continue;

      if (d.type === 'equip') {
        push(equipValue(game, p, c), { kind: 'card', cardId: c.id, targets: [p.idx] });
        continue;
      }

      switch (key) {
        case 'strike': {
          if ((p.flags.attackUsed || 0) >= game.attackLimit(p)) break;
          if (!inRangeEnemy.target || inRangeEnemy.weight <= 0) break;
          const t = inRangeEnemy.target;
          push(t.hp <= 1 ? 96 : 64, { kind: 'card', cardId: c.id, targets: [t.idx] });
          break;
        }
        case 'heal': {
          if (p.hp <= p.maxHp - 2) push(74, { kind: 'card', cardId: c.id, targets: [p.idx] });
          else if (p.hp <= p.maxHp - 1) push(22, { kind: 'card', cardId: c.id, targets: [p.idx] });
          break;
        }
        case 'probe':
          push(72, { kind: 'card', cardId: c.id, targets: [p.idx] });
          break;
        case 'supply': {
          const who = p.hand.length <= 2 ? p : (game.alivePlayers().find(q => q.idx !== p.idx && isAlly(game, p, q)) || p);
          push(52, { kind: 'card', cardId: c.id, targets: [who.idx] });
          break;
        }
        case 'dismantle': {
          const t = bestTarget(game, p, q => game.hasAnyCards(q) && enemyWeight(game, p, q) > 0);
          if (t.target) push(56, { kind: 'card', cardId: c.id, targets: [t.target.idx] });
          break;
        }
        case 'seize': {
          const t = bestTarget(game, p, q => game.hasAnyCards(q) && game.distance(p.idx, q.idx) <= 1 && enemyWeight(game, p, q) > 0);
          if (t.target) push(58, { kind: 'card', cardId: c.id, targets: [t.target.idx] });
          break;
        }
        case 'duel': {
          if (p.hand.filter(x => x.key === 'strike').length === 0) break;
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0);
          if (t.target) push(t.target.hp <= 1 ? 84 : 58, { kind: 'card', cardId: c.id, targets: [t.target.idx] });
          break;
        }
        case 'surge': {
          const foes = game.alivePlayers().filter(q => q.idx !== p.idx && enemyWeight(game, p, q) > 2).length;
          if (foes >= 2) push(76, { kind: 'card', cardId: c.id, targets: game.alivePlayers().filter(q => q.idx !== p.idx).map(q => q.idx) });
          else if (foes === 1) push(30, { kind: 'card', cardId: c.id, targets: game.alivePlayers().filter(q => q.idx !== p.idx).map(q => q.idx) });
          break;
        }
        case 'ember': {
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0 && !q.judge.some(j => j.key === 'ember'));
          if (t.target) push(50, { kind: 'card', cardId: c.id, targets: [t.target.idx] });
          break;
        }
        case 'blackout': {
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0 && !q.judge.some(j => j.key === 'blackout'));
          if (t.target) push(54, { kind: 'card', cardId: c.id, targets: [t.target.idx] });
          break;
        }
      }
    }

    /* 主动技能 */
    for (const sid of p.char.skills) {
      if (!game.skillUsable(p, sid)) continue;
      switch (sid) {
        case 'lunchui': {
          const t = bestTarget(game, p, q => reachable(game, p, q) && enemyWeight(game, p, q) >= 2);
          if (t.target) push(t.target.hp <= 1 ? 98 : 74, { kind: 'skill', skill: sid, targets: [t.target.idx] });
          break;
        }
        case 'yinran': {
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0);
          if (t.target && p.hand.length >= 2) {
            push(t.target.hp <= 2 ? 88 : 56, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 2).map(c => c.id) });
          }
          break;
        }
        case 'bifa': {
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0);
          if (t.target) {
            push(t.target.hand.length === 0 ? 72 : 55, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 1).map(c => c.id) });
          }
          break;
        }
        case 'yinhang': {
          const lord = game.alivePlayers().find(q => q.role === 'lord' && q.idx !== p.idx);
          if (lord && (p.role === 'lord' || p.role === 'loyal')) {
            push(46, { kind: 'skill', skill: sid, targets: [lord.idx], cards: cheapest(p, 1).map(c => c.id) });
          }
          break;
        }
        case 'chuanshu': {
          const lord = game.alivePlayers().find(q => q.role === 'lord' && q.idx !== p.idx);
          if (lord && (p.role === 'lord' || p.role === 'loyal')) {
            const card = cheapest(p, 1)[0];
            if (card) push(44, { kind: 'skill', skill: sid, targets: [lord.idx], cards: [card.id], giveCardId: card.id });
          }
          break;
        }
        case 'pandian': {
          const t = bestTarget(game, p, q => q.hand.length > 0 && enemyWeight(game, p, q) > 0);
          if (t.target) push(52, { kind: 'skill', skill: sid, targets: [t.target.idx] });
          break;
        }
        case 'peiyao': {
          if (p.hp <= p.maxHp - 2) push(70, { kind: 'skill', skill: sid, targets: [p.idx], cards: cheapest(p, 2).map(c => c.id) });
          break;
        }
        case 'chaijie': {
          const handEquip = p.hand.filter(c => def(c).type === 'equip').sort((a, b) => value(a) - value(b))[0];
          let equipId = handEquip && handEquip.id;
          if (!equipId) {
            const slot = ['mount', 'armor', 'weapon'].find(s => p.equips[s]);
            if (slot) equipId = p.equips[slot].id;
          }
          if (equipId) push(52, { kind: 'skill', skill: sid, targets: [p.idx], cards: [equipId] });
          break;
        }
        case 'hudeng': {
          const t = game.alivePlayers()
            .filter(q => q.idx !== p.idx && q.hp < q.maxHp && isAlly(game, p, q))
            .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
          if (t) push(82, { kind: 'skill', skill: sid, targets: [t.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'buzhen':
          push(58, { kind: 'skill', skill: sid, targets: [p.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        case 'kaicang': {
          const t = game.alivePlayers().find(q => q.idx !== p.idx && isAlly(game, p, q));
          if (t) push(52, { kind: 'skill', skill: sid, targets: [t.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'qinna': {
          const t = bestTarget(game, p, q => reachable(game, p, q) && enemyWeight(game, p, q) > 0);
          if (t.target) push(t.target.hp <= 1 ? 96 : 76, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'bozheng': {
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0);
          if (t.target) push(t.target.hand.length === 0 ? 80 : 58, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'ceyu':
          push(55, { kind: 'skill', skill: sid, targets: [p.idx] });
          break;
        case 'fengguan': {
          const t = bestTarget(game, p, q => enemyWeight(game, p, q) >= 2);
          if (t.target) push(66, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 2).map(c => c.id) });
          break;
        }
        case 'hanmai': {
          const t = bestTarget(game, p, q => game.hasAnyCards(q) && enemyWeight(game, p, q) > 0);
          if (t.target) push(62, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'yijia': {
          const t = bestTarget(game, p, q => game.hasAnyCards(q) && game.distance(p.idx, q.idx) <= 1 && enemyWeight(game, p, q) > 0);
          if (t.target) push(68, { kind: 'skill', skill: sid, targets: [t.target.idx] });
          break;
        }
        case 'yinzhao':
          if (p.chao >= 1) push(58, { kind: 'skill', skill: sid, targets: [p.idx] });
          break;
        case 'luowang': {
          const t = bestTarget(game, p, q => ['weapon', 'armor', 'mount'].some(s => q.equips[s]) && enemyWeight(game, p, q) > 0);
          if (t.target) push(58, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'mingzhong':
          if (p.hand.length <= 3) push(42, { kind: 'skill', skill: sid, targets: [p.idx] });
          break;
        case 'taoxin': {
          const t = bestTarget(game, p, q => q.hand.length > 0 && enemyWeight(game, p, q) > 0);
          if (t.target) push(46, { kind: 'skill', skill: sid, targets: [t.target.idx], cards: cheapest(p, 1).map(c => c.id) });
          break;
        }
        case 'kaomeng': {
          const t = bestTarget(game, p, q => q.hand.length > 0 && enemyWeight(game, p, q) > 0);
          if (t.target) push(56, { kind: 'skill', skill: sid, targets: [t.target.idx] });
          break;
        }
      }
    }

    /* 灯油争夺：三套 v2 规则之一 */
    if (game.v2 && game.s.oilEnabled && !p.flags.oilActed && p.hand.length >= 2) {
      const oil = game.s.oil;
      const rebelSide = p.role === 'rebel' || p.role === 'traitor';
      const loyalSide = p.role === 'lord' || p.role === 'loyal';
      if (rebelSide && oil > 0 && p.hp >= 2) {
        push(oil <= 2 ? 80 : 58, { kind: 'takeOil' });
      }
      if (loyalSide && oil < game.s.oilMax) {
        if (oil <= 0) push(86, { kind: 'feedOil' });
        else if (oil <= 3) push(70, { kind: 'feedOil' });
        else if (oil <= 5) push(48, { kind: 'feedOil' });
      }
    }

    if (!cands.length) return { end: true };
    /* 按风格调整权重：不碰规则与判定，只决定“更愿意打 / 更愿意留 / 更愿意泼油” */
    const pf = personaOf(p);
    const ATK_CARD = { strike: 1, duel: 1, surge: 1, ember: 1, blackout: 1, dismantle: 1, seize: 1 };
    const HEAL_CARD = { heal: 1 };
    const SUP_CARD = { supply: 1, probe: 1 };
    const ATK_SKILL = { lunchui: 1, yinran: 1, qinna: 1, bozheng: 1, fengguan: 1, hanmai: 1, yijia: 1, pandian: 1, taoxin: 1, kaomeng: 1, luowang: 1 };
    const HEAL_SKILL = { peiyao: 1, hudeng: 1, buzhen: 1, chaijie: 1, yinzhao: 1 };
    const SUP_SKILL = { yinhang: 1, chuanshu: 1, kaicang: 1, ceyu: 1, mingzhong: 1 };
    for (const c of cands) {
        const pl = c.payload;
        let m = 1;
        if (!pl) { /* 保持原分 */ }
        else if (pl.kind === 'takeOil' || pl.kind === 'feedOil') m = pf.oil;
        else if (pl.kind === 'card') {
            const hit = p.hand.find(x => x.id === pl.cardId);
            const k = hit && hit.key;
            if (ATK_CARD[k]) m = pf.atk;
            else if (HEAL_CARD[k]) m = pf.heal;
            else if (SUP_CARD[k]) m = pf.support;
        } else if (pl.kind === 'skill') {
            if (ATK_SKILL[pl.skill]) m = pf.atk;
            else if (HEAL_SKILL[pl.skill]) m = pf.heal;
            else if (SUP_SKILL[pl.skill]) m = pf.support;
        }
        c.score *= m;
    }
    cands.sort((a, b) => b.score - a.score);
    const top = cands[0];
    if (top.score < pf.eagerness) return { end: true };
    if (top.payload && top.payload.targets && top.payload.targets.length && top.payload.targets[0] !== p.idx) {
      p.flags.aiLast = top.payload.targets[0];
    }
    return top.payload;
  }

  function chooseResponse(game, req) {
    const p = game.P(req.player);
    if (req.need === 'block') {
      const blocks = p.hand.filter(c => c.key === 'block');
      if (req.options && req.options.fog && p.equips.armor && p.equips.armor.key === 'fogcloak' && p.hp > 1) {
        return { special: 'fog' };
      }
      if (blocks.length) return { cardId: blocks[0].id };
      if (req.options && req.options.equip && game.hasSkill(p, 'luozha')) {
        const slot = ['mount', 'armor', 'weapon'].find(s => p.equips[s]);
        if (slot) return { special: 'equip', slot };
      }
      return null;
    }
    if (req.need === 'strike') {
      const strikes = p.hand.filter(c => c.key === 'strike');
      if (strikes.length && (p.hp > 1 || strikes.length > 1)) return { cardId: strikes[0].id };
      return null;
    }
    if (req.need === 'heal') {
      const heals = p.hand.filter(c => c.key === 'heal');
      if (!heals.length) return null;
      const dying = game.P(req.dying);
      if (dying.idx === p.idx) return { cardId: heals[0].id };
      if (isAlly(game, p, dying)) return { cardId: heals[0].id };
      return null;
    }
    return null;
  }

  function decide(game, req) {
    const p = game.P(req.player);
    switch (req.type) {
      case 'playAction':
        return choosePlay(game, p);
      case 'respond':
        return chooseResponse(game, req);
      case 'yesNo': {
        if (req.context === 'yulun') return { yes: p.hand.length >= 2 };
        if (req.context === 'gehou') return { yes: true };
        if (req.context === 'kutang') return { yes: true };
        if (req.context === 'suanzhang') return { yes: true };
        return { yes: true };
      }
      case 'chooseCards': {
        const ids = p.hand.slice().sort((a, b) => value(a) - value(b)).slice(0, req.count).map(c => c.id);
        return { cardIds: ids };
      }
      case 'chooseTake': {
        const sorted = req.cards.slice().sort((a, b) => value(b) - value(a));
        return { cardIds: sorted.slice(0, Math.min(req.max || 2, sorted.length)).map(c => c.id) };
      }
      case 'vow': {
        // 稳健的人只在有把握时宣告，赌徒见谁宣谁——直接影响“兑现 / 落空”这两种令
        const pf = personaOf(p);
        const t = bestTarget(game, p, q => enemyWeight(game, p, q) > 0);
        if (t.target && t.weight >= pf.vowMin) return { target: t.target.idx };
        return { target: null };
      }
      case 'whisper': {
        const allies = game.alivePlayers().filter(q => q.idx !== p.idx && isAlly(game, p, q));
        const hurt = allies.filter(q => q.hp < q.maxHp).sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
        const pick = hurt || allies[0] || null;
        return { target: pick ? pick.idx : null };
      }
      case 'pickCard': {
        const zones = req.zones || [];
        const equips = zones.filter(z => z.zone === 'equip');
        if (equips.length) {
          const weapon = equips.find(z => z.slot === 'weapon');
          return { zone: 'equip', slot: (weapon || equips[0]).slot };
        }
        const judge = zones.find(z => z.zone === 'judge');
        if (judge) return { zone: 'judge', index: judge.index };
        return { zone: 'hand' };
      }
      case 'choice': {
        const canDiscard = p.hand.length >= 2;
        return { id: canDiscard ? 'discard' : 'damage' };
      }
      case 'viewHand': {
        const t = game.P(req.target);
        if (!t.hand.length) return { cardId: null };
        const best = t.hand.slice().sort((a, b) => value(b) - value(a))[0];
        return { cardId: best.id };
      }
      default:
        return null;
    }
  }

  FH.AI = { decide, choosePlay, chooseResponse, isAlly, enemyWeight, PERSONAS, personaOf };
export { decide, choosePlay, chooseResponse, isAlly, enemyWeight };



