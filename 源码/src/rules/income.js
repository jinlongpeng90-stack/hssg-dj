function jishiLinksOf(c){
  return ROADS.filter(r => r[0] === c.n || r[1] === c.n).map(r => {
    const other = r[0] === c.n ? r[1] : r[0];
    const oc = cityOf(other);
    return { n: other, t: r[2], li: r[3], ctrl: !!(oc && c.owner && oc.owner === c.owner), own: oc ? facName(oc.owner) : "无主" };
  }).sort((a, b) => a.li - b.li);
}
function jishiIncomeOf(c){
  const lv = Math.max(0, Math.min(K.jishiMax || 5, c.jishi || 0));
  const base = K.jishiBase[lv] || 0;
  if(!base) return 0;
  const links = jishiLinksOf(c);
  const N = links.length;
  if(!N) return 0;
  const M = links.filter(x => x.ctrl).length;
  if(c.riot > 0) return 0;
  return base * (M / N) * (c.besieged ? K.jishiBesiegeMul : 1);
}

function incomeOf(c){
  const p = effPop(c) / 1000;
  const rate = c.rate === "轻" ? 0.6 : c.rate === "重" ? 1.6 : 1.0;
  /* v14：逋逃之城田租八折；役率高/低对钱粮有三成上下浮动 */
  const fugMul = c.fug > 0 ? 0.8 : 1;
  const corvMul = c.corv >= K.corvHigh ? K.corvIncomeHigh : c.corv <= K.corvLow ? K.corvIncomeLow : 1;
  /* v33：民变之城，田下不了、市也关了，两笔收入全断 */
  const riotMul = c.riot > 0 ? 0 : 1;
  /* v35：驻将政治加成，只加田租，不加市税（市是商人跑的，不认官威） */
  const genMul = polGenMul(c);
  /* v39.73 灾 B：只影响粮食收入，金/支出不动；until 过期自动回 1.00 */
  const d = (typeof S !== "undefined" && c.dis && c.dis.until >= S.xun) ? c.dis.grainMul : 1;
  const grain = p * K.rent * rate * fugMul * corvMul * riotMul * genMul * d;
  const gold  = p * K.fee * rate * fugMul * corvMul * riotMul;
  const use = c.troops / 1000 * (K.upkeepGrain + 0);
  const goldUse = c.troops / 1000 * K.upkeepGold;
  return { grain, gold, use, goldUse, net: grain - use, gnet: gold - goldUse };
}
