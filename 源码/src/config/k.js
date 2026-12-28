const K = {
  rent: 30, fee: 12,            // 田租 石/千在籍/旬；户调 金/千在籍/旬
  upkeepGrain: 750, upkeepGold: 250,  // 驻军 石·金／千兵／旬（v12: 350→250，见版本记录）
  marchGrain: 1440, siegeGrain: 1200,  // 行军、围城
  carryXun: 12,                 // 随军最多带 12 旬
  recruit: { gold:800, grain:300, men:10 },  // 每千兵（v14 起金价按兵民比阶梯，见 recruitTier）
  /* ---- v37：精锐体系（新卒→正兵→老兵→百战）+ 兵营 ----
     vet 存 0–3 的实数（城里是混编，可以是 1.37），显示时取整档。
     练兵最高只能到老兵（2.0）；百战（3.0）只靠实战攒，钱买不到。 */
  vetMul: 0.10,          // 每档战力 +10%：新卒 1.00／正兵 1.10／老兵 1.20／百战 1.30
  vetStep: 0.5,          // 一次练兵涨 0.5 档
  vetTrain: { grain: 35, gold: 15 },  // 练兵消耗：每千兵 35 石 + 15 金（S14 原定）
  vetCapBarr: [1.0, 1.6, 2.0, 2.0],   // 练兵上限：无兵营只能练到正兵，兵营 2 级才到老兵
  vetGainFast: 0.7,      // 兵营 3 级（校场）每次练 0.7，更快到老兵
  vetAiCap: 1.2,         // AI 城的精锐度自己缓坡长到这里，不练兵
  vetAiStep: 0.15,
  barr: { gold: 180, grain: 120, mul: 1.8, max: 3 },  // 建营 180 金/120 石，每级 ×1.8
  ratioPeace: 0.015, ratioDie: 0.03, ratioMax: 0.05,
  /* ---- v14：募兵阶梯（金/千兵，按本势力兵民比分档；越抽越贵，过线即重金募死士） ---- */
  recruitTier: [
    { ratio: 0.01, gold: 600  },   // 1% 以内：乡里还有闲人
    { ratio: 0.02, gold: 800  },   // 1–2%：现价
    { ratio: 0.03, gold: 1600 },   // 2–3%：该走的都走了，得加钱
    { ratio: Infinity, gold: 3000 } // 3% 以上：重金募死士
  ],
  /* ---- v14：按郡抽丁（义务兵役，便宜但掉民心、增隐户） ---- */
  conscript: {
    rate: 0.01,        // 一郡一令，按在籍口抽 1%
    grain: 100,        // 每千兵耗徭役粮（石）
    mood: 4,           // 每城民心 -4
    corv: 22,          // 每城役率 +22
    hidden: 0.004,     // 每抽一次，每口新增 0.4% 隐户（不计税收）
    desertMood: 20,    // 抽后民心低于 20：半数逃逸，挂「逋逃」
    fugXun: 3          // 逋逃持续旬数：田租八折、不得再募/抽丁
  },
  /* ---- v14：属县本地缓慢恢复（不再从郡治自动回补） ---- */
  localRegrow: 0.0005, // 每旬按人口 0.05% 自然长兵，很慢；想快就从郡城调（郡内免政令）
  /* ---- v14：役率（0–100，替代未实装的「人力」资源条） ---- */
  corvBase: 20,        // 基线役率
  corvLow: 25, corvHigh: 65,
  corvIncomeLow: 1.03, corvIncomeHigh: 0.97, // 役率低民心涨、每旬多收三成；役率高反之
  liPerXun: 300,                // 常行 30 里/日 × 10 日
  aiReach: 620,                 // 旧口径：AI 出兵视野（已弃用，改按相邻判定）
  adjLi: 360,                   // 两城直线道里 ≤ 此值视为「相邻」，AI 只打与本境相邻的城
  wantRatio: 0.018,
  siegeWeaken: 0.10, siegeCap: 0.40,
  assaultNeed: 1.8,      // 郡级旧口径，现按县下沉后改用 siegeNeed
  siegeNeed: 2.2,        // 强攻需战力 2.2 倍（县多兵少，1.8 倍太容易达成）
  siegeMinXun: 2,        // 且须围满两旬
  starveNeed: 1.3,       // 围满五旬、守军疲敝，1.3 倍可冒险强攻
  /* v39 刀1：接战面与「口子」。一座城能同时展开的兵力有上限，多出来的排队、吃粮、挨打。
     老板口径：大城不是靠堆数字砸开的，是靠地理和站位撬开的。 */
  /* 口子：一旬能展开多少兵。口径 = 守方战力 × 2.2 × gap(0.9)，与破城门槛同源——
     差 10% 就是打不动，想快只能合围（守军按面摊薄）或占邻县（刀2 的 +25%）。
     批复原本写「守军 × 2.0」，实测两种城都歪：小城 D/守军≈0.94，2.0 反而高过门槛，
     单面第 2 旬就破；加固郡治 D/守军≈1.7，2.0 只等于 D 的 1.17 倍，连疲敝档都到不了。
     所以按 D 定，county/seat/pass 只作「地形展开上限」，不再当主闸。 */
  front: { county: 8000, seat: 24000, pass: 8000, gap: 0.9 },
  faceMul: 0.80,         // 合围时守军按面数摊薄后的分兵惩罚（0.85 会正好卡在 2.2 门槛线上，一抖就翻）
  reserveCap: 1.5,       // 排队兵上限 = 该面展开兵 × 1.5（超出部分当旬逃散，见 siegeAlloc）
  assaultEncirc: 1.15,   // 合围（nFace≥2）破城时攻方折损 ×1.15（围满四面破城代价更高，见 tryAssault）
  /* v39 刀2：邻县支配（替代三14的府）。r=我方控邻县/全部邻县；加成乘在 cap 之后战力上。 */
  adjAtk: 0.25,          // 全控邻县攻方战力 +25%
  adjCut: 0.5,          // 断粮门槛：r≥0.5 切断守方粮道（批复采 0.5，原 0.6）
  adjRation: 1.5,        // 断粮时守方围城粮耗 ×1.5
  adjCutMood: 1,         // 断粮时民心每旬额外 −1
  adjSupp: 0.02,         // 守方从每未断邻县补粮 = 人口×0.02 石/旬
  adjSuppMul: 0.50,       // B案：未断粮档补粮 ×0.5（残存输血减半；断粮档仍归零）
  suppCap: 0.95,        // 补粮封顶：最多补 0.95×当旬粮耗，恒补不满亏空，粮条不冻结
  adjRoad: 0.85,
  /* ---- 守备体系 ---- */
  guardGate: [0.001, 0.003, 0.006, 0.012, 0.025], // 五档阀值：占人口比例
  guardPull: 0.25,       // 超阀：每旬把超额的两成半上缴郡治
  guardFill: 0.30,       // 缺额：每旬从郡治补三成
  fortMul: [1.00, 1.15, 1.30, 1.50],   // 工事对守方战力：无/木栅/土城/坚城
  fortCost: [1200, 2600, 5200],        // 升一档的工费（金）
  fortHoldXun: [0, 0, 1, 2],           // 加固后粮尽也要多围几旬才降
  /* ---- 粮仓与粮道 ---- */
  grainCapNorm: 0.6,     // 属县仓容：每口 0.6 石（10 万口约 6 万石）
  grainCapSeat: 2.0,     // 郡治仓容：每口 2 石（母池，能囤）
  grainSpoil: 0.30,      // 超仓部分每旬霉烂三成
  lootGold: 0.03,        // 破城掠夺：每口 0.03 金（v13）
  grainShip: 0.75,       // 余下七成半转郡治
  grainShipLi: 700,      // 只转道里 700（两旬多）以内的属县
  grainShipLoss: 0.25,   // 转运路上折两成半
  supplyLi: 600,         // 军队就近取粮范围：道里 600（两旬）
  supplyKeepXun: 3,      // 就地补给目标：手上 3 旬粮
  seatKeep: 1800,        // 郡治拨兵后的保底常备（玩家要在郡治组军）
  reliefFloor: 0.25,     // v39.6 破围：援军×0.9÷围军 低于此必溃散
  reliefSure: 1.05,      // v39.6 破围：高于此必破围；中间按 (r-floor)/(sure-floor) 概率
  pincerMul: 0.70,       // v39.7 夹击：夹击成立时强攻门槛 need ×0.70
  pincerMin: 0.30,       // v39.7 夹击：第三方兵力须 ≥ 本面围军 ×0.30 才算数（防小部队白嫖）
  /* ---- v39.22 打援：援军抄围军后路时，围军战力按方向打折 ----
     和上面的 pincerMul 是两件事、方向相反，别混：
       pincerMul  = 第三方也在别的面围城 → 对攻方有利（破城门槛降）
       pincerBackMul = 援军从围军的"箭尾"方向进来 → 对守方有利（围军战力降）
     0.60 是标定值：三组蒙特卡洛实测，1,000 围 4,000、援 600 这场，
     正面破围率 36.3%，箭尾 0.60 → 81.2%，0.50 → 100%。
     0.50 会把任何像样的援军都变成必胜，兵力差失去意义；0.70 只到 65.1%，抄后路不够疼。 */
  retreatLoss: 0.10,     // v39.22 §3 撤退：丢一成兵（辎重损失），换队伍活着回来
  reliefKeep: 0.70,      // v39.22 §5 援军被击退：留七成残部退回出发城（不再整支蒸发）
  pincerBackMul: 0.60,   // 箭尾受敌：围军战力 ×0.60，且该旬围城进度不推进
  pincerSideMul: 0.85,   // 侧面受敌：围军战力 ×0.85
  /* ---- 被围（围城才是杀招） ---- */
  siegeRent: 0,          // 被围城田租归零：城外人下不了田
  siegeFeeMul: 0.30,     // 被围城商税只余三成
  popEatXun: 0.10,       // 被围城中每口每旬吃库存 0.1 石（只围城时算，平时自种自吃）
  /* ---- v33：治安（0–100，每县一个） ----
     民心是慢变量（养出来的、赈济涨抽丁掉），治安是快变量（压出来的）。
     治安每旬向民心靠近，驻军在上面加一层「压制」，撤了兵就慢慢掉回去。 */
  pubRate: 0.12,         // 每旬向民心回归 12%
  pubPressMax: 6,        // 驻军满额压制：每旬最多 +6
  pubPressSpan: 3,       // 驻军达到本档守备阀值的 3 倍时压制满额
  pubFug: 2,             // 逋逃之城：每旬 −2
  pubBesiege: 3,         // 被围：每旬 −3
  pubBroken: 2,          // 郡治崩乱波及：每旬 −2
  pubCorv: 2,            // 役率高于上限（65）：每旬 −2
  pubStarve: 5,          // 城中缺粮：每旬 −5
  pubWarn: 30,           // 民怨线：面板标红、地图挂灰烟，不加惩罚
  pubRiot: 20,           // 起义线：低于此值连续 pubRiotXun 旬即爆发
  pubRiotNow: 10,        // 低于此值不用等，立即爆发
  pubRiotXun: 2,
  riotArm: 0.02,         // 民军规模 = 人口 × 2%
  riotWinPub: 45,        // 平叛成功后治安回到 45
  riotWinMood: -3,       // 平叛后民心 −3（杀了人）
  riotWinPop: 0.02,      // 平叛后人口 −2%
  riotLosePub: 8,        // 平叛失败治安再 −8
  riotSpread: 3,         // 起义时相邻县治安一次 −3
  riotNeed: 1.5,         // 平叛需本部战力为民军的 1.5 倍
  /* ---- 粮仓（可建）与隘口 ---- */
  granaryCapPerLv: 0.5,  // 仓廪每级：仓容 ×(1+0.5×级)
  granaryCost: [{ gold:1200, grain:3500 }, { gold:2800, grain:9000 }, { gold:5500, grain:20000 }],
  granaryFee: 200,       // 每级每旬管理费（粮）——不养仓就降级
  passMul: 1.5,          // 隘口守方战力
  passCap: 5000,         // 隘口可屯兵上限
  passHoldXun: 2,        // 隘口强攻门槛再加两旬
  /* v32：路上关卡（独立据点）。数值先给宽的，以后砍这里就行 */
  gateCap: 3000,         // 关内可屯兵上限
  gateMul: 2.0,          // 攻关时守方战力系数（普通县城是 1.0，PASS 县是 1.5）
  gateNeed: 1.8,         // 强攻门槛：攻方战力 / 守关战力 ≥ 此值才可能破
  gateTaxGold: 18,       // 每旬过路税（金）——归本方时入库
  gateTaxGrain: 180,     // 每旬过路税（粮）
  gateSpoil: 0.45,       // 攻关折损：破关后攻方折损比例
  gateReplenish: 60,     // v39.68：关内驻兵 >0 时每旬自动补 60；撤空(=0)不补，重派后恢复
  /* ---- v35：武将 ----
     三条设计原则（写在数值旁边，免得以后改散）：
     1. 武将不进守备阀。阀还是按「驻军÷人口」算，将只改真打起来的战力，
        否则 v33 定的五档守备会被打乱。
     2. 领兵负加成封底 0.92。统率低于 50 的将「略吃亏」，不是「越带越差」，
        否则开局全丁档（30–54）会让玩家觉得武将是个累赘。
     3. 甲档 10 人开局全是全图可见的移动目标，谁先捞到是谁的。 */
  genDefK: 200,          // 守城：战力 ×(1 + 统率/200)
  genLeadK: 150,         // 领兵：战力 ×(1 + (统率−50)/150)。150 是 12-22 定的：统率 92 → +28%
  genPolK: 300,          // 内政：田租 ×(1 + 政治/300)
  genFloor: 0.92,        // 领兵负加成封底
  depMax: 2,            // 一军最多副将数（真正限流的是这条；depCap 是兜底）
  depCap: 0.30,         // 副将总加成封顶 +30%（相加，不相乘）
  depW: 0.35,          // 副将折算权重（同一把尺 (l−50)/150 再乘此权重）
  /* v39.5 刀3 第3层：子部队。分出下限 800、主帅保留四成、待机 3 旬强制归建 */
  subMin: 800, subKeep: 0.40, subWait: 3,
  /* v39.24 1A（老板拍板）：郡治被围时从属县抽兵救援。抽属县三成半、属县自留 1,200 底兵 */
  junReliefRate: 0.25, junReliefKeep: 800,
  genHire: 0.30,         // 招贤基础成功率
  genCampXun: 3,         // 设坛纳士持续旬数
  genCampCool: 12,       // 同县设坛冷却
  genCampPick: 0.70,     // 设坛期间在野武将往该县走的概率
  genCampBonus: 0.20,    // 设坛期间本地招贤加成功率
  genChase: [0.30, 0.45, 0.60, 1.00], // 三顾第 1/2/3/4 次成功率
  genChaseRange: 1,      // 三顾只能请「同郡或邻郡」的人（0=同县 1=同郡/邻郡）
  genCostHire: 1, genCostCamp: 2, genCostChase: 3,
  genGoldCamp: 800, genGoldChase: 1500,
  /* ---- v38 批 1：在野游历 ----
     改前是「一旬一跳、全图瞬移」：10 旬里 51/60 人换过县，平均净位移 478 里，
     最远 1081 里（成都到汉中的距离）。人这么走，玩家永远追不上，「到处找人」就没有乐趣。
     改法是给每个人一套节律：走一步要等 gap 旬，到了还要住 rest 旬，越有名越慢。 */
  genWalkGap:  { 甲: 4, 乙: 2, 丙: 3 },   // 走一步的间隔（旬）
  genWalkRest: { 甲: 2, 乙: 1, 丙: 1 },   // 到站停留（旬）。甲 4+2=6 旬一跳，乙 3，丙 4
  genWalkW:    { g: 3, d: 2, s: 1, z: 0.5 }, // 路型权重：官道/大道/山道/栈道——好走的路才有人走
  genWalkSeat: 1.5,      // 目的地是郡治 ×1.5（投门路要去大城）
  genWalkOwned: 2.0,     // 目的地有主 ×2.0（找饭碗）
  genCampNear: 2,        // 设坛吸引半径（跳）。改前是全图 0.70，隔着半张地图也往那儿走
  genCampFar: 0.25,      // 半径外仍被吸走的概率
  genChaseHold: 3,       // 三顾之后钉住几旬（改前是 g.chase>0 永久钉死）
  /* ---- v38 批 2：遇见 ----
     核心：没见到人就不能招。改前「人在我城里 = 我的人才库」，太富。
     遇见有四个口子：驻城（被动，每旬）、行军到达（被动，一次）、设坛（必中）、寻访（主动，1 令）。 */
  genMeetBase: { 甲: 0.05, 乙: 0.07, 丙: 0.10 },  // 驻城基础概率：越有名越难碰
  genMeetSeat: 1.4,      // 城是郡治 ×1.4
  genMeetCamp: 2.0,      // 本城设坛 ×2.0
  genMeetMood: 250,      // 民心修正分母：1+(mood-50)/250
  genMeetCap: 2,         // 每旬全局最多遇几人（不然战报会刷满）
  genMeetMarch: 0.12,    // 行军入城顺手遇见，一人一次
  genSearchBase: { 甲: 0.20, 乙: 0.30, 丙: 0.45 }, // 寻访：主动去敲门
  genSearchSeat: 0.10,   // 郡治 +
  genSearchCamp: 0.10,   // 设坛 +
  genCostSearch: 1,      // 寻访 1 令
  genTalkMax: 3,         // 交情上限（三顾第一次必 +1 用它封顶）
  /* ---- v38 批 3：交情与招贤公式 ----
     改前「一个 30% 打天下」：张任和杨松一个价，这是最不合理的一条。
     改成 base 分档 × 交情 × 设坛 × 民心 × 郡治，小才好招、名将难碰。 */
  genHireBase: { 甲: 0.10, 乙: 0.20, 丙: 0.36, 丁: 0.50 },
  genTalkBonus: 0.18,    // 每级交情（0→3 最多 ×1.54）
  genCampMul: 1.20,      // 设坛：乘在基础值上，不是 +20 点（甲只涨 3.3 点，丙涨 12 点）
  genSeatMul: 1.10,      // 本县是郡治
  genMoodK: 250,         // 民心 50 为 1.0
  genHireMin: 0.05, genHireMax: 0.85,
  genCostTalk: 1,        // 拜访 1 令
  genTalkCool: 3,        // 同一个人 3 旬内不能连着拜访
  genTalkDecay: 8,       // 8 旬不往来，交情退一级（"谈过就散了"，但给足时间）
  /* ---- v38 批 4：AI 也走同一套门 ----
     改前 AI 不遇见、直接按档位掷一个写死的 0.18/0.11/0.08：等于它看得见全城的人，
     玩家却要一个一个寻访。改后 AI 先遇见（同公式、同每旬上限），招贤用 genHireP 打对折
     （它没有交情这条经营线），甲档仍不碰——那是留给玩家三顾的。 */
  genAiStart: 12,        // 开局 12 旬 AI 不动手，给玩家四个月先手
  genAiMeetCap: 2,       // AI 每旬全局最多遇见几人，跟玩家的 genMeetCap 看齐
  genAiMeetMul: 1.5,     // AI 没有「寻访」这条主动路，被动遇见率给它 ×1.5 补回来
  genAiMul: 0.5,         // AI 招贤折扣：交情 0、也不该和玩家同速
  genAiTries: 2,         // 每旬全局最多掷几次骰（改前每个势力各掷一次，七个势力=七次）
  genAiFloor: 25,        // 在野少于这个数，AI 停招——剩下的是躲进山里的，给玩家留人
  genAiNoJia: 1,         // 甲档 AI 不碰（1=不碰）
  /* ---- v36：忠诚 ----
     设计要点：忠诚不是「一个数字慢慢掉」，而是「有一个目标值，实际值慢慢追」。
     目标值由四件事算出来：你的版图有多大、百姓过得好不好、这个人闲了多久、
     你手下挤了多少人。这样玩家能看懂「为什么这个人不高兴」，
     而不是盯着一个莫名其妙的数字。 */
  loyBase: { 丁: 76, 丙: 58, 乙: 48, 甲: 38 },   // 开局分档：自家土生最高，名将最矜持
  loyLerp: 0.08,          // 每旬向目标值靠拢 8%，掉得慢，看得见
  loyIdleStart: 12,       // 闲置满 12 旬（一年）开始不满
  loyIdleDrop: 1.5,       // 之后每旬目标值 −1.5
  loyCrowdStart: 8,       // 一势力超过 8 人开始人浮于事
  loyCrowdDrop: 1.2,      // 每多一人目标值 −1.2
  loyPoor: 8,             // 府库见底，目标值 −8
  loyDefect: 20,          // 低于此值：可能带城投敌
  loyDefectP: 0.05,       // 每旬 5%
  loyOpenGate: 35,        // 低于此值：被围两旬可能开城
  loyOpenGateP: 0.08,
  loyWarn: 40,            // 面板标黄
  loyNamePool: 0,
  /* ---- v39.68：集市（等级 0～5，季结） ---- */
  jishiBase: [0, 120, 240, 400, 600, 840],
  jishiCost: [
    { gold: 600, grain: 300 },
    { gold: 1000, grain: 500 },
    { gold: 1600, grain: 800 },
    { gold: 2400, grain: 1200 },
    { gold: 3400, grain: 1600 }
  ],
  jishiMax: 5,
  jishiBesiegeMul: 0.3,
  /* ---- v39.69：酒馆（等级 0～5，每旬酒馆遇人） ---- */
  jiuguanMax: 5,
  jiuguanWeight: { 甲: 1, 乙: 4, 丙: 20, 丁: 75 }, // 基础档位权重，合计 100
  jiuguanEarlyA: 0.002, jiuguanEarlyB: 0.008,       // 1–3 级：甲 0.2%、乙 0.8%，合计只留 1% 盼头
  jiuguanHighGrow: 0.1,                             // 4–5 级：甲、乙权重 ×(1 + 0.1×L)，丙 20、丁 75 不变
  /* ---- v39.70：私塾（等级 0～5，只做治安段） ---- */
  sishuMax: 5,
  sishuGrow: 0.1,
  /* ---- v39.73 第三批次 3A：旬末事件（事 B） ---- */
  event: {
    enabled: 1, baseP: 0.12, cdXun: 4, lowPub: 35, lowMood: 45, pMin: 0.04, pMax: 0.24, sameCitySkip: 2,
    lowAdjust: 0.06, besiegedAdjust: 0.04, richMood: 65, richPub: 55, richAdjust: -0.04,
    aiP: 0.08,
    cityBaseW: 1, cityPubDiv: 60, cityLowMoodW: 0.8,
    patronPubBelow: 50, patronLowPubW: 2, patronWarW: 2,
    harvest: { rentMul: 1.5, optB_mood: 4, optB_pub: 2 },
    refugee: { costRentMul: 0.8, popPct: 0.03, optA_mood: 2, optA_pub: 1, optB_mood: -1, optB_pub: -2 },
    patron: { feeMul: 0.8, hiddenPct: 0.01, optA_mood: 1, optB_mood: -1, optB_pub: 2 }
  },
  /* ---- v39.73 第三批次 3A：蝗/旱/涝（灾 B，只损粮/民心/治安） ---- */
  disaster: {
    enabled: 1, globalP: 0.16, cityCd: 12, junCd: 3, maxPerXun: 1,
    weightBase: 1, pubDiv: 60, moodLow: 50, moodWeight: 0.8,
    mountainTerrMin: 2, mountainWeight: 0.3,
    types: {
      locust: {
        name: "蝗灾", dur: 1, terrW: [35, 40, 25, 0],
        optA: { costRentMul: 0.6, lossPct: 0, lossRentMul: 0, grainMul: 0.75, mood: -2, pub: -1 },
        optB: { costRentMul: 0, lossPct: 0.10, lossRentMul: 3, grainMul: 0.50, mood: -4, pub: -3 }
      },
      drought: {
        name: "旱灾", dur: 2, terrW: [15, 40, 60, 60],
        optA: { costRentMul: 0.8, lossPct: 0, lossRentMul: 0, grainMul: 0.80, mood: -1, pub: -1 },
        optB: { costRentMul: 0, lossPct: 0, lossRentMul: 0, grainMul: 0.65, mood: -3, pub: -3 }
      },
      flood: {
        name: "涝灾", dur: 1, terrW: [50, 20, 15, 0],
        optA: { costRentMul: 0.8, lossPct: 0.05, lossRentMul: 2, grainMul: 0.85, mood: -2, pub: -1 },
        optB: { costRentMul: 0, lossPct: 0.12, lossRentMul: 4, grainMul: 0.70, mood: -4, pub: -3 }
      }
    }
  },
  /* ---- v39.74 第三批次 3B：流寇（寇 B-lite；全部首版常量集中可调） ---- */
  bandit: {
    enabled: 1, baseP: 0.25, cdXun: 4, maxAlive: 3, lifeXun: 3,
    need: 1.2, lootMul: 1.2, loseWinMul: 0.4, loseFailPct: 0.20,
    popPct: 0.006, strMin: 200, strMax: 2000,
    pubWin: 4, moodWin: 2, pubFail: 3, pubLoot: 3, moodLoot: 2
  },
  /* ---- v39.75 第四批次①：出征随军金上限（随军带钱、回城带回） ---- */
  marchGold: { per1000: 20, cap: 2000 },
  /* ---- v39.76 第四批次②：战利品与军中犒赏 ---- */
  loot: { winPer1000: 12, winCap: 1200, defendMul: 0.5 },
  reward: { perGold: 1, maxSpend: 30, minMood: 60, capMood: 90 },
  /* ---- v39.77 第四批次④：蛮族（4 固定部落·招抚/征剿/周期犯边；数值集中可调） ---- */
  tribe: {
    need: 1.5,
    strengthPct: 0.008, strMin: 500, strMax: 2000,
    raidGrainMul: 0.8, raidMood: 2, raidPub: 3, raidGap: 5,
    firstRaidBase: 3, firstRaidStep: 2,
    pacifyGoldPer: 0.5, pacifyGoldMin: 300, pacifyGoldMax: 1000,
    pacifyGrainPer: 1.5, pacifyXun: 12, pacifyArmyPct: 0.12,
    pacifyPub: 2, pacifyMood: 1,
    subjugateLossPct: 0.35,
    subjugateGoldPer: 0.3, subjugateGoldMin: 100, subjugateGoldMax: 600,
    subjugateWinPub: 5, subjugateWinMood: 3,
    subjugateFailLossPct: 0.25, subjugateFailPub: 3, subjugateFailRaid: 1,
    armByTribe: { qiangdi: "cav", qiongdou: "bow", ailaoyi: "cav", bandun: "inf" }
  },
  /* v4.01 追加④第一刀：外交 v1（数值集中可调；默认值即 2026-12-27 派工口径） */
  diplo: {
    giftGold: 200,           /* 送礼：每次 200 金、1 政令 */
    giftGain: [8, 4, 2],     /* 同一旬同一势力第 1/2/3+ 次送礼好感增量 */
    truceXun: 6,             /* 停战 6 旬 */
    truceMinRel: 40,         /* 好感 ≥40 可停战 */
    allyXun: 12,             /* 同盟 12 旬 */
    allyMinRel: 80,          /* 好感 ≥80 可结盟（停战期内可结盟，结盟覆盖停战） */
    captureRel: -25,         /* 玩家每夺 AI 势力一城扣 25 */
    breachRel: -100          /* 毁约：好感直降 -100 */
  },
  /* v4.02 追加④第二刀：胜利条件 v1（连续保持旬数；郡目标 3/6/12 与文案集中在引擎 WIN_GOALS） */
  win: {
    holdNeed: 5              /* 占郡数达标的「连续保持」旬数，满即达成、只记一次 */
  },
  /* v4.02 追加④第二刀：难度 v1（四档乘子照设定总纲 15.2；normal 全 1.00＝与 v4.01/v4.0 全等） */
  diff: {
    inc:   { easy: 1.25, normal: 1.00, hard: 0.85, hell: 0.70 },   /* 玩家收入（钱粮） */
    cost:  { easy: 0.90, normal: 1.00, hard: 1.15, hell: 1.30 },   /* 玩家募兵与建造消耗 */
    aiInc: { easy: 0.85, normal: 1.00, hard: 1.20, hell: 1.45 },   /* AI 收入 */
    dis:   { easy: 0.60, normal: 1.00, hard: 1.40, hell: 1.80 },   /* 灾害与流寇频率 */
    mood:  { easy: 1.30, normal: 1.00, hard: 0.80, hell: 0.65 },   /* 民心恢复 */
    cmd:   { easy: 1.15, normal: 1.00, hard: 0.90, hell: 0.80 }    /* 政令获取 */
  }
};
