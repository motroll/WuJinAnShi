// @ts-nocheck
/* 《雾港·暗潮》 · 数据层：符印 / 卡牌 / 角色 / 技能 */
export const FH: any = {};

FH.SUITS = {
    flame: { id: 'flame', name: '焰', color: '#e5674a', soft: 'rgba(229,103,74,.18)' },
    tide:  { id: 'tide',  name: '潮', color: '#4f9ed6', soft: 'rgba(79,158,214,.18)' },
    mist:  { id: 'mist',  name: '雾', color: '#54b493', soft: 'rgba(84,180,147,.18)' },
    iron:  { id: 'iron',  name: '铸', color: '#aab6c4', soft: 'rgba(170,182,196,.18)' }
  };
  FH.SUIT_ORDER = ['flame', 'tide', 'mist', 'iron'];
  FH.NUM_LABEL = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  FH.numLabel = function (n) { return FH.NUM_LABEL[n] || (n ? String(n) : ''); };

  /* ---------------- 卡牌 ---------------- */
  FH.CARDS = {
    /* 基础牌 */
    strike: {
      key: 'strike', name: '击', type: 'basic', copies: 20,
      desc: '对攻击范围内一名角色使用。目标需打出一张「挡」，否则受到 1 点伤害。每回合限用一次。'
    },
    block: {
      key: 'block', name: '挡', type: 'basic', copies: 14,
      desc: '抵消一张「击」。只能响应，不能主动打出。'
    },
    heal: {
      key: 'heal', name: '药', type: 'basic', copies: 6,
      desc: '令一名已受伤的角色回复 1 点体力；也可用于救治濒死角色。'
    },

    /* 普通锦囊 */
    probe: {
      key: 'probe', name: '探灯', type: 'trick', copies: 5,
      desc: '摸两张牌。'
    },
    dismantle: {
      key: 'dismantle', name: '拆械', type: 'trick', copies: 4,
      desc: '弃置一名其他角色区域内（手牌/装备/判定）的一张牌。'
    },
    seize: {
      key: 'seize', name: '夺取', type: 'trick', copies: 3,
      desc: '获得距离 1 以内一名其他角色区域内的一张牌。'
    },
    duel: {
      key: 'duel', name: '对峙', type: 'trick', copies: 3,
      desc: '与目标轮流打出「击」，先打不出的一方受到另一方 1 点伤害。'
    },
    surge: {
      key: 'surge', name: '潮涌', type: 'trick', copies: 2,
      desc: '所有其他角色依次打出「挡」，否则受到你造成的 1 点伤害。'
    },
    supply: {
      key: 'supply', name: '补给', type: 'trick', copies: 2,
      desc: '令一名角色摸两张牌。'
    },

    /* 延时锦囊 */
    ember: {
      key: 'ember', name: '火种', type: 'delayed', copies: 3,
      desc: '置于目标判定区。其判定阶段判定：若结果不为「焰」，受到你造成的 1 点火焰伤害。'
    },
    blackout: {
      key: 'blackout', name: '封灯', type: 'delayed', copies: 2,
      desc: '置于目标判定区。其判定阶段判定：若结果不为「雾」，跳过摸牌阶段。'
    },

    /* 装备 · 武器 */
    crowbar:    { key: 'crowbar',    name: '撬棍',   type: 'equip', slot: 'weapon', range: 2, copies: 1, desc: '攻击范围 2。' },
    harpoon:    { key: 'harpoon',    name: '渔叉',   type: 'equip', slot: 'weapon', range: 3, copies: 1, desc: '攻击范围 3。' },
    steambow:   { key: 'steambow',   name: '蒸汽弩', type: 'equip', slot: 'weapon', range: 4, copies: 1, desc: '攻击范围 4。锁定：你的手牌上限 -1。' },
    guillotine: { key: 'guillotine', name: '闸刀',   type: 'equip', slot: 'weapon', range: 1, copies: 1, desc: '锁定：你使用「击」造成的伤害 +1。' },

    /* 装备 · 防具 */
    fogcloak: { key: 'fogcloak', name: '雾灯罩', type: 'equip', slot: 'armor', copies: 1, desc: '当你需要使用「挡」时，可判定：若为「雾」或「潮」，视为使用一张「挡」。' },
    ironvest: { key: 'ironvest', name: '铁皮护胸', type: 'equip', slot: 'armor', copies: 1, desc: '锁定：你受到的火焰伤害 -1。' },
    whalebone:{ key: 'whalebone', name: '鲸骨甲', type: 'equip', slot: 'armor', copies: 1, desc: '锁定：其他角色计算与你的距离 +1。' },

    /* 装备 · 载具 */
    skiff: { key: 'skiff', name: '窄体快艇', type: 'equip', slot: 'mount', copies: 2, desc: '锁定：你计算与其他角色的距离 -1。' },
    barge: { key: 'barge', name: '铁壳驳船', type: 'equip', slot: 'mount', copies: 2, desc: '锁定：其他角色计算与你的距离 +1。' }
  };

  FH.TYPE_LABEL = { basic: '基本', trick: '锦囊', delayed: '延时', equip: '装备' };

  /* 精简牌堆（首局用）：去掉 3 张偏“进攻/位移”的装备（闸刀、蒸汽弩、铁壳驳船），保留铁皮护胸与鲸骨甲。
     实测（tools/sim-load.mjs，400 局/臂、同种子、AI 已钉住）：
       全池 20 种 75 张 → 议长 55.3% / 纵火 19.5% / 窃灯 24.8%，10.3 轮
       精简 17 种 71 张 → 议长 54.8% / 纵火 20.3% / 窃灯 24.5%，9.5 轮   ← 采用
       15 种 69 张（护甲也砍掉）→ 议长 59.5% / 纵火 17.8% / 窃灯 22.8%，8.8 轮（砍护甲＝砍活路，击杀变快，议长涨 4pp）
       7 种 55 张（只留基本+普通锦囊）→ 17.6 轮且 200 局里 8 局抽干成平局（牌太少会拖死）
     顺带测到：同 15 种牌池下把续灯从 +2 改成 +1，议长掉到 42.5%、纵火涨到 41.3%、5.8 轮——续灯效率才是这张调参表里最大的杠杆。 */
  FH.STARTER_KEYS = [
    'strike', 'block', 'heal', 'probe', 'dismantle', 'seize', 'duel',
    'supply', 'surge', 'ember', 'blackout', 'crowbar', 'harpoon', 'skiff', 'fogcloak',
    'ironvest', 'whalebone'
  ];

  /* 教学局牌堆：只有 击 / 挡 / 药。第一次打开的人先要看清“出牌—选目标—确认”这条最基础的链，
     所以这张桌上不放任何要看说明才敢点的牌；鸣灯、泼油的美学细节留到第二局。 */
  FH.TUTOR_KEYS = ['strike', 'block', 'heal'];


  /* ---------------- 角色 ---------------- */
  FH.CHARACTERS = {
    shenyan: {
      id: 'shenyan', name: '沈砚', title: '灯务司长', maxHp: 4,
      skills: ['xundeng', 'yinhang'],
      quote: '灯油够不够，我说了算。',
      lore: '掌管七塔灯油的文官。她不带刀，但整座雾港的明暗都记在她的账上。'
    },
    baiya: {
      id: 'baiya', name: '白鸦', title: '抄灯人', maxHp: 3,
      skills: ['anxing', 'gehou'],
      quote: '灯亮着的地方，我都去过。',
      lore: '替议会抄录灯籍的夜行人。没人知道她抄下的是账目，还是名单。'
    },
    tieyi: {
      id: 'tieyi', name: '铁姨', title: '码头工头', maxHp: 5,
      skills: ['tiegu', 'lunchui'],
      quote: '码头上的规矩，是拳头定的。',
      lore: '十七岁在码头扛货，四十岁管着三百号人。她见过太多人沉进灰潮里。'
    },
    luanqi: {
      id: 'luanqi', name: '栾七', title: '药房掌柜', maxHp: 3,
      skills: ['peiyao', 'kutang'],
      quote: '苦的药治病，甜的药要命。',
      lore: '雾港唯一还开着门的药房。方子是真的，价钱也是真的贵。'
    },
    wenci: {
      id: 'wenci', name: '温辞', title: '报馆主笔', maxHp: 4,
      skills: ['bifa', 'yulun'],
      quote: '明天见报的，才叫真相。',
      lore: '《雾港晨报》主笔。一支笔搅动过三次罢工、两任议长。'
    },
    laozha: {
      id: 'laozha', name: '老闸', title: '闸门看守', maxHp: 4,
      skills: ['luozha', 'huanliu'],
      quote: '闸门一落，谁也别想进。',
      lore: '守着旧港区最后一道船闸，二十年没离开过那间小屋。'
    },
    suyao: {
      id: 'suyao', name: '苏鹞', title: '港区信使', maxHp: 3,
      skills: ['chuanshu', 'qingshen'],
      quote: '信送到之前，我什么都不知道。',
      lore: '跑遍七塔的信使，腿快、嘴严、记性好。她记得每一条密道。'
    },
    helian: {
      id: 'helian', name: '赫连烛', title: '纵火者头目', maxHp: 4,
      skills: ['yinran', 'liaoyuan'],
      quote: '灯灭了，大家才看得见火。',
      lore: '灰潮教团的传火人。他相信七塔的灯才是这座城真正的枷锁。'
    },
    aluo: {
      id: 'aluo', name: '阿罗', title: '机械师', maxHp: 3,
      skills: ['chaijie', 'zhongzhuang'],
      quote: '能拆的东西，就能装回去。',
      lore: '在废船坞里长大的机械师，雾港一半的灯架出自她手。'
    },
    qijiu: {
      id: 'qijiu', name: '齐九', title: '账房先生', maxHp: 3,
      skills: ['suanzhang', 'pandian'],
      quote: '数字不会说谎，人会说。',
      lore: '议会的老账房，手里握着所有人的欠条，包括议长自己的。'
    },
    guzhu: {
      id: 'guzhu', name: '顾烛', title: '灯匠', maxHp: 4,
      skills: ['ranzhi', 'hudeng'],
      quote: '灯芯歪一寸，整条街都要黑。',
      lore: '在七塔之间修灯的手艺人。他记得每一盏灯的性格，也记得谁在灯下做过亏心事。'
    },
    luopan: {
      id: 'luopan', name: '罗盘', title: '测绘师', maxHp: 3,
      skills: ['ceying', 'buzhen'],
      quote: '雾会骗人，刻度不会。',
      lore: '替议会重绘港区水道图的年轻测绘师。她画的线比旧地图多出三条，没人知道那三条通向哪里。'
    },
    yinhe: {
      id: 'yinhe', name: '殷禾', title: '仓廪管事', maxHp: 4,
      skills: ['tunliang', 'kaicang'],
      quote: '仓里有粮，港里才有明天。',
      lore: '管着旧港最后一间官仓的女人。灰潮那年，她开过一次仓，也因此被议会记了很多年。'
    },
    ruanqing: {
      id: 'ruanqing', name: '阮青', title: '夜巡队长', maxHp: 4,
      skills: ['yexun', 'qinna'],
      quote: '夜里不亮灯的人，我都记得。',
      lore: '灯务司夜巡队的队长。她抓过纵火者，也放走过一个抱着孩子的女人。'
    },
    peizhao: {
      id: 'peizhao', name: '裴照', title: '议会书记', maxHp: 3,
      skills: ['wuan', 'bozheng'],
      quote: '写在纸上的，才算数。',
      lore: '议会最年轻的书记官。他替议长起草过十七份公告，也偷偷改过其中一份。'
    },
    shali: {
      id: 'shali', name: '沙里', title: '潮汐观测员', maxHp: 3,
      skills: ['chaoxi', 'ceyu'],
      quote: '水涨到哪，我看得见。',
      lore: '守在旧海堤上的观测员。他的潮汐尺被灰潮泡烂过三次，每次他都重新刻一遍。'
    },
    zhumu: {
      id: 'zhumu', name: '祝木', title: '棺铺老板', maxHp: 4,
      skills: ['dingmu', 'fengguan'],
      quote: '木头不问来处，人问。',
      lore: '港区唯一还在打棺材的木匠。他给活人做柜子，也给死人做船。'
    },
    luya: {
      id: 'luya', name: '陆鸦', title: '报童头目', maxHp: 3,
      skills: ['paojie', 'hanmai'],
      quote: '今天的报，明天的命。',
      lore: '带着一群报童跑遍码头的小头目。他卖报，也卖别人不想让报馆知道的消息。'
    },
    mila: {
      id: 'mila', name: '米拉', title: '外港商人', maxHp: 4,
      skills: ['yijia', 'panpan'],
      quote: '价钱可以谈，命不行。',
      lore: '从外港来的香料商人。她带来的不只是货，还有七塔之外的消息。'
    },
    chendu: {
      id: 'chendu', name: '陈渡', title: '渡船夫', maxHp: 4,
      skills: ['dubo', 'yinzhao'],
      quote: '上船之前，先想好回不回得来。',
      lore: '在灰潮上摆渡了三十年的老船夫。他从不问客人去哪，只问他们怕不怕水。'
    },
    aling: {
      id: 'aling', name: '阿绫', title: '织网女', maxHp: 3,
      skills: ['zhijie', 'luowang'],
      quote: '网眼太密，鱼会死；太疏，人会跑。',
      lore: '在码头补网的女人。她织的网能捞鱼，也能在夜里挡住不该进来的东西。'
    },
    shijiu: {
      id: 'shijiu', name: '石臼', title: '打更人', maxHp: 5,
      skills: ['dageng', 'mingzhong'],
      quote: '三更一过，雾就换人了。',
      lore: '走了四十年夜路的更夫。他的锣声救过火，也送过葬。'
    },
    huoen: {
      id: 'huoen', name: '霍恩', title: '灯塔看守', maxHp: 4,
      skills: ['shouwang', 'taoxin'],
      quote: '灯不灭，船就还有家。',
      lore: '外港灯塔最后一任看守。灰潮来后，他把自己锁在灯室里，守着一盏不肯灭的灯。'
    },
    liuxiansheng: {
      id: 'liuxiansheng', name: '柳先生', title: '私塾先生', maxHp: 3,
      skills: ['shuojie', 'kaomeng'],
      quote: '字认得多了，谎就认得少了。',
      lore: '旧港私塾最后一位先生。他教孩子认字，也教他们怎么在议会的告示里找漏洞。'
    }
  };

  /* ---------------- 技能 ---------------- */
  FH.SKILLS = {
    /* 沈砚 */
    xundeng: { name: '巡灯', type: 'locked', desc: '锁定技：摸牌阶段多摸一张牌；你的手牌上限 -1。' },
    yinhang: {
      name: '引航', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，令一名角色摸一张牌；若该角色是议长，你再摸一张牌。'
    },
    /* 白鸦 */
    anxing: { name: '暗行', type: 'locked', desc: '锁定技：你计算与其他角色的距离 -1。' },
    gehou: { name: '割喉', type: 'trigger', desc: '你使用「击」造成伤害后，可弃置受伤角色的一张牌。' },
    /* 铁姨 */
    tiegu: { name: '铁骨', type: 'locked', desc: '锁定技：当你受到伤害时，若伤害来源的手牌数不多于你，此伤害 -1。' },
    lunchui: {
      name: '抡锤', type: 'active', limit: 1, costChao: 1, target: 'other',
      desc: '出牌阶段限一次：消耗 1 点潮力，视为对攻击范围内一名角色使用一张「击」（不计入「击」的每回合次数）。'
    },
    /* 栾七 */
    peiyao: {
      name: '配药', type: 'active', limit: 1, costCards: 2, target: 'self',
      desc: '出牌阶段限一次：将两张手牌当「药」使用。'
    },
    kutang: { name: '苦汤', type: 'trigger', desc: '你使用「药」使一名角色回复体力后，可令其摸一张牌。' },
    /* 温辞 */
    bifa: {
      name: '笔伐', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，令一名角色选择：弃一张牌，或受到你造成的 1 点伤害。'
    },
    yulun: { name: '舆论', type: 'trigger', limit: 1, desc: '每回合限一次：当你成为「击」的目标时，可弃一张牌令此「击」无效，然后其使用者摸一张牌。' },
    /* 老闸 */
    luozha: { name: '落闸', type: 'trigger', desc: '当你需要使用「挡」时，可将一张装备牌当「挡」使用。' },
    huanliu: { name: '缓流', type: 'locked', desc: '锁定技：其他角色计算与你的距离 +1。' },
    /* 苏鹞 */
    chuanshu: {
      name: '传书', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：将一张手牌交给一名其他角色，然后摸一张牌。'
    },
    qingshen: { name: '轻身', type: 'locked', desc: '锁定技：你的手牌上限 +2。' },
    /* 赫连烛 */
    yinran: {
      name: '引燃', type: 'active', limit: 1, costChao: 1, costCards: 2, target: 'other',
      desc: '出牌阶段限一次：消耗 1 点潮力并弃两张手牌，对一名角色造成 1 点伤害。'
    },
    liaoyuan: { name: '燎原', type: 'locked', desc: '锁定技：你使用的「火种」判定生效时，伤害 +1。' },
    /* 阿罗 */
    chaijie: {
      name: '拆解', type: 'active', limit: 1, costCards: 1, cardFilter: 'equip', target: 'self',
      desc: '出牌阶段限一次：弃置一张装备牌（手牌或装备区），然后摸两张牌。'
    },
    zhongzhuang: { name: '重装', type: 'trigger', desc: '当你的装备牌被弃置时，你摸一张牌。' },
    /* 齐九 */
    suanzhang: { name: '算账', type: 'trigger', desc: '摸牌阶段，你可改为观看牌堆顶三张牌，获得其中至多两张，其余置于牌堆底。' },
    pandian: {
      name: '盘点', type: 'active', limit: 1, target: 'other',
      desc: '出牌阶段限一次：观看一名其他角色的手牌，然后你可弃置其中一张牌。'
    },
    /* 顾烛 */
    ranzhi: { name: '燃纸', type: 'trigger', desc: '当你受到伤害后，可弃一张牌，然后摸一张牌。' },
    hudeng: {
      name: '护灯', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，令一名已受伤角色回复 1 点体力。'
    },
    /* 罗盘 */
    ceying: { name: '测影', type: 'locked', desc: '锁定技：你计算与其他角色的距离 -1。' },
    buzhen: {
      name: '布针', type: 'active', limit: 1, costCards: 1, target: 'self',
      desc: '出牌阶段限一次：弃一张牌，观看牌堆顶两张，获得其中一张，另一张置于牌堆底。'
    },
    /* 殷禾 */
    tunliang: { name: '屯粮', type: 'locked', desc: '锁定技：你的手牌上限 +2。' },
    kaicang: {
      name: '开仓', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，令一名角色摸一张牌，然后你摸一张牌。'
    },
    /* 阮青 */
    yexun: { name: '夜巡', type: 'locked', desc: '锁定技：摸牌阶段，若你的手牌数为全场最少，额外摸一张牌。' },
    qinna: {
      name: '擒拿', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，对攻击范围内一名角色造成 1 点伤害。'
    },
    /* 裴照 */
    wuan: { name: '文案', type: 'locked', desc: '锁定技：你的手牌上限 +1。' },
    bozheng: {
      name: '驳正', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，令一名角色选择：弃一张牌，或受到你造成的 1 点伤害。'
    },
    /* 沙里 */
    chaoxi: { name: '潮汐', type: 'locked', desc: '锁定技：你的手牌上限 +1；灯油耗尽后，你的摸牌阶段额外摸一张牌。' },
    ceyu: {
      name: '测雨', type: 'active', limit: 1, costChao: 1, target: 'self',
      desc: '出牌阶段限一次：消耗 1 点潮力，观看牌堆顶三张，获得其中至多两张，其余置于牌堆底。'
    },
    /* 祝木 */
    dingmu: { name: '钉木', type: 'trigger', desc: '当你使用装备牌后，摸一张牌。' },
    fengguan: {
      name: '封棺', type: 'active', limit: 1, costCards: 2, target: 'other',
      desc: '出牌阶段限一次：弃两张牌，令一名角色跳过下一个摸牌阶段。'
    },
    /* 陆鸦 */
    paojie: { name: '跑街', type: 'locked', desc: '锁定技：你每回合可以使用两次「击」。' },
    hanmai: {
      name: '喊卖', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，弃置一名角色一张牌，然后你摸一张牌。'
    },
    /* 米拉 */
    yijia: {
      name: '议价', type: 'active', limit: 1, costChao: 1, target: 'other',
      desc: '出牌阶段限一次：消耗 1 点潮力，获得距离 1 以内一名角色的一张牌。'
    },
    panpan: { name: '盘算', type: 'locked', desc: '锁定技：你的手牌上限 +1。' },
    /* 陈渡 */
    dubo: { name: '渡泊', type: 'locked', desc: '锁定技：其他角色计算与你的距离 +1。' },
    yinzhao: {
      name: '引棹', type: 'active', limit: 1, costChao: 1, target: 'self',
      desc: '出牌阶段限一次：消耗 1 点潮力，摸两张牌，然后弃一张牌。'
    },
    /* 阿绫 */
    zhijie: { name: '织结', type: 'trigger', desc: '当你使用「挡」后，摸一张牌。' },
    luowang: {
      name: '罗网', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，弃置一名角色装备区的一张牌。'
    },
    /* 石臼 */
    dageng: { name: '打更', type: 'trigger', desc: '结束阶段，若你本回合未造成伤害，摸一张牌。' },
    mingzhong: {
      name: '鸣钟', type: 'active', limit: 1, target: 'self',
      desc: '出牌阶段限一次：所有角色各摸一张牌。'
    },
    /* 霍恩 */
    shouwang: { name: '守望', type: 'locked', desc: '锁定技：你的攻击范围 +1。' },
    taoxin: {
      name: '灯信', type: 'active', limit: 1, costCards: 1, target: 'other',
      desc: '出牌阶段限一次：弃一张牌，观看一名角色手牌，然后摸一张牌。'
    },
    /* 柳先生 */
    shuojie: { name: '说解', type: 'trigger', limit: 1, desc: '每回合限一次：当你成为「击」的目标时，可弃一张牌，令使用者弃一张牌，此「击」伤害 -1。' },
    kaomeng: {
      name: '考蒙', type: 'active', limit: 1, target: 'other',
      desc: '出牌阶段限一次：观看一名其他角色手牌，然后弃置其中一张牌。'
    }
  };

  /* ---------------- 身份 ---------------- */
  FH.ROLES = {
    lord:    { id: 'lord',    name: '议长',   color: '#e0b263', desc: '身份公开。与议员同阵营，剪除纵火者与窃灯人即胜。' },
    loyal:   { id: 'loyal',   name: '议员',   color: '#5fa8dd', desc: '辅佐议长。议长存活并清除所有敌人时获胜。' },
    rebel:   { id: 'rebel',   name: '纵火者', color: '#d95a43', desc: '议长死亡，或灯油耗尽时自己仍然存活，即获胜。' },
    traitor: { id: 'traitor', name: '窃灯人', color: '#9b7bd4', desc: '议长阵亡且纵火者全部出局后获胜；若纵火者仍在，则纵火者优先。' }
  };

  FH.ROLE_ORDER = ['lord', 'loyal', 'rebel', 'traitor'];

  /* 抽牌时的卡牌价值，用于 AI 与弃牌提示 */
  FH.CARD_VALUE = {
    block: 62, heal: 75, strike: 52, probe: 45, supply: 40,
    dismantle: 42, seize: 46, duel: 44, surge: 50, ember: 38, blackout: 36
  };
export default FH;








