/* 批5B-A1：OrderRegistry 命令注册表（rules 层模块，由 _build.js 内联进主 <script> 同一作用域）
 * 来源：原 _engine_2d_src.txt 的政令执行主函数 runOrder（17 个顶层 if 实现 19 个 type）整块迁此改造。
 * 契约：
 *   register(type, handler, meta)：type 为非空字符串且 handler 为函数才受理；默认拒绝覆盖已注册 type
 *     —— 本刀选定「重复注册返回 false 且不覆盖、不抛错」策略（避免误伤调用方），首次注册成功返回 true。
 *     meta（如 { builtin: true }）记录于闭包内 regMeta，供批5C 区分原生/MOD。
 *   has(type)：返回布尔值。run(type, order)：未注册返回 false（未知命令留队不丢弃）；已注册调 handler(order) 并原样返回结果。
 *   list()：返回已注册 type 字符串数组的副本（顺序为注册顺序，外部改数组不影响注册表）。
 * 顶层只新增注册表常量与兼容包装函数两个声明；处理函数全部在闭包内，不挂任何 window.*。
 */
const OrderRegistry = (() => {
  const regMap = new Map();
  const regMeta = new Map();
  const regOrder = [];

  /* 原 type="hire" 分支内部语句一字未改 */
  const handleHire = (o) => {
    const nm = S.towns[o.city] ? S.towns[o.city].n : o.city;
    const r = genHire(o.city, o.id);
    if(r.ok) addLog(`招贤得人 · ${nm}：${r.g.n}（${r.g.t}·统${r.g.l}）肯为你用。`, "y");
    else addLog(`招贤未成 · ${nm}｜${r.msg}${r.p ? `（成功率 ${Math.round(r.p * 100)}%）` : ""}`, "d");
    return true;
  };

  /* 原 type="talk" 分支内部语句一字未改 */
  const handleTalk = (o) => {
    const r = genTalk(o.id);
    if(r.ok) addLog(`【谈】与 ${r.g.n} 一叙，交情 ${r.g.talk}/${K.genTalkMax}`, "y");
    else addLog(`拜访未成｜${r.msg}`, "d");
    return true;
  };

  /* 原 type="camp" 分支内部语句一字未改 */
  const handleCamp = (o) => {
    const nm = S.towns[o.city] ? S.towns[o.city].n : o.city;
    const r = genCampStart(o.city);
    if(r.ok) addLog(`设坛纳士 · ${nm}：${K.genGoldCamp} 金散去，三旬之内士人皆望此处。`, "y");
    else addLog(`设坛不成 · ${nm}｜${r.msg}`, "d");
    return true;
  };

  /* 原 type="chase" 分支内部语句一字未改 */
  const handleChase = (o) => {
    const r = genChaseStart(o.id);
    if(r.ok) addLog(`三顾之礼 · ${r.g.n} 出山，拜入${facName(S.fac)}。`, "y");
    else if(r.first) addLog(`【顾】初顾 · ${r.g.n}，见其一面（交情 ${r.g.talk}/3），未及开口`, "y");
    else addLog(`三顾 · ${r.g ? r.g.n : "?"}｜${r.msg || "未遇"}`, "d");
    return true;
  };

  /* 原 type="search" 分支内部语句一字未改 */
  const handleSearch = (o) => {
    const nm = S.towns[o.city] ? S.towns[o.city].n : o.city;
    const r = genSearch(o.city);
    /* v38 批 2 修订：失败不逐条刷屏，按旬合并成一条（见 settle 里的 flush） */
    if(r.ok) addLog(`【询】${nm} 寻访，访得 ${r.got} 人（详见将页）`, "y");
    else S.genXunFail = (S.genXunFail || 0) + 1;
    return true;
  };

  /* 原 type="tax" 分支内部语句一字未改 */
  const handleTax = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const p = effPop(c) / 1000;
    const gold = p * K.fee * 0.8;
    c.grain += p * K.rent * 0.4;
    S.gold += gold;
    c.mood = clamp(c.mood - 6, 0, 100);
    c.pub = clamp(c.pub - 4, 0, 100);     /* v33：一次重征，地方立时就躁 */
    addMil(`${c.n} 重征：得 ${fmt(gold)} 金，民心 ${Math.round(c.mood)}、治安 ${Math.round(c.pub)}`);
    return true;
  };

  /* 原 type="relief" 分支内部语句一字未改 */
  const handleRelief = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const need = c.pop / 10000 * 200;
    if(c.grain < need) { addMil(`${c.n} 赈济未成：粮不足 ${fmt(need)}`); return false; }
    c.grain -= need; c.mood = clamp(c.mood + 9, 0, 100);
    c.pub = clamp(c.pub + 5, 0, 100);     /* v33：赈济是最快的治安急救 */
    addMil(`${c.n} 赈济：耗粮 ${fmt(need)}，民心 ${Math.round(c.mood)}、治安 ${Math.round(c.pub)}`);
    return true;
  };

  /* 原 type="suppress" 分支内部语句一字未改 */
  const handleSuppress = (o) => {
    /* v33：镇压民变——本城驻军直接弹压，不用行军。
       判据只有一条：本部战力（含民心士气、工事）够不够民军的 1.5 倍。
       赢了治安回 45、人口掉 2%、民心掉 3（毕竟杀了人）；输了兵折一半、治安再烂一截。 */
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    if(!(c.riot > 0)){ addMil(`${c.n} 并无民变`, "w"); return false; }
    const ra = riotArmOf(c);
    const mine = c.troops * moodMul(c);
    if(mine >= ra * K.riotNeed){
      const loss = Math.round(ra * 0.6);
      armMixSetTotal(c, Math.max(0, c.troops - loss));
      c.riot = 0; c.riotX = 0; c.pub = K.riotWinPub;
      c.mood = clamp(c.mood + K.riotWinMood, 0, 100);
      c.pop = Math.round(c.pop * (1 - K.riotWinPop));
      addMil(`${c.n} 平叛：民军 ${fmt(ra)}，我兵折 ${fmt(loss)}，治安回 ${K.riotWinPub}、人口 −2%`, "g");
      return true;
    }
    const loss = Math.round(c.troops * 0.5);
    armMixSetTotal(c, Math.max(0, c.troops - loss));
    c.pub = clamp(c.pub - K.riotLosePub, 0, 100);
    addMil(`${c.n} 平叛失利：兵力不足（民军 ${fmt(ra)}，需 ${K.riotNeed} 倍战力），兵折 ${fmt(loss)}，治安 ${Math.round(c.pub)}`, "w");
    return true;
  };

  /* 原 type="train" 分支内部语句一字未改 */
  const handleTrain = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    if(c.besieged){ addMil(`${c.n} 被围，练不了兵`, "w"); return false; }
    const cap = trainCapOf(c);
    if((c.vet || 0) >= cap - 1e-6){
      addMil(`${c.n} 练兵已到顶（${vetName(cap)}）${(c.barr || 0) < 2 ? "，要练到老兵得先把兵营升到 2 级" : "，百战只能靠打仗"}`, "w");
      return true;
    }
    /* v4.11 甲：金价走难度乘子（与 AI 同一报价 trainGoldOf），粮价不动；正常档 ×1 返回原值不取整 */
    const gr = trainGrainOf(c), gold = trainGoldOf(c);
    if(c.grain < gr || availGold() < gold){ addMil(`${c.n} 练兵未成：钱粮不足（需 ${fmt(gr)} 石 ${fmt(gold)} 金，可用 ${fmt(availGold())} 金）`, "w"); return false; }
    const before = c.vet || 0;
    c.grain -= gr; S.gold -= gold;
    c.vet = Math.min(cap, before + trainStepOf(c));
    c.mood = clamp(c.mood - 1, 0, 100);       /* 操练扰民 */
    addMil(`${c.n} 练兵：${vetName(before)} → ${vetName(c.vet)}（${fmt(c.troops)} 兵，耗 ${fmt(gr)} 石 ${fmt(gold)} 金）`, "g");
    return true;
  };

  /* 原 type="barracks" 分支内部语句一字未改 */
  const handleBarracks = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const lv = c.barr || 0;
    if(lv >= K.barr.max){ addMil(`${c.n} 兵营已满级（校场）`, "w"); return true; }
    /* v4.11 甲：金价走难度乘子（与 AI 同一报价 barracksGoldOf），粮价不动 */
    const gold = barracksGoldOf(lv);
    const gr = barracksGrainOf(lv);
    if(availGold() < gold || c.grain < gr){ addMil(`${c.n} 建营未成：需 ${fmt(gold)} 金 ${fmt(gr)} 石（可用 ${fmt(availGold())} 金）`, "w"); return false; }
    S.gold -= gold; c.grain -= gr; c.barr = lv + 1;
    addMil(`${c.n} 兵营 ${lv} → ${lv + 1} 级（练兵上限 ${vetName(trainCapOf(c))}）`, "g");
    return true;
  };

  /* 原 type="recruit" 分支内部语句一字未改 */
  const handleRecruit = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    if(c.fug > 0){ addMil(`${c.n} 逋逃未息，不得募兵`, "w"); return false; }
    const cap = Math.max(0, c.pop * K.ratioMax - c.troops);
    const n = Math.min(o.n, cap);
    if(n < 100){ addMil(`${c.n} 募兵未成：丁口已尽`); return false; }
    /* v14：募金价按本势力兵民比阶梯（600/800/1600/3000 金/千兵），越抽越贵 */
    const price = recruitGoldPer1000();
    /* v4.03 R03：下单只估算；执行时按实际人数、兵民比与难度重算，先查「可用金」再冻结，
       绝不冻结两遍；赠礼/练兵/修城/建仓等共用同一笔可用余额，不能动用冻结款 */
    const gold = Math.max(0, Math.round(n / 1000 * price)), gr = n / 1000 * K.recruit.grain;
    const avail = availGold();
    if(avail < gold || c.grain < gr){
      addMil(`${c.n} 募兵未成：${avail < gold ? `金不足，尚缺 ${fmt(gold - avail)} 金（可用 ${fmt(avail)}／需 ${fmt(gold)}）` : `粮不足（需 ${fmt(gr)} 石）`}（${fmt(price)} 金/千兵）`, "w");
      return false;
    }
    S.frozen = goldFrozen() + gold;
    /* v37：新兵入营会稀释老兵——一城 4000 老兵加 3000 新卒，就不再是老兵城了 */
    const recArm = armNorm(c.recruitArm || armOfCity(c));
    c.vet = vetMix(c.vet, c.troops, 0, n);
    S.acc.recruit += gold; c.grain -= gr; armMixAdd(c, recArm, n);
    c.mood = clamp(c.mood - 2, 0, 100); c.corv = clamp(c.corv + 6, 0, 100);
    c.pub = clamp(c.pub - 1, 0, 100);     /* v33：募兵抽走青壮，地方略躁 */
    addMil(`${c.n} 募兵 ${fmt(n)}（${armName(recArm)}，${fmt(price)} 金/千兵，月结），现有 ${fmt(c.troops)}`, "g");
    return true;
  };

  /* 原 type="gather" 分支内部语句一字未改 */
  const handleGather = (o) => {
    /* 一键集结：兵散在十几座县城，玩家一条条调兵要十几旬，
       而且郡治的兵一多，属县按守备档位又把它抽回去，永远攒不齐一支征军。
       这道令把「不接敌的县」六成兵，一次送往本势力接敌人口最多的那座城，
       留四成守土（接敌县自己不动，它本来就是前线） */
    const mine = allCities().filter(c => c.owner === S.fac && !c.besieged);
    const isFront = c => (S.adj[c.n] || []).some(n => cityOf(n) && cityOf(n).owner !== S.fac);
    const fronts = mine.filter(isFront).sort((a, b) => b.pop - a.pop);
    const hub = fronts[0] || mine.filter(c => c.rank === 1)[0] || null;
    if(!hub){ addMil("集结未成：无可集结之城", "w"); return false; }
    let moved = 0, units = 0;
    mine.filter(c => c.n !== hub.n && !isFront(c)).forEach(c => {
      const n = Math.round(c.troops * 0.6);
      if(n < 120) return;
      /* v4.03 R06（第三次回炉后只留玩家侧）：玩家集结沿可通行道路按总旬数选路（routePlan），
         走不通就不发、不扣兵不扣粮；带粮按全程总旬数算 */
      const plan = routePlan(c.n, hub.n, S.fac);
      if(!plan) return;
      const xs = plan.total;
      const need = n / 1000 * K.marchGrain * (xs + 1);
      if(c.grain < need) return;
      const takeMix = armMixTake(c, n);
      c.grain -= need;
      const ga = newArmy({ owner: S.fac, kind: "move", from: c.n, to: plan.hops[0], troops: n,
        grain: need, mix: takeMix, xunLeft: Math.max(1, plan.xs[0]), xunAll: Math.max(1, plan.xs[0]) });
      sendVia(ga, plan, hub.n); S.armies.push(ga);
      moved += n; units++;
    });
    addMil(moved ? `集结：${units} 路共 ${fmt(moved)} 兵向 ${hub.n} 开拔` : "集结：后方已无兵可调",
      moved ? "y" : "w");
    return moved > 0;
  };

  /* 原 type="conscript" 分支内部语句一字未改 */
  const handleConscript = (o) => {
    /* v14：按郡抽丁（义务兵役）。一郡一令，按在籍口 1% 强抽，只耗徭役粮，
       代价是民心、役率与隐户；抽后民心过低则半数逃丁，挂「逋逃」三旬（田租八折、不得再募）。 */
    const cs = allCities().filter(c => c.jun === o.jun && c.owner === S.fac && !c.besieged && !(c.fug > 0));
    let done = 0, total = 0, desert = 0, fugN = 0, grainAll = 0;
    cs.forEach(c => {
      const gap = Math.round(c.pop * K.ratioMax - c.troops);
      if(gap < 100) return;
      const n = Math.min(gap, Math.max(80, Math.round(c.pop * K.conscript.rate)));
      const gr = Math.round(n / 1000 * K.conscript.grain);
      if(c.grain < gr){ return; }
      c.grain -= gr; grainAll += gr;
      c.mood = clamp(c.mood - K.conscript.mood, 0, 100);
      c.pub = clamp(c.pub - 3, 0, 100);   /* v33：一郡抽丁，各县都掉治安 */
      let keep = n;
      if(c.mood < K.conscript.desertMood){
        keep = Math.round(n * 0.5); c.fug = K.conscript.fugXun; desert += n - keep; fugN++;
      }
      /* v37：抽来的丁同样是新卒，会把城里的老兵摊薄；v39.75 入本城所选新兵兵种池 */
      const conArm = armNorm(c.recruitArm || armOfCity(c));
      c.vet = vetMix(c.vet, c.troops, 0, keep);
      armMixAdd(c, conArm, keep);
      c.corv = clamp(c.corv + K.conscript.corv, 0, 100);
      c.hidden = Math.round((c.hidden || 0) + c.pop * K.conscript.hidden);
      done++; total += keep;
    });
    const jn = JU[o.jun] ? JU[o.jun].name : o.jun;
    if(done) addMil(`抽丁 · ${jn}：${done} 城 ${fmt(total)} 兵（耗粮 ${fmt(grainAll)}）${desert ? `，逃丁 ${fmt(desert)} · ${fugN} 城逋逃` : ""}`, "g");
    else addMil(`抽丁 · ${jn} 未成：无丁可抽或粮不足`, "w");
    return done > 0;
  };

  /* 原三合一 if(o.type === "move" || o.type === "attack" || o.type === "grain") 内部语句一字未改；分别注册给 move/attack/grain 三个独立 key */
  const handleMoveAttackGrain = (o) => {
    const a = cityOf(o.from), b = cityOf(o.to);
    if(!a || !b || a.owner !== S.fac) return false;
    if(o.type !== "grain" && !b) return false;
    if(o.type === "move" && b.owner !== S.fac) return false;
    if(o.type === "attack" && b.owner === S.fac) return false;
    /* v4.04 R07：执行时目标已归停战/同盟方（签约前未在列的旧令，或目标换主造成的新冲突）→ 暂停并提示：
       不出发、不背约、不自动替玩家执行旧令；令留在军令栏等玩家撤单（按实付退点）或改令，停战到期自动恢复可执行。 */
    if((o.type === "attack" || o.type === "move") && b.owner && b.owner !== S.fac && diploPeace(S.fac, b.owner)){
      if(!o.pausedPeace){
        o.pausedPeace = b.owner;
        const pm = `${a.n}→${b.n} ${o.type === "attack" ? "出征" : "调兵"}令暂停：目标已归${facName(b.owner)}（停战/同盟中），未出发、不背约；请撤单（返实付政令）或改令`;
        addMil(pm, "w"); addLog(pm, "w");
      }
      return false;
    }
    if(o.pausedPeace && !(b.owner && b.owner !== S.fac && diploPeace(S.fac, b.owner))) delete o.pausedPeace;
    const li = liOf(a, b), xs = marchXun(a, b);
    /* v4.03 R06（第三次回炉后只留玩家侧）：玩家运粮沿可通行道路按总旬数选路（routePlan），
       直连不通也走多段；彻底无路则不扣粮不建队、下旬可重试。调兵/出征仍按先验可达，不走多段。 */
    const gplan = (o.type === "grain") ? routePlan(a.n, b.n, S.fac) : null;
    if(o.type === "grain" && !gplan){ addMil(`${a.n}→${b.n} 运粮未成：无可通行道路（不扣粮，下旬可重试）`, "w"); return false; }
    if(xs >= 90 && o.type !== "grain"){ addMil(`${a.n}→${b.n} ${o.type === "grain" ? "运粮" : "调兵"}未成：无直达通路（不扣粮不扣兵，下旬可重试）`, "w"); return false; }
    if(o.type === "grain"){
      const take = Math.min(o.n, Math.max(0, a.grain - 3000));
      if(take < 500) { addMil(`${a.n}→${b.n} 运粮未成：城中无余粮`); return false; }
      const gxs = gplan.total;
      a.grain -= take;
      const ga = newArmy({ owner:a.owner, kind:"grain", from:a.n, to:gplan.hops[0], troops:0,
        grain: take * 0.75, xunLeft: Math.max(1, gplan.xs[0]), xunAll: Math.max(1, gplan.xs[0]) });
      sendVia(ga, gplan, b.n); S.armies.push(ga);
      addMil(gplan.hops.length > 1
        ? `运粮 ${fmt(take)} 石 自 ${a.n} 沿 ${[a.n, ...gplan.hops].join("→")} 分 ${gplan.hops.length} 段转运（共 ${gxs} 旬，路上折两成半）`
        : `运粮 ${fmt(take)} 石 → ${b.n}（路上折两成半，${gxs} 旬到）`, "y");
      return true;
    }
    const n = Math.min(o.n, a.troops);
    if(n < 200){ addMil(`${a.n} 兵不足，令未行`); return false; }
    const need = n / 1000 * K.marchGrain * Math.min(K.carryXun, xs + 2);
    let carry;
    if(o.grain != null && o.grain !== ""){
      /* v39.75：玩家编组显式带粮——允许 0 或低于最低需求（不强制拦，断粮在途中自担） */
      carry = Math.max(0, Math.min(Math.round(+o.grain || 0), Math.round(a.grain)));
    } else {
      carry = Math.min(need, a.grain);
      if(carry < n / 1000 * K.marchGrain){ addMil(`${a.n} 无粮可随军，令未行`, "w"); return false; }
    }
    const useMix = armMixTake(a, n, o.mix);
    a.grain -= carry;
    let goldTake = 0;
    if(o.gold != null && o.gold !== ""){
      goldTake = Math.max(0, Math.min(armyGoldCap(n), Math.max(0, Math.round(S.gold)), Math.round(+o.gold || 0)));
    }
    if(goldTake > 0) S.gold -= goldTake;
    const genId = (o.genId != null && o.genId !== "") ? o.genId : (o.gen != null && o.gen !== "" ? o.gen : null);
    const armyObj = { owner:a.owner, kind:o.type, from:a.n, to:b.n,
      troops:n, grain:carry, xunLeft:xs, xunAll:xs, mix:useMix, gold:goldTake,
      queue: o.type === "attack" && o.queue ? o.queue.slice() : null };
    if(genId != null) armyObj.genId = genId;
    /* v4.0 追加⑤（R03）：把编组面板手动选/换/改挂的副将候选带入 newArmy→pickDeps 校验落实；
       只传名单，不改任何战力/数值/结算公式。 */
    if(Array.isArray(o.depIds)) armyObj.depIds = o.depIds.slice();
    S.armies.push(newArmy(armyObj));
    addMil(o.queue && o.queue.length
      ? `${a.n} 发兵 ${fmt(n)} 征 ${JU[b.jun].name}（${o.queue.length + 1} 城），首攻 ${b.n}，行 ${xs} 旬`
      : `${a.n} 发兵 ${fmt(n)} → ${b.n}，道里 ${fmt(li)}，行 ${xs} 旬${o.type==="attack"?"（征）":""}`, o.type==="attack"?"w":"y");
    return true;
  };

  /* 原 type="hold" 分支内部语句一字未改 */
  const handleHold = (o) => {
    const c = cityOf(o.city); if(!c) return false;
    c.hold = true;
    addMil(`${c.n} 固守，本旬不出`);
    return true;
  };

  /* 原 type="fort" 分支内部语句一字未改 */
  const handleFort = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    if((c.fort || 0) >= 3){ addMil(`${c.n} 已是坚城，无可再修`); return false; }
    if(c.besieged){ addMil(`${c.n} 被围，不得兴工`, "w"); return false; }
    /* v4.03 R04：含难度的最终金价＋徭役粮一次校验，全过才同时扣款扣粮升建筑 */
    const cost = orderFinalGold(K.fortCost[c.fort || 0]);
    const labor = Math.round(c.pop / 1000 * 8);   // 徭役耗粮
    const avail = availGold();
    if(avail < cost || c.grain < labor){
      addMil(`${c.n} 修城未成：需 ${fmt(cost)} 金（可用 ${fmt(avail)}${avail < cost ? `，尚缺 ${fmt(cost - avail)}` : ""}）、${fmt(labor)} 石（现有 ${fmt(c.grain)} 石）`, "w");
      return false;
    }
    S.gold -= cost;
    c.fort = (c.fort || 0) + 1;
    c.grain -= labor;
    c.mood = clamp(c.mood - 2, 0, 100);
    addMil(`${c.n} 兴工，成 ${FORT_NAME[c.fort]}（守军战力 ×${K.fortMul[c.fort].toFixed(2)}）`, "g");
    return true;
  };

  /* 原 type="granary" 分支内部语句一字未改 */
  const handleGranary = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const lv = c.granary || 0;
    if(lv >= 3){ addMil(`${c.n} 仓廪已至三级，无可再扩`); return false; }
    if(c.besieged){ addMil(`${c.n} 被围，不得兴工`, "w"); return false; }
    const cost0 = K.granaryCost[lv];
    const cost = { gold: orderFinalGold(cost0.gold), grain: cost0.grain };
    const avail = availGold();
    if(avail < cost.gold || c.grain < cost.grain){
      addMil(`${c.n} 建仓未成：需 ${fmt(cost.gold)} 金（可用 ${fmt(avail)}）、${fmt(cost.grain)} 石`, "w"); return false;
    }
    S.gold -= cost.gold; c.grain -= cost.grain;
    c.granary = lv + 1;
    c.mood = clamp(c.mood - 1, 0, 100);
    addMil(`${c.n} 建仓 ${c.granary} 级：仓容 ${fmt(grainCapOf(c))} 石，每旬管理 ${fmt(K.granaryFee * c.granary)} 石`, "g");
    return true;
  };

  /* v39.68：集市建/升（0→5 级，每级 1 政令、一旬建成；被围不得兴工；同造价表，AI 也走同一公式） */
  const handleJishi = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const lv = c.jishi || 0;
    if(lv >= (K.jishiMax || 5)){ addMil(`${c.n} 集市已满级（${lv} 级）`, "w"); return false; }
    if(c.besieged){ addMil(`${c.n} 被围，不得兴工`, "w"); return false; }
    const cost0 = K.jishiCost[lv];
    if(!cost0) return false;
    const cost = { gold: orderFinalGold(cost0.gold), grain: cost0.grain };
    const avail = availGold();
    if(avail < cost.gold || c.grain < cost.grain){
      addMil(`${c.n} 建集市未成：需 ${fmt(cost.gold)} 金、${fmt(cost.grain)} 石（可用 ${fmt(avail)} 金、${fmt(c.grain)} 石）`, "w");
      return false;
    }
    S.gold -= cost.gold; c.grain -= cost.grain;
    c.jishi = lv + 1;
    addMil(`${c.n} 集市 ${lv} → ${c.jishi} 级（基础产金 ${fmt(K.jishiBase[c.jishi])} 金/旬，每旬按可控商路折算）`, "g");
    return true;
  };

  /* v39.69：酒馆建/升（0→5 级，同集市造价表、1 政令一旬建成；被围不得兴工；AI 同账同规则） */
  const handleJiuguan = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const lv = c.jiuguan || 0;
    if(lv >= (K.jiuguanMax || 5)){ addMil(`${c.n} 酒馆已满级（${lv} 级）`, "w"); return false; }
    if(c.besieged){ addMil(`${c.n} 被围，不得兴工`, "w"); return false; }
    const cost0 = K.jishiCost[lv];
    if(!cost0) return false;
    const cost = { gold: orderFinalGold(cost0.gold), grain: cost0.grain };
    const avail = availGold();
    if(avail < cost.gold || c.grain < cost.grain){
      addMil(`${c.n} 建酒馆未成：需 ${fmt(cost.gold)} 金、${fmt(cost.grain)} 石（可用 ${fmt(avail)} 金、${fmt(c.grain)} 石）`, "w");
      return false;
    }
    S.gold -= cost.gold; c.grain -= cost.grain;
    c.jiuguan = lv + 1;
    addMil(`${c.n} 酒馆 ${lv} → ${c.jiuguan} 级（每旬可遇人 1 次，甲乙丙丁四档全人才池）`, "g");
    return true;
  };

  /* v39.70：私塾建/升（0→5 级，同集市/酒馆造价表、1 政令一旬建成；被围不得兴工；AI 同账同规则） */
  const handleSishu = (o) => {
    const c = cityOf(o.city); if(!c || c.owner !== S.fac) return false;
    const lv = c.sishu || 0;
    if(lv >= (K.sishuMax || 5)){ addMil(`${c.n} 私塾已满级（${lv} 级）`, "w"); return false; }
    if(c.besieged){ addMil(`${c.n} 被围，不得兴工`, "w"); return false; }
    const cost0 = K.jishiCost[lv];
    if(!cost0) return false;
    const cost = { gold: orderFinalGold(cost0.gold), grain: cost0.grain };
    const avail = availGold();
    if(avail < cost.gold || c.grain < cost.grain){
      addMil(`${c.n} 建私塾未成：需 ${fmt(cost.gold)} 金、${fmt(cost.grain)} 石（可用 ${fmt(avail)} 金、${fmt(c.grain)} 石）`, "w");
      return false;
    }
    S.gold -= cost.gold; c.grain -= cost.grain;
    c.sishu = lv + 1;
    addMil(`${c.n} 私塾 ${lv} → ${c.sishu} 级（治安段基础项 ×${(1 + (K.sishuGrow || 0.1) * c.sishu).toFixed(1)}）`, "g");
    return true;
  };

  /* v39.74 第三批次 3B：清剿流寇（1 政令；成功/失败同一门槛；移除按 id 过滤） */
  const handleSubdue = (o) => {
    const c = cityOf(o.city);
    if(!c || c.owner !== S.fac) return false;
    if(!Array.isArray(S.bandits)) return false;
    const b = S.bandits.find(x => x && x.city === c.n && x.left > 0);
    if(!b) return false;
    const mine = c.troops * moodMul(c);
    const need = b.strength * K.bandit.need;
    if(mine >= need){
      const loss = Math.round(b.strength * K.bandit.loseWinMul);
      armMixSetTotal(c, Math.max(0, c.troops - loss));
      c.pub = clamp(c.pub + K.bandit.pubWin, 0, 100);
      c.mood = clamp(c.mood + K.bandit.moodWin, 0, 100);
      S.bandits = S.bandits.filter(x => x.id !== b.id);
      addMil(`${c.n} 清剿流寇：损兵 ${fmt(loss)}，治安 +${K.bandit.pubWin}`, "g");
      if(typeof drawBandits === "function") drawBandits();
      return true;
    }
    const loss = Math.round(c.troops * K.bandit.loseFailPct);
    armMixSetTotal(c, Math.max(0, c.troops - loss));
    c.pub = clamp(c.pub - K.bandit.pubFail, 0, 100);
    addMil(`${c.n} 清剿失利：损兵 ${fmt(loss)}，治安 −${K.bandit.pubFail}`, "w");
    return true;
  };

  /* v39.77 第四批次④：征剿蛮族（1 政令；沿用战力比公式：驻军×民心档 ≥ strength×K.tribe.need 即成功，否则失败损兵 25%） */
  const handleSubjugate = (o) => {
    const c = cityOf(o.city);
    if(!c || c.owner !== S.fac) return false;
    const t = (typeof tribeResolveForOrder === "function") ? tribeResolveForOrder(o) : null;
    if(!t || t.host !== c.n || t.state !== "hostile") return false;
    const mine = c.troops * moodMul(c);
    const need = t.strength * K.tribe.need;
    if(mine >= need){
      const loss = Math.round(t.strength * K.tribe.subjugateLossPct);
      const gain = clamp(Math.round(t.strength * K.tribe.subjugateGoldPer), K.tribe.subjugateGoldMin, K.tribe.subjugateGoldMax);
      armMixSetTotal(c, Math.max(0, c.troops - loss));
      S.gold += gain;
      c.pub = clamp(c.pub + K.tribe.subjugateWinPub, 0, 100);
      c.mood = clamp(c.mood + K.tribe.subjugateWinMood, 0, 100);
      t.state = "dead";
      t.until = S.xun;
      const msg = `征剿${t.n}：损兵 ${fmt(loss)}，缴获 ${fmt(gain)} 金，${t.n}灭`;
      addMil(msg, "g");
      addLog(msg, "g");
      if(typeof drawTribeIcons === "function") drawTribeIcons();
      return true;
    }
    const loss = Math.round(c.troops * K.tribe.subjugateFailLossPct);
    armMixSetTotal(c, Math.max(0, c.troops - loss));
    c.pub = clamp(c.pub - K.tribe.subjugateFailPub, 0, 100);
    t.nextRaid = Math.min(isFinite(t.nextRaid) ? t.nextRaid : (S.xun + K.tribe.subjugateFailRaid), S.xun + K.tribe.subjugateFailRaid);
    const msg = `征剿${t.n}失利：损兵 ${fmt(loss)}，${t.n}仍敌对，治安 −${K.tribe.subjugateFailPub}`;
    addMil(msg, "w");
    addLog(msg, "w");
    if(typeof drawTribeIcons === "function") drawTribeIcons();
    return true;
  };

  /* 注册/查询/分发四方法（闭包内箭头函数定义，避免占用任何行首 function 名） */
  const register = (type, handler, meta) => {
    if(typeof type !== "string" || type === "") return false;
    if(typeof handler !== "function") return false;
    if(regMap.has(type)) return false;
    regMap.set(type, handler);
    regMeta.set(type, meta || {});
    regOrder.push(type);
    return true;
  };
  const has = (type) => { return regMap.has(type); };
  const run = (type, order) => {
    if(!regMap.has(type)) return false;
    return regMap.get(type)(order);
  };
  const list = () => { return regOrder.slice(); };

  /* 内置 19 个命令类型集中注册（顺序固定即 list() 返回顺序；meta 标 builtin:true 供批5C 保护不可覆盖） */
  register("hire", handleHire, { builtin: true });
  register("talk", handleTalk, { builtin: true });
  register("camp", handleCamp, { builtin: true });
  register("chase", handleChase, { builtin: true });
  register("search", handleSearch, { builtin: true });
  register("tax", handleTax, { builtin: true });
  register("relief", handleRelief, { builtin: true });
  register("suppress", handleSuppress, { builtin: true });
  register("train", handleTrain, { builtin: true });
  register("barracks", handleBarracks, { builtin: true });
  register("recruit", handleRecruit, { builtin: true });
  register("gather", handleGather, { builtin: true });
  register("conscript", handleConscript, { builtin: true });
  register("move", handleMoveAttackGrain, { builtin: true });
  register("attack", handleMoveAttackGrain, { builtin: true });
  register("grain", handleMoveAttackGrain, { builtin: true });
  register("hold", handleHold, { builtin: true });
  register("fort", handleFort, { builtin: true });
  register("granary", handleGranary, { builtin: true });

  /* v39.68：新增集市命令，不覆盖内置 19 键 */
  register("jishi", handleJishi, { builtin: false });
  /* v39.69：新增酒馆命令，不覆盖内置 19 键与第 20 键 jishi */
  register("jiuguan", handleJiuguan, { builtin: false });
  /* v39.70：新增私塾命令，不覆盖内置 19 键与前 20/21 键 jishi/jiuguan */
  register("sishu", handleSishu, { builtin: false });
  /* v39.74：新增清剿流寇命令（第 23 键，不覆盖前 22 键） */
  register("subdue", handleSubdue, { builtin: true });
  /* v39.77：新增征剿蛮族命令（第 24 键，不覆盖前 23 键） */
  register("subjugate", handleSubjugate, { builtin: false });

  return { register, has, run, list };
})();
function runOrder(o){ return OrderRegistry.run(o.type, o); }
