// @ts-nocheck
/* 《雾港·暗潮》 · 规则引擎（无 DOM 依赖，可在 Node 中无头运行） */
import { FH } from './data';

function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  class Game {
    constructor(cfg) {
      this.cfg = cfg || {};
      this.io = this.cfg.io || {};
      this.rng = mulberry32(this.cfg.seed != null ? this.cfg.seed : (Date.now() & 0x7fffffff));
      // v2：灯油争夺 / 鸣灯宣告 / 阵亡低语 三套规则；cfg.v2 === false 可关闭用于对照
      this.v2 = this.cfg.v2 !== false;
      this.dark = this.cfg.darkExtra == null ? true : !!this.cfg.darkExtra;
      this.feed2 = this.cfg.feed2 !== false;   // 续灯默认 +2：熄灯即纵火者胜之后，守灯必须够硬
      this.s = {
        players: [],
        deck: [],
        discard: [],
        log: [],
        lastCard: null,
        current: 0,
        turnNo: 0,
        round: 1,
        oil: this.cfg.oil != null ? this.cfg.oil : 8,
        oilMax: this.cfg.oilMax != null ? this.cfg.oilMax : 12,
        oilEnabled: !!this.cfg.oilEnabled,
        winner: null,
        firstDeath: null,
        mode: this.cfg.mode || 'solo',
        startedAt: Date.now(),
        // 结算用的过程计数：谁在守灯、灯是哪一轮熄的，复盘时最有用的几个数
        stat: { pour: 0, feed: 0, darkRound: null, firstDeathRound: null, vowHit: 0, vowMiss: 0 }
      };
      this.cardSeq = 0;
      this.s.rebelScore = [];
      this.buildDeck();
      this.buildPlayers(this.cfg.players || []);
      this.s.rebelScore = this.s.players.map(() => 0);
      this.s.deck = this.shuffle(this.s.deck);
      for (const p of this.s.players) this.draw(p, 4, true);
    }

    /* ---------- 基础 ---------- */
    shuffle(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }

    buildDeck() {
      const deck = [];
      // 可选：只发这些牌（新手小池实验 / 后续做解锁池用），不传就是全池
      const only = this.cfg && Array.isArray(this.cfg.deckKeys) ? this.cfg.deckKeys : null;
      for (const key of Object.keys(FH.CARDS)) {
        if (only && only.indexOf(key) < 0) continue;
        const def = FH.CARDS[key];
        for (let i = 0; i < def.copies; i++) {
          const suit = FH.SUIT_ORDER[(this.cardSeq + i) % 4];
          const num = ((this.cardSeq * 3 + i * 5) % 13) + 1;
          deck.push({ id: 'c' + (++this.cardSeq), key, suit, num });
        }
      }
      this.s.deck = deck;
    }

    buildPlayers(list) {
      this.s.players = list.map((p, idx) => {
        const ch = FH.CHARACTERS[p.charId] || FH.CHARACTERS[Object.keys(FH.CHARACTERS)[0]];
        const emberHp = Math.max(0, Number(p.emberBonus) || 0);
        const maxHp = ch.maxHp + emberHp + (p.role === 'lord' && list.length > 4 ? 1 : 0);
        return {
          idx, name: p.name || ('玩家' + (idx + 1)),
          charId: ch.id, char: ch,
          role: p.role, roleRevealed: p.role === 'lord',
          isAI: !!p.isAI,
          // 对手性子（ai.ts 的 PERSONAS）：引擎只做搬运，不参与判定
          persona: p.persona || 'balanced',
          maxHp, hp: maxHp,
          emberHp,
          hand: [],
          equips: { weapon: null, armor: null, mount: null },
          judge: [],
          chao: 0,
          alive: true,
          skipNextDraw: false,
          flags: {},
          vow: null,
          vowKept: false,
          // 每人一份灯油账：这些动作本来就是公开的（日志里人人看得到），只是以前没人替玩家数
          stat: { dmgDealt: 0, dmgTaken: 0, kills: 0, healed: 0, cardsUsed: 0, pour: 0, feed: 0, vowHit: 0, vowMiss: 0 }
        };
      });
    }

    P(i) { return this.s.players[i]; }
    alivePlayers() { return this.s.players.filter(p => p.alive); }
    nameOf(i) { return this.s.players[i] ? this.s.players[i].name : '？'; }

    hasSkill(p, id) { return p && p.char && p.char.skills.indexOf(id) >= 0; }

    bumpScore(idx, delta) {
      if (!this.s.rebelScore || this.s.rebelScore[idx] == null) return;
      this.s.rebelScore[idx] = Math.max(-9, Math.min(9, this.s.rebelScore[idx] + delta));
      this.notify({ type: 'score' });
    }

    log(text, tone) {
      this.s.log.push({ text, tone: tone || 'normal', t: this.s.turnNo });
      if (this.s.log.length > 300) this.s.log.shift();
      this.notify({ type: 'log', text, tone: tone || 'normal' });
    }

    notify(ev) {
      if (this.io.notify) this.io.notify(ev);
    }

    sleep(ms) {
      if (this.io.pause) return this.io.pause(ms);
      return Promise.resolve();
    }

    /* ---------- 牌堆 ---------- */
    popDeck() {
      if (!this.s.deck.length) this.restock();
      return this.s.deck.pop() || null;
    }

    restock() {
      if (!this.s.discard.length) return;
      this.s.deck = this.shuffle(this.s.discard);
      this.s.discard = [];
      this.log('弃牌堆洗回牌堆', 'system');
      this.notify({ type: 'restock' });
    }

    draw(p, n, silent) {
      const got = [];
      for (let i = 0; i < n; i++) {
        const c = this.popDeck();
        if (!c) break;
        p.hand.push(c);
        got.push(c);
      }
      if (!silent) {
        this.log(`${p.name} 摸了 ${got.length} 张牌`, 'draw');
        this.notify({ type: 'draw', player: p.idx, count: got.length });
      }
      return got;
    }

    findInHand(p, id) { return p.hand.find(c => c.id === id); }

    removeFromHand(p, card) {
      const i = p.hand.indexOf(card);
      if (i >= 0) p.hand.splice(i, 1);
      return card;
    }

    /* 从任意区域取牌，返回 {zone, card} */
    takeAnyCard(p, cardId) {
      const h = p.hand.find(c => c.id === cardId);
      if (h) { p.hand.splice(p.hand.indexOf(h), 1); return { zone: 'hand', card: h }; }
      for (const slot of ['weapon', 'armor', 'mount']) {
        const e = p.equips[slot];
        if (e && e.id === cardId) {
          p.equips[slot] = null;
          this.triggerEquipLost(p);
          return { zone: 'equip', slot, card: e };
        }
      }
      const j = p.judge.find(c => c.id === cardId);
      if (j) { p.judge.splice(p.judge.indexOf(j), 1); return { zone: 'judge', card: j }; }
      return null;
    }

    triggerEquipLost(p) {
      if (p.alive && this.hasSkill(p, 'zhongzhuang')) {
        this.draw(p, 1);
        this.log(`${p.name} 发动「重装」，摸一张牌`, 'skill');
      }
    }

    hasAnyCards(p) {
      const equipCount = ['weapon', 'armor', 'mount'].filter(k => p.equips[k]).length;
      return p.hand.length + equipCount + p.judge.length > 0;
    }

    zoneSummary(p) {
      const zones = [];
      if (p.hand.length) zones.push({ zone: 'hand', count: p.hand.length, label: `手牌 ×${p.hand.length}` });
      for (const slot of ['weapon', 'armor', 'mount']) {
        const c = p.equips[slot];
        if (c) zones.push({ zone: 'equip', slot, card: c, label: FH.CARDS[c.key].name });
      }
      p.judge.forEach((c, idx) => zones.push({ zone: 'judge', index: idx, card: c, label: `判定区 · ${FH.CARDS[c.key].name}` }));
      return zones;
    }

    /* ---------- 数值 ---------- */
    handLimit(p) {
      let n = p.hp;
      if (this.hasSkill(p, 'qingshen')) n += 2;
      if (this.hasSkill(p, 'tunliang')) n += 2;
      if (this.hasSkill(p, 'wuan')) n += 1;
      if (this.hasSkill(p, 'panpan')) n += 1;
      if (this.hasSkill(p, 'chaoxi')) n += 1;
      if (this.hasSkill(p, 'xundeng')) n -= 1;
      if (p.equips.weapon && p.equips.weapon.key === 'steambow') n -= 1;
      // 1 体力仍保留 1 张手牌，避免残血时完全无法留牌
      return Math.max(1, n);
    }

    attackLimit(p) {
      return 1 + (this.hasSkill(p, 'paojie') ? 1 : 0);
    }

    range(p) {
      const w = p.equips.weapon;
      let r = w ? (FH.CARDS[w.key].range || 1) : 1;
      if (this.hasSkill(p, 'shouwang')) r += 1;
      return r;
    }

    distance(a, b) {
      if (a === b) return 0;
      const alive = this.alivePlayers();
      const ai = alive.indexOf(this.P(a)), bi = alive.indexOf(this.P(b));
      if (ai < 0 || bi < 0) return 99;
      const n = alive.length;
      let d = Math.abs(ai - bi);
      d = Math.min(d, n - d);
      if (this.hasSkill(this.P(a), 'anxing')) d -= 1;
      if (this.hasSkill(this.P(a), 'ceying')) d -= 1;
      if (this.P(a).equips.mount && this.P(a).equips.mount.key === 'skiff') d -= 1;
      if (this.P(b).equips.mount && this.P(b).equips.mount.key === 'barge') d += 1;
      if (this.P(b).equips.armor && this.P(b).equips.armor.key === 'whalebone') d += 1;
      if (this.hasSkill(this.P(b), 'huanliu')) d += 1;
      if (this.hasSkill(this.P(b), 'dubo')) d += 1;
      return Math.max(1, d);
    }

    turnOrderFrom(idx) {
      const out = [];
      const n = this.s.players.length;
      for (let i = 0; i < n; i++) {
        const p = this.P((idx + i) % n);
        if (p.alive) out.push(p);
      }
      return out;
    }

    /* ---------- 交互封装 ---------- */
    ask(req) {
      if (!this.io.request) return Promise.resolve(null);
      return Promise.resolve(this.io.request(req)).then(r => r || null);
    }

    yesNo(p, text, context) {
      return this.ask({ type: 'yesNo', player: p.idx, text, context: context || '' }).then(r => !!(r && r.yes));
    }

    async chooseCards(p, count, reason) {
      const resp = await this.ask({ type: 'chooseCards', player: p.idx, count, reason, cards: p.hand.slice() });
      if (!resp || !resp.cardIds) return [];
      return resp.cardIds.filter(id => p.hand.some(c => c.id === id)).slice(0, count);
    }

    async pickCard(by, target, reason) {
      if (!this.hasAnyCards(target)) return null;
      const resp = await this.ask({
        type: 'pickCard', player: by.idx, target: target.idx, reason,
        zones: this.zoneSummary(target)
      });
      if (!resp) return null;
      let got = null;
      if (resp.zone === 'hand' && target.hand.length) {
        const i = Math.floor(this.rng() * target.hand.length);
        got = target.hand.splice(i, 1)[0];
      } else if (resp.zone === 'equip' && target.equips[resp.slot]) {
        got = target.equips[resp.slot];
        target.equips[resp.slot] = null;
        this.triggerEquipLost(target);
      } else if (resp.zone === 'judge' && target.judge.length) {
        const i = Math.min(resp.index || 0, target.judge.length - 1);
        got = target.judge.splice(i, 1)[0];
      }
      return got;
    }

    async pickEquip(by, target, reason) {
      const zones = this.zoneSummary(target).filter(z => z.zone === 'equip');
      if (!zones.length) return null;
      const resp = await this.ask({
        type: 'pickCard', player: by.idx, target: target.idx, reason, zones
      });
      if (!resp) return null;
      const slot = resp.slot;
      if (resp.zone === 'equip' && target.equips[slot]) {
        const got = target.equips[slot];
        target.equips[slot] = null;
        this.triggerEquipLost(target);
        return got;
      }
      return null;
    }

    /* ---------- 可用性 ---------- */
    legalTargetsFor(p, card) {
      const def = FH.CARDS[card.key];
      if (!def) return null;
      if (def.type === 'equip') return [p.idx];
      const others = this.alivePlayers().filter(q => q.idx !== p.idx);
      switch (card.key) {
        case 'strike':
          if ((p.flags.attackUsed || 0) >= this.attackLimit(p)) return null;
          return others.filter(q => this.distance(p.idx, q.idx) <= this.range(p)).map(q => q.idx);
        case 'block':
          return null;
        case 'heal':
          return p.hp < p.maxHp ? [p.idx] : null;
        case 'probe':
          return [p.idx];
        case 'supply':
          return this.alivePlayers().map(q => q.idx);
        case 'dismantle':
          return others.filter(q => this.hasAnyCards(q)).map(q => q.idx);
        case 'seize':
          return others.filter(q => this.hasAnyCards(q) && this.distance(p.idx, q.idx) <= 1).map(q => q.idx);
        case 'duel':
          return others.map(q => q.idx);
        case 'surge':
          return others.map(q => q.idx);
        case 'ember':
        case 'blackout':
          return others.filter(q => !q.judge.some(c => c.key === card.key)).map(q => q.idx);
        case 'equip':
          return [p.idx];
        default:
          return null;
      }
    }

    cardUsable(p, card) {
      const t = this.legalTargetsFor(p, card);
      return !!(t && t.length);
    }

    canUseCard(p, card, targets) {
      const legal = this.legalTargetsFor(p, card);
      if (!legal || !legal.length) return false;
      targets = targets || [];
      if (card.key === 'surge') {
        return targets.length === legal.length && legal.every(t => targets.indexOf(t) >= 0);
      }
      return targets.length === 1 && legal.indexOf(targets[0]) >= 0;
    }

    /* ---------- 卡牌结算 ---------- */
    async useCard(p, card, targets) {
      if (!this.canUseCard(p, card, targets)) return false;
      const def = FH.CARDS[card.key];
      this.removeFromHand(p, card);
      p.stat.cardsUsed++;
      this.s.lastCard = card;
      this.notify({ type: 'cardUsed', player: p.idx, card, targets });
      const targetText = card.key === 'surge'
        ? '所有其他角色'
        : targets.map(i => this.nameOf(i)).join('、');
      this.log(`${p.name} 使用「${def.name}」${targetText ? ' → ' + targetText : ''}`, 'use');
      await this.sleep(420);

      if (def.type === 'equip') {
        await this.equipCard(p, card);
        return true;
      }
      if (def.type === 'delayed') {
        const t = this.P(targets[0]);
        card.judgeOwner = p.idx;
        t.judge.push(card);
        this.notify({ type: 'delayed', player: t.idx, card });
        this.log(`「${def.name}」置于 ${t.name} 的判定区`, 'use');
        await this.sleep(300);
        return true;
      }

      this.s.discard.push(card);
      switch (card.key) {
        case 'strike':
          p.flags.attackUsed = (p.flags.attackUsed || 0) + 1;
          await this.resolveStrike(p, card, targets[0]);
          break;
        case 'duel':
          await this.resolveDuel(p, card, targets[0]);
          break;
        case 'surge':
          await this.resolveSurge(p, card);
          break;
        case 'dismantle':
          await this.resolvePickCard(p, targets[0], '拆械');
          break;
        case 'seize':
          await this.resolvePickCard(p, targets[0], '夺取', true);
          break;
        case 'heal':
          await this.resolveHeal(p, card, targets[0], false);
          break;
        case 'probe':
          this.draw(p, 2);
          break;
        case 'supply':
          this.draw(this.P(targets[0]), 2);
          break;
        case 'ember':
        case 'blackout':
          break;
      }
      return true;
    }

    async equipCard(p, card) {
      const slot = FH.CARDS[card.key].slot || 'weapon';
      const old = p.equips[slot];
      p.equips[slot] = card;
      if (old) {
        this.s.discard.push(old);
        this.triggerEquipLost(p);
        this.log(`${p.name} 弃置了「${FH.CARDS[old.key].name}」`, 'system');
      }
      this.log(`${p.name} 装备「${FH.CARDS[card.key].name}」`, 'equip');
      this.notify({ type: 'equip', player: p.idx, slot, card });
      if (this.hasSkill(p, 'dingmu')) {
        this.draw(p, 1);
        this.log(`${p.name} 发动「钉木」，摸一张牌`, 'skill');
      }
      await this.sleep(300);
    }

    async resolvePickCard(by, targetIdx, label, steal) {
      const t = this.P(targetIdx);
      if (t.role === 'lord' && by !== t) this.bumpScore(by.idx, 1);
      const got = await this.pickCard(by, t, `${label}：选择 ${t.name} 的一张牌`);
      if (!got) {
        this.log(`「${label}」未取到牌`, 'system');
        return;
      }
      if (steal) {
        by.hand.push(got);
        this.log(`${by.name} 夺取了 ${t.name} 的「${FH.CARDS[got.key].name}」`, 'use');
      } else {
        this.s.discard.push(got);
        this.log(`${by.name} 弃置了 ${t.name} 的「${FH.CARDS[got.key].name}」`, 'use');
      }
      this.notify({ type: 'pick', player: by.idx, target: targetIdx, card: got, steal: !!steal });
      await this.sleep(400);
    }

    async resolveStrike(source, card, targetIdx) {
      const t = this.P(targetIdx);
      if (!t.alive) return;
      let strikeGuard = false;

      // 柳先生 · 说解
      if (source && source.alive && source.hand.length > 0
        && this.hasSkill(t, 'shuojie') && !t.flags.shuojieUsed && t.hand.length > 0) {
        const yes = await this.yesNo(t, '是否发动「说解」：弃一张牌，令使用者弃一张牌，此「击」伤害 -1？', 'shuojie');
        if (yes) {
          const picked = await this.chooseCards(t, 1, '说解：弃置一张牌');
          if (picked.length) {
            t.flags.shuojieUsed = true;
            this.discardIds(t, picked);
            const sourcePick = await this.chooseCards(source, 1, '说解：弃置一张牌');
            if (sourcePick.length) this.discardIds(source, sourcePick);
            strikeGuard = true;
            this.log(`${t.name} 发动「说解」，此「击」伤害 -1`, 'skill');
            this.notify({ type: 'skill', player: t.idx, skill: 'shuojie' });
          }
        }
      }

      // 温辞 · 舆论
      if (t.alive && this.hasSkill(t, 'yulun') && !t.flags.yulunUsed && t.hand.length > 0) {
        const yes = await this.yesNo(t, '是否发动「舆论」：弃一张牌，令此「击」无效，使用者摸一张牌？', 'yulun');
        if (yes) {
          const picked = await this.chooseCards(t, 1, '舆论：弃置一张牌');
          if (picked.length) {
            t.flags.yulunUsed = true;
            this.discardIds(t, picked);
            this.log(`${t.name} 发动「舆论」，此「击」无效`, 'skill');
            this.draw(source, 1);
            this.notify({ type: 'cancel', player: t.idx, card: 'strike' });
            await this.sleep(400);
            return;
          }
        }
      }

      const blocked = await this.requestBlock(t, source);
      if (blocked) return;

      const dmg = await this.dealDamage(source, t, strikeGuard ? 0 : 1, 'normal', { strike: true });
      if (dmg > 0 && t.alive && this.hasSkill(source, 'gehou')) {
        const yes = await this.yesNo(source, '是否发动「割喉」：弃置受伤角色一张牌？', 'gehou');
        if (yes) {
          const got = await this.pickCard(source, t, `割喉：选择 ${t.name} 的一张牌`);
          if (got) {
            this.s.discard.push(got);
            this.log(`${source.name} 发动「割喉」，弃置了 ${t.name} 的「${FH.CARDS[got.key].name}」`, 'skill');
          }
        }
      }
    }

    async requestBlock(t, source) {
      const blocks = t.hand.filter(c => c.key === 'block');
      const hasFog = t.equips.armor && t.equips.armor.key === 'fogcloak';
      const hasEquip = this.hasSkill(t, 'luozha') && ['weapon', 'armor', 'mount'].some(s => t.equips[s]);
      if (!blocks.length && !hasFog && !hasEquip) return false;

      const resp = await this.ask({
        type: 'respond', need: 'block', player: t.idx, source: source.idx,
        options: { fog: !!hasFog, equip: !!hasEquip, blocks: blocks.length }
      });
      if (!resp) return false;

      if (resp.special === 'fog' && hasFog) {
        const jc = this.popDeck();
        if (!jc) return false;
        this.s.discard.push(jc);
        this.notify({ type: 'judge', player: t.idx, card: jc, context: 'fog' });
        this.log(`${t.name} 以「雾灯罩」判定：${FH.SUITS[jc.suit].name}${FH.numLabel(jc.num)}`, 'judge');
        await this.sleep(500);
        if (jc.suit === 'mist' || jc.suit === 'tide') {
          this.log(`「雾灯罩」判定成功，抵消此「击」`, 'skill');
          return true;
        }
        this.log(`「雾灯罩」判定失败`, 'system');
        return false;
      }

      if (resp.special === 'equip' && hasEquip) {
        const slot = resp.slot;
        const card = t.equips[slot];
        if (!card) return false;
        t.equips[slot] = null;
        this.s.discard.push(card);
        this.triggerEquipLost(t);
        this.log(`${t.name} 发动「落闸」，将「${FH.CARDS[card.key].name}」当「挡」使用`, 'skill');
        this.notify({ type: 'block', player: t.idx, card });
        await this.sleep(300);
        return true;
      }

      if (resp.cardId) {
        const card = this.findInHand(t, resp.cardId);
        if (!card || card.key !== 'block') return false;
        this.removeFromHand(t, card);
        this.s.discard.push(card);
        this.log(`${t.name} 打出「挡」`, 'use');
        this.notify({ type: 'block', player: t.idx, card });
        if (this.hasSkill(t, 'zhijie')) {
          this.draw(t, 1);
          this.log(`${t.name} 发动「织结」，摸一张牌`, 'skill');
        }
        await this.sleep(300);
        return true;
      }
      return false;
    }

    async resolveDuel(p, card, targetIdx) {
      let active = this.P(targetIdx);
      let other = p;
      let guard = 0;
      while (active.alive && other.alive && guard++ < 12 && !this.s.winner) {
        const resp = await this.ask({
          type: 'respond', need: 'strike', player: active.idx, source: other.idx, context: 'duel'
        });
        if (!resp || !resp.cardId) {
          this.log(`${active.name} 未能打出「击」，受到 1 点伤害`, 'damage');
          await this.dealDamage(other, active, 1, 'normal', { duel: true });
          return;
        }
        const c = this.findInHand(active, resp.cardId);
        if (!c || c.key !== 'strike') {
          this.log(`${active.name} 未能打出「击」，受到 1 点伤害`, 'damage');
          await this.dealDamage(other, active, 1, 'normal', { duel: true });
          return;
        }
        this.removeFromHand(active, c);
        this.s.discard.push(c);
        this.notify({ type: 'duel', player: active.idx, card: c });
        this.log(`${active.name} 打出「击」`, 'use');
        await this.sleep(350);
        const tmp = active; active = other; other = tmp;
      }
    }

    async resolveSurge(p, card) {
      for (const q of this.turnOrderFrom(p.idx)) {
        if (q.idx === p.idx || !q.alive || this.s.winner) continue;
        const blocked = await this.requestBlock(q, p);
        if (!blocked) {
          this.log(`${q.name} 未打出「挡」`, 'damage');
          await this.dealDamage(p, q, 1, 'normal', { surge: true });
        }
        if (!q.alive) continue;
      }
    }

    async resolveHeal(p, card, targetIdx, dying) {
      const t = this.P(targetIdx);
      if (!dying && t.hp >= t.maxHp) return false;
      t.hp = Math.min(t.maxHp, t.hp + 1);
      t.stat.healed++;
      if (t.role === 'lord' && p !== t) this.bumpScore(p.idx, -2);
      this.notify({ type: 'heal', player: t.idx, amount: 1, source: p.idx });
      this.log(`${p.name} 使用「药」，${t.name} 回复 1 点体力（${t.hp}/${t.maxHp}）`, 'heal');
      await this.sleep(420);
      if (this.hasSkill(p, 'kutang')) {
        const yes = await this.yesNo(p, `是否发动「苦汤」令 ${t.name} 摸一张牌？`, 'kutang');
        if (yes) this.draw(t, 1);
      }
      return true;
    }

    /* ---------- 伤害与死亡 ---------- */
    async dealDamage(source, target, amount, type, info) {
      info = info || {};
      if (!target || !target.alive || amount <= 0) return 0;
      let dmg = amount;

      if (source && source.alive) {
        if (this.hasSkill(source, 'liaoyuan') && info.ember) dmg += 1;
        if (source.equips.weapon && source.equips.weapon.key === 'guillotine' && info.strike) dmg += 1;
      }
      if (type === 'fire' && target.equips.armor && target.equips.armor.key === 'ironvest') dmg -= 1;
      if (source && source !== target && this.hasSkill(target, 'tiegu') && !target.flags.tieguUsed && source.hand.length <= target.hand.length) {
        dmg -= 1;
        target.flags.tieguUsed = true;
        this.log(`${target.name} 发动「铁骨」，伤害 -1`, 'skill');
      }

      dmg = Math.max(0, dmg);
      if (dmg === 0) {
        this.log(`伤害被完全抵消（${target.name}）`, 'system');
        this.notify({ type: 'damageZero', player: target.idx });
        await this.sleep(300);
        return 0;
      }

      target.hp -= dmg;
      target.stat.dmgTaken += dmg;
      if (source && source !== target) {
        source.stat.dmgDealt += dmg;
        source.flags.dealtDamage = true;
        if (this.v2 && source.vow != null && source.vow === target.idx) source.vowKept = true;
      }
      if (source && source !== target && target.role === 'lord' && source.role !== 'lord') {
        this.bumpScore(source.idx, 2);
      }
      this.log(`${target.name} 受到 ${dmg} 点${type === 'fire' ? '火焰' : ''}伤害（${target.hp}/${target.maxHp}）`, 'damage');
      this.notify({ type: 'damage', player: target.idx, amount: dmg, source: source ? source.idx : null, hp: target.hp });
      await this.sleep(520);

      if (target.hp > 0 && this.hasSkill(target, 'ranzhi') && target.hand.length > 0) {
        const yes = await this.yesNo(target, '是否发动「燃纸」：弃一张牌，然后摸一张牌？', 'ranzhi');
        if (yes) {
          const picked = await this.chooseCards(target, 1, '燃纸：弃置一张牌');
          if (picked.length) {
            this.discardIds(target, picked);
            this.draw(target, 1);
            this.log(`${target.name} 发动「燃纸」，弃一张牌并摸一张牌`, 'skill');
          }
        }
      }

      if (target.hp <= 0) await this.dying(target, source);
      return dmg;
    }

    async dying(p, source) {
      if (!p.alive || this.s.winner) return;
      this.log(`${p.name} 濒死，等待救治`, 'danger');
      this.notify({ type: 'dying', player: p.idx });
      await this.sleep(450);

      for (const q of this.turnOrderFrom(p.idx)) {
        while (p.hp <= 0 && q.alive && !this.s.winner) {
          if (!q.hand.some(c => c.key === 'heal')) break;
          const resp = await this.ask({
            type: 'respond', need: 'heal', player: q.idx,
            dying: p.idx, source: source ? source.idx : null
          });
          if (!resp || !resp.cardId) break;
          const card = this.findInHand(q, resp.cardId);
          if (!card || card.key !== 'heal') break;
          this.removeFromHand(q, card);
          this.s.discard.push(card);
          p.hp += 1;
          this.notify({ type: 'heal', player: p.idx, amount: 1, source: q.idx });
          this.log(`${q.name} 使用「药」救治 ${p.name}（${p.hp} 体力）`, 'heal');
          await this.sleep(450);
          if (this.hasSkill(q, 'kutang')) {
            const yes = await this.yesNo(q, `是否发动「苦汤」令 ${p.name} 摸一张牌？`, 'kutang');
            if (yes) this.draw(p, 1);
          }
        }
      }
      if (p.hp <= 0) await this.killPlayer(p, source);
    }

    async killPlayer(p, source) {
      if (this.s.firstDeath == null) {
        this.s.firstDeath = p.idx;
        this.s.stat.firstDeathRound = this.s.round;
      }
      p.alive = false;
      p.roleRevealed = true;
      p.hp = Math.min(p.hp, 0);
      for (const c of p.hand) this.s.discard.push(c);
      p.hand = [];
      for (const slot of ['weapon', 'armor', 'mount']) {
        if (p.equips[slot]) { this.s.discard.push(p.equips[slot]); p.equips[slot] = null; }
      }
      for (const c of p.judge) this.s.discard.push(c);
      p.judge = [];
      this.log(`${p.name} 阵亡（${FH.ROLES[p.role].name}）`, 'death');
      this.notify({ type: 'death', player: p.idx, role: p.role, first: this.s.firstDeath === p.idx });
      await this.sleep(700);

      if (source && source.alive && source !== p) {
        source.stat.kills++;
        if (p.role === 'rebel') {
          this.draw(source, 3);
          this.log(`${source.name} 击杀纵火者，摸三张牌`, 'reward');
        }
        if (p.role === 'loyal' && source.role === 'lord') {
          for (const c of source.hand) this.s.discard.push(c);
          source.hand = [];
          for (const slot of ['weapon', 'armor', 'mount']) {
            if (source.equips[slot]) { this.s.discard.push(source.equips[slot]); source.equips[slot] = null; }
          }
          this.log(`议长误杀议员，弃置全部手牌与装备`, 'danger');
        }
      }
      this.checkWin();
      await this.sleep(200);
    }

    checkWin() {
      if (this.s.winner) return;
      const alive = this.alivePlayers();
      const lord = this.s.players.find(p => p.role === 'lord');
      let faction = null;
      let dark = false;
      if (alive.length === 1) {
        const last = alive[0];
        faction = last.role === 'traitor' ? 'traitor'
          : (last.role === 'lord' || last.role === 'loyal') ? 'lord' : 'rebel';
      } else if (!lord.alive) {
        faction = alive.some(p => p.role === 'rebel') ? 'rebel' : (alive.some(p => p.role === 'traitor') ? 'traitor' : 'rebel');
      } else if (this.s.oilEnabled && this.s.oil <= 0 && alive.some(p => p.role === 'rebel')) {
        // 灯熄了而纵火者还站着：黑暗就是他的胜利条件，不必再等议长倒下
        faction = 'rebel';
        dark = true;
        if (this.s.stat.darkRound == null) this.s.stat.darkRound = this.s.round;
      } else if (alive.every(p => p.role === 'lord' || p.role === 'loyal')) {
        faction = 'lord';
      }
      if (faction) {
        this.s.winner = {
          faction,
          text: faction === 'lord' ? '议长阵营获胜'
            : faction === 'rebel' ? (dark ? '灯熄了：纵火者在黑暗里得手' : '纵火者获胜')
              : '窃灯人获胜'
        };
        this.s.players.forEach(p => { p.roleRevealed = true; });
        this.log(this.s.winner.text, 'win');
        this.notify({ type: 'win', winner: this.s.winner });
      }
    }

    /* ---------- 技能 ---------- */
    skillUsable(p, id) {
      const meta = FH.SKILLS[id];
      if (!meta || meta.type !== 'active') return false;
      if (!p.alive) return false;
      if ((p.flags.skills || {})[id]) return false;
      if (meta.costChao && p.chao < meta.costChao) return false;
      if (id === 'chaijie') {
        const hasEquipCard = p.hand.some(c => FH.CARDS[c.key].type === 'equip')
          || ['weapon', 'armor', 'mount'].some(s => p.equips[s]);
        if (!hasEquipCard) return false;
      } else if (meta.costCards && p.hand.length < meta.costCards) {
        return false;
      }
      const t = this.skillTargetsFor(p, id);
      return !!(t && t.length);
    }

    skillTargetsFor(p, id) {
      const others = this.alivePlayers().filter(q => q.idx !== p.idx);
      switch (id) {
        case 'yinhang': return others.map(q => q.idx);
        case 'lunchui':
        case 'qinna':
          return others.filter(q => this.distance(p.idx, q.idx) <= this.range(p)).map(q => q.idx);
        case 'bifa':
        case 'bozheng':
          return others.map(q => q.idx);
        case 'chuanshu':
        case 'kaicang':
          return others.map(q => q.idx);
        case 'yinran': return others.map(q => q.idx);
        case 'pandian':
        case 'kaomeng':
        case 'taoxin':
          return others.filter(q => q.hand.length > 0).map(q => q.idx);
        case 'hudeng':
          return others.filter(q => q.hp < q.maxHp).map(q => q.idx);
        case 'fengguan': return others.map(q => q.idx);
        case 'hanmai': return others.filter(q => this.hasAnyCards(q)).map(q => q.idx);
        case 'yijia':
          return others.filter(q => this.hasAnyCards(q) && this.distance(p.idx, q.idx) <= 1).map(q => q.idx);
        case 'luowang':
          return others.filter(q => ['weapon', 'armor', 'mount'].some(s => q.equips[s])).map(q => q.idx);
        case 'peiyao':
        case 'chaijie':
        case 'buzhen':
        case 'ceyu':
        case 'yinzhao':
        case 'mingzhong':
          return [p.idx];
        default: return null;
      }
    }

    async useSkill(p, id, act) {
      if (!this.skillUsable(p, id)) return false;
      const meta = FH.SKILLS[id];
      p.flags.skills = p.flags.skills || {};
      p.flags.skills[id] = true;
      act = act || {};

      if (meta.costChao) {
        p.chao -= meta.costChao;
        this.notify({ type: 'chao', player: p.idx, value: p.chao });
      }
      if (meta.costCards && id !== 'chuanshu') {
        const ids = (act.cards || []).slice(0, meta.costCards);
        if (ids.length < meta.costCards) return false;
        for (const cid of ids) {
          const got = this.takeAnyCard(p, cid);
          if (got) this.s.discard.push(got.card);
        }
      }
      this.log(`${p.name} 发动「${meta.name}」`, 'skill');
      this.notify({ type: 'skill', player: p.idx, skill: id });
      await this.sleep(360);

      const target = (act.targets && act.targets.length) ? this.P(act.targets[0]) : null;
      switch (id) {
        case 'yinhang': {
          if (!target) return false;
          if (target.role === 'lord' && target !== p) this.bumpScore(p.idx, -1);
          this.draw(target, 1);
          if (target.role === 'lord') this.draw(p, 1);
          break;
        }
        case 'lunchui': {
          if (!target) return false;
          await this.resolveStrike(p, null, target.idx);
          break;
        }
        case 'peiyao': {
          await this.resolveHeal(p, null, p.idx, false);
          break;
        }
        case 'bifa': {
          if (!target) return false;
          await this.resolveDiscardOrDamage(p, target, '笔伐');
          break;
        }
        case 'chuanshu': {
          const giveId = act.giveCardId || (act.cards && act.cards[0]);
          const card = giveId ? this.takeAnyCard(p, giveId) : null;
          if (card && target) {
            target.hand.push(card.card);
            this.log(`${p.name} 将「${FH.CARDS[card.card.key].name}」交给 ${target.name}`, 'skill');
            this.draw(p, 1);
          }
          break;
        }
        case 'yinran': {
          if (!target) return false;
          await this.dealDamage(p, target, 1, 'normal', { yinran: true });
          break;
        }
        case 'chaijie': {
          this.draw(p, 2);
          break;
        }
        case 'pandian': {
          if (!target) return false;
          const resp = await this.ask({
            type: 'viewHand', player: p.idx, target: target.idx,
            text: `「盘点」：观看 ${target.name} 的手牌，可弃置其中一张`
          });
          if (resp && resp.cardId) {
            const got = this.findInHand(target, resp.cardId);
            if (got) {
              this.removeFromHand(target, got);
              this.s.discard.push(got);
              this.log(`${p.name} 盘点后弃置了 ${target.name} 的「${FH.CARDS[got.key].name}」`, 'skill');
            }
          }
          break;
        }
        case 'hudeng': {
          if (!target || target.hp >= target.maxHp) break;
          target.hp += 1;
          target.stat.healed++;
          this.notify({ type: 'heal', player: target.idx, amount: 1, source: p.idx });
          this.log(`${p.name} 发动「护灯」，${target.name} 回复 1 点体力（${target.hp}/${target.maxHp}）`, 'heal');
          break;
        }
        case 'buzhen': {
          if (this.s.deck.length < 2) this.restock();
          const peek = [];
          for (let i = 0; i < 2 && this.s.deck.length; i++) peek.push(this.s.deck.pop());
          const resp = await this.ask({ type: 'chooseTake', player: p.idx, cards: peek, max: 1, text: '布针：选择一张获得，另一张置于牌堆底' });
          let takeIds = (resp && resp.cardIds) ? resp.cardIds : [];
          if (!takeIds.length && peek.length) takeIds = [peek[0].id];
          for (const c of peek) {
            if (takeIds.indexOf(c.id) >= 0) p.hand.push(c);
            else this.s.deck.unshift(c);
          }
          this.log(`${p.name} 发动「布针」，获得 ${takeIds.length} 张牌`, 'skill');
          this.notify({ type: 'draw', player: p.idx, count: takeIds.length });
          break;
        }
        case 'kaicang': {
          if (!target) return false;
          if (target.role === 'lord' && target !== p) this.bumpScore(p.idx, -1);
          this.draw(target, 1);
          this.draw(p, 1);
          break;
        }
        case 'qinna': {
          if (!target) return false;
          await this.dealDamage(p, target, 1, 'normal', { qinna: true });
          break;
        }
        case 'bozheng': {
          if (!target) return false;
          await this.resolveDiscardOrDamage(p, target, '驳正');
          break;
        }
        case 'ceyu': {
          if (this.s.deck.length < 3) this.restock();
          const peek = [];
          for (let i = 0; i < 3 && this.s.deck.length; i++) peek.push(this.s.deck.pop());
          const resp = await this.ask({ type: 'chooseTake', player: p.idx, cards: peek, max: 2, text: '测雨：选择至多两张获得，其余置于牌堆底' });
          const takeIds = (resp && resp.cardIds) ? resp.cardIds : [];
          for (const c of peek) {
            if (takeIds.indexOf(c.id) >= 0) p.hand.push(c);
            else this.s.deck.unshift(c);
          }
          this.log(`${p.name} 发动「测雨」，获得 ${takeIds.length} 张牌`, 'skill');
          this.notify({ type: 'draw', player: p.idx, count: takeIds.length });
          break;
        }
        case 'fengguan': {
          if (!target) return false;
          target.skipNextDraw = true;
          this.log(`${p.name} 发动「封棺」，${target.name} 将跳过下一个摸牌阶段`, 'skill');
          break;
        }
        case 'hanmai': {
          if (!target) return false;
          const got = await this.pickCard(p, target, `喊卖：选择 ${target.name} 的一张牌`);
          if (got) {
            this.s.discard.push(got);
            this.log(`${p.name} 喊卖，弃置了 ${target.name} 的「${FH.CARDS[got.key].name}」`, 'skill');
            if (target.role === 'lord') this.bumpScore(p.idx, 1);
          }
          this.draw(p, 1);
          break;
        }
        case 'yijia': {
          if (!target) return false;
          const got = await this.pickCard(p, target, `议价：选择 ${target.name} 的一张牌`);
          if (got) {
            p.hand.push(got);
            this.log(`${p.name} 议价，获得了 ${target.name} 的「${FH.CARDS[got.key].name}」`, 'skill');
            if (target.role === 'lord') this.bumpScore(p.idx, 1);
          }
          break;
        }
        case 'yinzhao': {
          this.draw(p, 2);
          const picked = await this.chooseCards(p, 1, '引棹：弃置一张牌');
          const ids = (picked && picked.length) ? picked : (p.hand.length ? [p.hand[p.hand.length - 1].id] : []);
          if (ids.length) this.discardIds(p, ids);
          break;
        }
        case 'luowang': {
          if (!target) return false;
          const got = await this.pickEquip(p, target, `罗网：弃置 ${target.name} 装备区一张牌`);
          if (got) {
            this.s.discard.push(got);
            this.log(`${p.name} 罗网，弃置了 ${target.name} 的「${FH.CARDS[got.key].name}」`, 'skill');
            if (target.role === 'lord') this.bumpScore(p.idx, 1);
          }
          break;
        }
        case 'mingzhong': {
          for (const q of this.alivePlayers()) {
            if (!q.alive || this.s.winner) continue;
            this.draw(q, 1);
          }
          this.log(`${p.name} 鸣钟，所有角色各摸一张牌`, 'skill');
          break;
        }
        case 'taoxin': {
          if (!target) return false;
          await this.ask({
            type: 'viewHand', player: p.idx, target: target.idx,
            text: `「灯信」：观看 ${target.name} 的手牌`
          });
          this.draw(p, 1);
          break;
        }
        case 'kaomeng': {
          if (!target) return false;
          const resp = await this.ask({
            type: 'viewHand', player: p.idx, target: target.idx,
            text: `「考蒙」：观看 ${target.name} 的手牌，可弃置其中一张`
          });
          if (resp && resp.cardId) {
            const got = this.findInHand(target, resp.cardId);
            if (got) {
              this.removeFromHand(target, got);
              this.s.discard.push(got);
              this.log(`${p.name} 考蒙后弃置了 ${target.name} 的「${FH.CARDS[got.key].name}」`, 'skill');
              if (target.role === 'lord') this.bumpScore(p.idx, 1);
            }
          }
          break;
        }
      }
      await this.sleep(300);
      return true;
    }

    async resolveDiscardOrDamage(p, target, label) {
      const canDiscard = target.hand.length > 0;
      let takeDamage = true;
      if (canDiscard) {
        const choice = await this.ask({
          type: 'choice', player: target.idx,
          text: `「${label}」：弃一张牌，否则受到 ${p.name} 造成的 1 点伤害？`,
          options: [{ id: 'discard', label: '弃一张牌' }, { id: 'damage', label: '承受伤害' }]
        });
        takeDamage = !choice || choice.id !== 'discard';
      }
      if (takeDamage) {
        await this.dealDamage(p, target, 1, 'normal', {});
      } else {
        const picked = await this.chooseCards(target, 1, `${label}：弃置一张牌`).catch(() => []);
        const ids = (picked && picked.length) ? picked : (target.hand.length ? [target.hand[0].id] : []);
        if (ids.length) {
          this.discardIds(target, ids);
          this.log(`${target.name} 弃置一张牌，抵消「${label}」`, 'system');
        }
      }
    }

    discardIds(p, ids) {
      for (const id of ids) {
        const got = this.takeAnyCard(p, id);
        if (got) this.s.discard.push(got.card);
      }
    }

    /* ---------- 回合 ---------- */
    async run() {
      this.notify({ type: 'gameStart' });
      this.log(`对局开始：${this.s.players.map(p => `${p.name}·${p.char.name}`).join(' / ')}`, 'system');
      while (!this.s.winner && this.s.turnNo < 400) {
        const p = this.s.players[this.s.current];
        if (p.alive && !this.s.winner) {
          this.s.turnNo++;
          await this.runTurn(p);
        }
        if (this.s.winner) break;
        await this.advance();
        await this.sleep(150);
      }
      if (!this.s.winner) this.s.winner = { faction: 'draw', text: '牌局超时' };
      this.s.over = true;
      this.notify({ type: 'gameEnd', winner: this.s.winner });
      return this.s;
    }

    async runTurn(p) {
      this.s.current = p.idx;
      p.flags = { attackUsed: 0, skills: {}, yulunUsed: false, dealtDamage: false, oilActed: false };
      p.chao = Math.min(3, p.chao + 1);
      this.notify({ type: 'turnStart', player: p.idx, round: this.s.round });
      this.log(`—— 第 ${this.s.round} 轮 · ${p.name} 的回合（潮力 ${p.chao}）——`, 'turn');
      // 每步开头的停顿：只要让人看清“换人了”即可，420ms×4 人一轮就是 1.7 秒纯等待
      await this.sleep(260);

      await this.phasePrepare(p);
      if (p.alive && !this.s.winner) await this.phaseJudge(p);
      if (p.alive && !this.s.winner) await this.phaseDraw(p);
      if (p.alive && !this.s.winner) await this.phasePlay(p);
      if (p.alive && !this.s.winner) await this.phaseDiscard(p);
      if (p.alive && !this.s.winner) await this.phaseEnd(p);
    }

    async phasePrepare(p) {
      this.notify({ type: 'phase', player: p.idx, phase: 'prepare' });
      if (this.v2) {
        await this.settleVow(p);
        await this.declareVow(p);
      }
    }

    /* ---------- 鸣灯宣告：公开承诺，兑现摸牌，落空弃牌 ---------- */
    async settleVow(p) {
      if (p.vow == null) return;
      const kept = p.vowKept;
      const vt = this.P(p.vow);
      const tname = this.nameOf(p.vow);
      p.vow = null;
      p.vowKept = false;
      if (kept) {
        this.s.stat.vowHit += 1;
        if (p.stat) p.stat.vowHit += 1;
        this.draw(p, 1);
        this.log(`${p.name} 的鸣灯兑现（${tname}），摸一张牌`, 'reward');
        this.notify({ type: 'vowSettle', player: p.idx, kept: true });
      } else if (!vt || !vt.alive) {
        // 目标已被别人先熄灯，不算失约
        this.log(`${p.name} 的鸣灯目标 ${tname} 已沉入雾中，本次不罚`, 'system');
        this.notify({ type: 'vowSettle', player: p.idx, kept: false, void: true });
      } else {
        this.s.stat.vowMiss += 1;
        if (p.stat) p.stat.vowMiss += 1;
        if (p.hand.length) {
          const ids = await this.chooseCards(p, 1, `鸣灯落空：未伤及 ${tname}，弃置一张牌`);
          if (ids.length) this.discardIds(p, ids);
        }
        this.log(`${p.name} 的鸣灯落空（${tname}），弃置一张牌`, 'system');
        this.notify({ type: 'vowSettle', player: p.idx, kept: false });
      }
      await this.sleep(240);
    }

    async declareVow(p) {
      if (!p.hand.length) { p.vow = null; return; }
      const targets = this.alivePlayers().filter(q => q.idx !== p.idx).map(q => q.idx);
      if (!targets.length) return;
      const resp = await this.ask({
        type: 'vow', player: p.idx, targets,
        text: '鸣灯：公开宣告本轮要熄灭谁的灯。伤及目标则摸一张牌，落空则弃一张牌。'
      });
      if (!resp || resp.target == null) {
        p.vow = null;
        return;
      }
      p.vow = resp.target;
      p.vowKept = false;
      this.log(`${p.name} 鸣灯：目标 ${this.nameOf(resp.target)}`, 'declare');
      this.notify({ type: 'vow', player: p.idx, target: resp.target });
      await this.sleep(260);
    }

    /* ---------- 灯油争夺：泼油换牌，续灯保命 ---------- */
    async oilAction(p, feed) {
      if (!this.v2 || !this.s.oilEnabled) return false;
      if (p.flags.oilActed) return false;
      if (!p.hand.length) return false;
      if (feed && this.s.oil >= this.s.oilMax) return false;
      if (!feed && this.s.oil <= 0) return false;
      const ids = await this.chooseCards(
        p, 1,
        feed ? `续灯 · 弃置一张牌，为灯塔添${this.feed2 ? '两' : '一'}份灯油` : '泼油 · 弃置一张牌，抢走两份灯油'
      );
      if (!ids.length) return false;
      this.discardIds(p, ids);
      p.flags.oilActed = true;
      if (feed) {
        this.s.stat.feed += 1;
        if (p.stat) p.stat.feed += 1;
        this.s.oil = Math.min(this.s.oilMax, this.s.oil + (this.feed2 ? 2 : 1));
        this.draw(p, 1);
        this.log(`${p.name} 续灯，灯油回到 ${this.s.oil}，摸一张牌`, 'skill');
      } else {
        this.s.stat.pour += 1;
        if (p.stat) {
          p.stat.pour += 1;
          // 记下“第几轮泼的”：结算判词要用“最早动手的人”当线索
          (p.stat.pourRounds = p.stat.pourRounds || []).push(this.s.round);
        }
        this.s.oil = Math.max(0, this.s.oil - 2);
        this.draw(p, 1);
        this.log(`${p.name} 泼油，灯油降至 ${this.s.oil}，摸一张牌`, 'danger');
      }
      this.notify({ type: 'oil', oil: this.s.oil, by: p.idx, feed: !!feed });
      await this.sleep(320);
      return true;
    }

    /* ---------- 阵亡低语：亡者每轮可给一名存活者递一张明牌 ---------- */
    async whisperPhase() {
      for (const d of this.s.players) {
        if (d.alive || this.s.winner) continue;
        const targets = this.alivePlayers().map(q => q.idx);
        if (!targets.length) break;
        const resp = await this.ask({
          type: 'whisper', player: d.idx, targets,
          text: '低语：向一名存活者递出一张牌，这张牌对全场公开。'
        });
        if (!resp || resp.target == null) continue;
        const t = this.P(resp.target);
        if (!t || !t.alive) continue;
        const got = this.draw(t, 1);
        const card = got && got[0];
        if (!card) continue;
        this.log(`${d.name} 低语 ${t.name}：递出「${FH.CARDS[card.key].name}」（明牌）`, 'declare');
        this.notify({ type: 'whisper', from: d.idx, to: t.idx, card });
        await this.sleep(400);
      }
    }

    async phaseJudge(p) {
      if (!p.judge.length) return;
      this.notify({ type: 'phase', player: p.idx, phase: 'judge' });
      while (p.judge.length && p.alive && !this.s.winner) {
        const dc = p.judge.shift();
        const jc = this.popDeck();
        if (!jc) { p.judge.push(dc); return; }
        this.s.discard.push(jc);
        this.notify({ type: 'judge', player: p.idx, card: jc, context: dc.key, owner: p.idx });
        this.log(`${p.name} 判定「${FH.CARDS[dc.key].name}」：${FH.SUITS[jc.suit].name}${FH.numLabel(jc.num)}`, 'judge');
        await this.sleep(700);
        if (dc.key === 'ember') {
          if (jc.suit !== 'flame') {
            const owner = this.P(dc.judgeOwner != null ? dc.judgeOwner : p.idx);
            await this.dealDamage(owner, p, 1, 'fire', { ember: true });
          } else {
            this.log(`「火种」判定为焰，未生效`, 'system');
          }
        } else if (dc.key === 'blackout') {
          if (jc.suit !== 'mist') {
            p.flags.skipDraw = true;
            this.log(`「封灯」生效，${p.name} 跳过摸牌阶段`, 'system');
          } else {
            this.log(`「封灯」判定为雾，未生效`, 'system');
          }
        }
        this.s.discard.push(dc);
        await this.sleep(350);
      }
    }

    async phaseDraw(p) {
      if (p.skipNextDraw) {
        p.skipNextDraw = false;
        this.log(`${p.name} 跳过摸牌阶段（封棺）`, 'system');
        return;
      }
      if (p.flags.skipDraw) {
        this.log(`${p.name} 跳过摸牌阶段`, 'system');
        return;
      }
      this.notify({ type: 'phase', player: p.idx, phase: 'draw' });
      if (this.hasSkill(p, 'suanzhang')) {
        const yes = await this.yesNo(p, '是否发动「算账」：观看牌堆顶三张，获得其中至多两张？', 'suanzhang');
        if (yes) {
          if (this.s.deck.length < 3) this.restock();
          const peek = [];
          for (let i = 0; i < 3 && this.s.deck.length; i++) peek.push(this.s.deck.pop());
          const resp = await this.ask({ type: 'chooseTake', player: p.idx, cards: peek, max: 2, text: '算账：选择至多两张获得，其余置于牌堆底' });
          const takeIds = (resp && resp.cardIds) ? resp.cardIds : [];
          const taken = [];
          for (const c of peek) {
            if (takeIds.indexOf(c.id) >= 0) { p.hand.push(c); taken.push(c); }
            else this.s.deck.unshift(c);
          }
          this.log(`${p.name} 发动「算账」，获得 ${taken.length} 张牌`, 'skill');
          this.notify({ type: 'draw', player: p.idx, count: taken.length });
          await this.sleep(300);
          return;
        }
      }
      let n = 2;
      if (this.hasSkill(p, 'xundeng')) n += 1;
      if (this.hasSkill(p, 'yexun')) {
        const min = Math.min(...this.alivePlayers().map(q => q.hand.length));
        if (p.hand.length <= min) n += 1;
      }
      if (this.hasSkill(p, 'chaoxi') && this.s.oilEnabled && this.s.oil <= 0) n += 1;
      this.draw(p, n);
    }

    async phasePlay(p) {
      this.notify({ type: 'phase', player: p.idx, phase: 'play' });
      let guard = 0;
      while (p.alive && !this.s.winner && guard++ < 40) {
        const act = await this.ask({ type: 'playAction', player: p.idx });
        if (!act || act.end) break;
        if (act.kind === 'card') {
          const card = this.findInHand(p, act.cardId);
          if (!card || !this.canUseCard(p, card, act.targets || [])) {
            this.s.invalidCount = (this.s.invalidCount || 0) + 1;
            this.log(`无效操作：${p.name} ${act.kind} ${act.cardId || act.skill || ''}`, 'system');
            continue;
          }
          await this.useCard(p, card, act.targets || []);
        } else if (act.kind === 'skill') {
          await this.useSkill(p, act.skill, act);
        } else if (act.kind === 'takeOil') {
          await this.oilAction(p, false);
        } else if (act.kind === 'feedOil') {
          await this.oilAction(p, true);
        }
        await this.sleep(120);
      }
    }

    async phaseDiscard(p) {
      this.notify({ type: 'phase', player: p.idx, phase: 'discard' });
      const limit = this.handLimit(p);
      const over = p.hand.length - limit;
      if (over <= 0) return;
      this.log(`${p.name} 手牌 ${p.hand.length} 张，超过上限 ${limit}`, 'system');
      const ids = await this.chooseCards(p, over, `弃牌阶段：请弃置 ${over} 张牌（手牌上限 ${limit}）`);
      if (ids.length < over) {
        const rest = p.hand.filter(c => ids.indexOf(c.id) < 0).slice(0, over - ids.length).map(c => c.id);
        ids.push(...rest);
      }
      this.discardIds(p, ids);
      this.notify({ type: 'discardPhase', player: p.idx, count: ids.length });
      this.log(`${p.name} 弃置 ${ids.length} 张牌`, 'system');
      await this.sleep(300);
    }

    async phaseEnd(p) {
      this.notify({ type: 'phase', player: p.idx, phase: 'end' });
      if (this.hasSkill(p, 'dageng') && !p.flags.dealtDamage) {
        this.draw(p, 1);
        this.log(`${p.name} 发动「打更」，摸一张牌`, 'skill');
      }
      p.flags = {};
    }

    async advance() {
      const n = this.s.players.length;
      let next = this.s.current;
      for (let i = 1; i <= n; i++) {
        const cand = (this.s.current + i) % n;
        if (this.s.players[cand].alive) { next = cand; break; }
      }
      const wrapped = next <= this.s.current;
      this.s.current = next;
      if (wrapped) {
        this.s.round++;
        if (this.v2 && !this.s.winner) await this.whisperPhase();
        if (this.s.oilEnabled && !this.s.winner) await this.oilPhase();
      }
    }

    async oilPhase() {
      if (this.s.oil > 0) {
        this.s.oil--;
        this.log(`灯油剩余 ${this.s.oil} 份`, 'system');
        this.notify({ type: 'oil', oil: this.s.oil });
        if (this.s.oil <= 0) this.checkWin();   // 灯熄那一刻就要判胜负，不能等到下一次阵亡
        return;
      }
      this.log('灯油耗尽，灰潮漫上灯塔——所有角色失去 1 点体力', 'danger');
      this.notify({ type: 'oilFlood' });
      this.checkWin();
      for (const p of this.alivePlayers()) {
        if (this.s.winner) break;
        await this.dealDamage(null, p, 1, 'normal', { oil: true });
      }
      // v2：灯灭后议长无所遁形，额外再失 1 点体力
      if (this.v2 && this.dark && !this.s.winner) {
        const lord = this.s.players.find(p => p.role === 'lord' && p.alive);
        if (lord) {
          this.log(`${lord.name} 暴露在灭灯的黑里，额外失去 1 点体力`, 'danger');
          this.notify({ type: 'lordExposed', player: lord.idx });
          await this.dealDamage(null, lord, 1, 'normal', { oil: true });
        }
      }
    }

    async lordRegen() {
      // 保留接口：灯下回复在 v2 最终版里被"灯灭议长额外受损"替代，不再使用
      return false;
    }
  }

  FH.Game = Game;
export { Game };



