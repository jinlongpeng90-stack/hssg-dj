/* 临时探针：量板形/拉伸/软夹/县点/郡名/关隘。产出 _probe.html（基线模式产出 _probe_base.html），用 --dump-dom 读 document.title
   用法：
     node _probe_geo.js              # 量当前产物 益州割据_3D.html
     node _probe_geo.js --snap       # 构建前留快照到 3d/快照/（只动 3d/，不碰 版本/ 那个归 C）
     node _probe_geo.js --baseline   # 量 3d/快照/ 里最新一份 → 改前基线
   探针里不许改产物，也不许碰另外两份产物。 */
const fs = require("fs");
const path = require("path");
const MODE = (process.argv[2] || "").replace(/^-+/, "");
const PROD = "益州割据_3D.html";
const SNAPDIR = path.join("..", "3d", "快照");

let target = PROD, tag = "";
if(MODE === "snap"){
  fs.mkdirSync(SNAPDIR, { recursive: true });
  const buf = fs.readFileSync(PROD);
  const d = new Date(), p = n => String(n).padStart(2, "0");
  const name = "益州割据_3D_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" +
               p(d.getHours()) + p(d.getMinutes()) + "_" + buf.length + "B.html";
  fs.writeFileSync(path.join(SNAPDIR, name), buf);
  console.log("快照 " + name + "（" + buf.length + " 字节）");
  return;
}
if(MODE === "baseline"){
  if(!fs.existsSync(SNAPDIR)){ console.error("没有 " + SNAPDIR + "，先跑 --snap"); process.exit(2); }
  const list = fs.readdirSync(SNAPDIR).filter(f => /^益州割据_3D_.*\.html$/.test(f))
    .map(f => ({ f, t: fs.statSync(path.join(SNAPDIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if(!list.length){ console.error("快照目录是空的，先跑 --snap"); process.exit(2); }
  target = path.join(SNAPDIR, list[0].f);
  tag = "基线=" + list[0].f;
  console.log("基线用 " + target);
}

let h = fs.readFileSync(target, "utf8");
const probe = `
<script>
(function(){
  const out = [];
  const w = cv.clientWidth, hh = cv.clientHeight, k = view.k, st = view.st;
  out.push("canvas " + w + "x" + hh);
  out.push("st=" + st.toFixed(3) + " k=" + k.toFixed(3));
  out.push("板 " + Math.round(cacheBox.x) + "," + Math.round(cacheBox.y) + " " +
           Math.round(cacheBox.w) + "x" + Math.round(cacheBox.h));
  let L = 1e9, R = -1e9, T = 1e9, B = -1e9;
  poly.forEach(q => {
    const X = view.x + px(q[0]) * k * st, Y = view.y + outlineSurfY(q[0], q[1]) * k;
    if (X < L) L = X; if (X > R) R = X; if (Y < T) T = Y; if (Y > B) B = Y;
  });
  out.push("州界 左" + Math.round(L) + " 右" + Math.round(R) + " 上" + Math.round(T) + " 下" + Math.round(B));
  out.push("州界占画面 宽" + Math.round((R - L) / w * 100) + "% 高" + Math.round((B - T) / hh * 100) + "%");
  const bl = view.x + cacheBox.x * k * st, bt = view.y + cacheBox.y * k;
  const br = bl + cacheBox.w * k * st, bb = bt + cacheBox.h * k;
  out.push("板占画面 宽" + Math.round((br - bl) / w * 100) + "% 高" + Math.round((bb - bt) / hh * 100) + "%");
  out.push("左右案面 " + Math.round(bl) + "/" + Math.round(w - br) + "px");
  out.push("县点 全 " + TOWNS.list.length + " 画上点 " + (window.__lblN !== undefined ? townPts().length : -1) +
           " 名 " + window.__lblN);
  out.push("郡名 " + window.__junN + "/" + TERRITORY.jun.length + " 贴郡治 " + window.__junSeatN +
           " 郡界 " + window.__junSegN + " 段 " + window.__junChainN + " 条 弃断头 " + window.__junDropN);
  out.push("道路 " + window.__roadN + " 条 " + window.__roadMs + "ms ｜ 水系 " + Math.floor(window.__hydroN/100) + " 河 + " + (window.__hydroN%100) + " 湖 " + window.__hydroMs + "ms");
  out.push("势力界 " + FACS.length + " 家 画上 " + window.__facFamN + " 家 " + window.__facSegN + " 段 " + window.__facMs + "ms");
  out.push("郡名缺 " + ((window.__junLack||[]).join("/")||"-"));
  out.push("关隘 全 " + (typeof GATE_DEF !== "undefined" ? GATE_DEF.length : -1) + " 画上 " + window.__gateN + " 名 " + window.__gateLblN + " 缺名 " + (window.__gateLack || []).join("/"));
  const sx = view.x, sy = view.y;
  view.x = -1e6; view.y = -1e6; softClamp();
  const cl = view.x + cacheBox.x * k * st, ct = view.y + cacheBox.y * k;
  out.push("软夹左上 宽" + Math.round((cl + cacheBox.w * k * st) / (cacheBox.w * k * st) * 100) +
           "% 高" + Math.round((ct + cacheBox.h * k) / (cacheBox.h * k) * 100) + "%");
  view.x = 1e6; view.y = 1e6; softClamp();
  const cr = view.x + cacheBox.x * k * st, cb = view.y + cacheBox.y * k;
  out.push("软夹右下 宽" + Math.round((w - cr) / (cacheBox.w * k * st) * 100) +
           "% 高" + Math.round((hh - cb) / (cacheBox.h * k) * 100) + "%");
  view.x = sx; view.y = sy;
  out.push("铺地形成本 " + window.__buildMs + " ms（郡界 " + window.__junMs + "）");
  ${tag ? 'out.push(' + JSON.stringify(tag) + ');' : ''}
  document.title = out.join(" | ");
})();
</script>
`;
h = h.replace("</body>", probe + "</body>");
const outName = MODE === "baseline" ? "_probe_base.html" : "_probe.html";
fs.writeFileSync(outName, h);
console.log("写了 " + outName + "（读的是 " + target + "）");
