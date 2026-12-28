function pubDeltaOf(c){
  const gt = K.guardGate[c.guard || 0] || K.guardGate[0];
  const gr = c.pop > 0 ? c.troops / c.pop : 0;
  const press = clamp((gr / Math.max(1e-6, gt) - 1) / (K.pubPressSpan - 1), 0, 1) * K.pubPressMax;
  const base = (c.mood - c.pub) * K.pubRate;
  const corv = c.corv >= K.corvHigh ? -K.pubCorv : (c.corv <= K.corvLow ? 1 : 0);
  const other = (c.fug > 0 ? -K.pubFug : 0) + (c.besieged ? -K.pubBesiege : 0) + (c.broken > 0 ? -K.pubBroken : 0) + (c.grain <= 0 ? -K.pubStarve : 0);
  const now = base + press + corv + other;
  return { gt, gr, press, base, corv, other, now };
}

/* v39.70：私塾治安段真实结算口径。仅 c.sishu>=1 时供 pubPhase 调用：
   基础项改为 max(0,(民心−治安)×K.pubRate) × (1 + K.sishuGrow×等级)，
   press/corv/other 原值不乘倍率；L=0 不调用本函数，仍走旧 pubDeltaOf 原式。 */
function sishuPubDeltaOf(c){
  const q = pubDeltaOf(c);
  const lv = Math.max(0, Math.min(K.sishuMax || 5, c.sishu || 0));
  if(lv < 1) return q;
  const base0 = Math.max(0, q.base);
  const base = base0 * (1 + (K.sishuGrow || 0.1) * lv);
  return { gt: q.gt, gr: q.gr, press: q.press, rawBase: q.base, sishuBase: base0, base, corv: q.corv, other: q.other, now: base + q.press + q.corv + q.other, lv };
}
