/* 双产物构建：数据只有一份，两个引擎各取所需。
   _data_src.txt + _engine_2d_src.txt → 益州割据_地理版.html   （2D 主线）
   _data_src.txt + _engine_3d_src.txt → 益州割据_3D.html      （3D 独立产物，引擎还没写时自动跳过）
   引擎里形如 __DATA__ / __ROADS__ / __GATES__ / __TERR__ / __GENS__ 的注释占位，会被同名的数据段顶掉，
   段内文字原样填进去（一个字符都不改），所以 2D 产物字节数不变。 */
/* 用法：
     node _build.js                 三份全构建（默认，行为与从前完全一致，_c.js 照旧生成）
     node _build.js --only=2d       只重写 益州割据_地理版.html
     node _build.js --only=25d      只重写 益州割据_2.5D试验.html
     node _build.js --only=3d       只重写 益州割据_3D.html
     node _build.js --only=2d,3d    逗号组合
   带 --only 时，未指定的产物一个字节都不写、连 mtime 都不碰；拼错一律报错退出，不静默当全构建。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex').slice(0, 8);
const dir = __dirname;   // 跟着脚本走，Windows 与云主机通用

/* ---------- --only= 解析（派活 1223-0742）---------- */
const VALID = { '2d': '2D', '25d': '2.5D', '3d': '3D' };
const LABEL = { '2D': '2d', '2.5D': '25d', '3D': '3d' };
let ONLY = null;
const argOnly = process.argv.slice(2).find(a => a === '--only' || a.startsWith('--only='));
if (argOnly !== undefined) {
  const raw = argOnly.includes('=') ? argOnly.slice(argOnly.indexOf('=') + 1) : '';
  if (!raw.trim()) {
    console.error('✘ --only= 后面要跟 2d / 25d / 3d（可逗号组合，如 --only=2d,3d）');
    process.exit(1);
  }
  const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
  const bad = parts.filter(p => !VALID[p]);
  if (bad.length) {
    console.error('✘ --only= 不认识「' + bad.join(',') + '」。只接受 2d / 25d / 3d，必须小写：' +
      'Eg. --only=2d  --only=25d  --only=3d  --only=2d,3d');
    process.exit(1);
  }
  ONLY = new Set(parts);
  const hit = Object.keys(VALID).filter(k => ONLY.has(k)).map(k => VALID[k]);
  const miss = Object.keys(VALID).filter(k => !ONLY.has(k)).map(k => VALID[k]);
  console.log('本次只构建了 ' + hit.join(' / ') + (miss.length ? '；未触碰 ' + miss.join(' / ') + '（字节与 mtime 均不变）' : ''));
}
const want = tag => !ONLY || ONLY.has(LABEL[tag]);

const dataFile = path.join(dir, '_data_src.txt');
const MARK = /^\/\*__(DATA|ROADS|GATES|TERR|GENS|ENGINE3D)__\*\/$/;
const ORDER = ['DATA', 'ROADS', 'GATES', 'TERR', 'GENS', 'ENGINE3D'];

/* ---------- 读数据源：按标记切成段，段内文字原样不动 ---------- */
function loadSections(file) {
  if (!fs.existsSync(file)) { console.error('数据源缺失', file); process.exit(1); }
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const sec = {}; let cur = null;
  for (const line of lines) {
    const m = line.replace(/\r$/, '').match(MARK);
    if (m) { cur = m[1]; sec[cur] = []; continue; }
    if (cur) sec[cur].push(line);          // 行尾 \r 保留，CRLF 段才能原样拼回
  }
  for (const k of Object.keys(sec)) {
    while (sec[k].length && sec[k][sec[k].length - 1].replace(/\r$/, '') === '') sec[k].pop();
    sec[k] = sec[k].join('\n');
  }
  const miss = ORDER.filter(k => k !== 'ENGINE3D' && sec[k] === undefined);   // ENGINE3D 由 3D 引擎现切，数据源里没有
  if (miss.length) { console.error('数据源缺段:', miss.join(' ')); process.exit(1); }
  return sec;
}

/* ---------- 拼一个产物 ---------- */
function build(sec, engFile, outFile, tag, header, srcOverride) {
  if (!fs.existsSync(engFile)) { console.log('[' + tag + '] 引擎还没写，跳过：', path.basename(engFile)); return null; }
  // 批5A-A1：2D 传入已展开 src/ 模块的源码文本（25D/3D 不传此参数，照旧读各自引擎原文件）
  let html = (srcOverride !== undefined) ? srcOverride : fs.readFileSync(engFile, 'utf8');
  const used = [];
  for (const k of ORDER) {
    const ph = '/*__' + k + '__*/';
    if (!html.includes(ph)) continue;      // 引擎没要这一段就不填（比如 3D 暂时不要武将库）
    html = html.replace(ph, sec[k]);
    used.push(k);
  }
  /* 阶段 2（分层接口地图 v2 §3.2）：DEM25D 抽独立数据文件，仅当引擎含该占位才读 */
  if (html.includes('/*__DEM25D__*/')) {
    const demFile = path.join(dir, '_data_dem25d_src.txt');
    if (!fs.existsSync(demFile)) { console.error('[' + tag + '] DEM25D 数据缺失:', path.basename(demFile)); process.exit(1); }
    const demTxt = fs.readFileSync(demFile, 'utf8');
    if (!demTxt || !demTxt.startsWith('const DEM25D = {') || !demTxt.endsWith('};')) {
      console.error('[' + tag + '] DEM25D 数据格式不对（须以 const DEM25D = { 开头、以 }; 结尾，且非空）:', path.basename(demFile)); process.exit(1);
    }
    html = html.replace('/*__DEM25D__*/', () => demTxt);   // 函数型替换，防 $ 转义
    used.push('DEM25D');
  }
  /* v39.66 批5E：300m 高精度 DEM 抽独立数据文件（_data_dem300_src.txt），仅当引擎含 DEM300 占位才读；
     只走 2D 构建路径（25d/3D 引擎没有 DEM300 占位符，自动跳过、行为不变）。 */
  if (html.includes('/*__DEM300__*/')) {
    const demFile300 = path.join(dir, '_data_dem300_src.txt');
    if (!fs.existsSync(demFile300)) { console.error('[' + tag + '] DEM300 数据缺失:', path.basename(demFile300)); process.exit(1); }
    const demTxt300 = fs.readFileSync(demFile300, 'utf8');
    if (!demTxt300 || !demTxt300.startsWith('const DEM300_SOFT_DATA = {') || !demTxt300.endsWith('};')) {
      console.error('[' + tag + '] DEM300 数据格式不对（须以 const DEM300_SOFT_DATA = { 开头、以 }; 结尾，且非空）:', path.basename(demFile300)); process.exit(1);
    }
    html = html.replace('/*__DEM300__*/', () => demTxt300);   // 函数型替换，防 $ 转义
    used.push('DEM300');
  }
  const left = (html.match(/\/\*__(?:DATA|ROADS|GATES|TERR|GENS|DEM25D|DEM300)__\*\//g) || []);
  if (left.length) { console.error('[' + tag + '] 还有占位没填:', left.join(' ')); process.exit(1); }
  if (header) {                       // 头注释插在 <!DOCTYPE html> 之后，CRLF 跟着产物走
    const dt = '<!DOCTYPE html>';
    html = html.startsWith(dt) ? dt + '\r\n' + header + html.slice(dt.length) : header + '\r\n' + html;
  }
  const before = fs.existsSync(outFile) ? fs.statSync(outFile).size : -1;
  const tmpOut = outFile + '.tmp_build_' + process.pid;
  fs.writeFileSync(tmpOut, html, 'utf8');
  fs.renameSync(tmpOut, outFile);
  const after = fs.statSync(outFile).size;
  console.log('[' + tag + '] 填了', used.join('+') || '（无）');
  console.log('[' + tag + '] 写出', path.basename(outFile), after, '字节' +
    (before < 0 ? '（新建）' : '（原 ' + before + '，差 ' + (after - before) + '）'));
  return html;
}

/* ---------- ISO 段标记硬检查（豆姐 1223-12:1x 派活）----------
   2D 引擎里 B 的段内 335 行全在一对标记之间。若有人手滑删了结束标记，
   build 会把整段当普通代码原样拼进产物 —— 不报错、能跑、看着正常，但段纪律已经破了，
   下一次谁再往里写就没人知道边界在哪。所以三条都当硬门，任一不满足直接退出、一个 html 都不产。 */
function checkIsoSection(src, who) {
  const lines = src.split('\n');
  const S = '/* === ISO 段开始', E = '/* === ISO 段结束';
  let nS = 0, nE = 0, lS = 0, lE = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].replace(/\r$/, '');          // 源文可能 CRLF，比对前去掉 \r
    if (t.includes(S)) { nS++; if (!lS) lS = i + 1; }
    if (t.includes(E)) { nE++; if (!lE) lE = i + 1; }
  }
  const at = (n, l) => n + ' 次' + (l ? '，首次在第 ' + l + ' 行' : '');
  const detail = '开始 ' + at(nS, lS) + '；结束 ' + at(nE, lE);
  if (nS !== 1 || nE !== 1) {
    console.error('[ISO 段标记] ' + who + '：' + detail + ' —— 必须各恰好 1 次。拒绝构建。');
    console.error('  标记不成对时整段会被当普通代码拼进产物：不报错、能跑、看着正常，但段纪律静默失效。');
    process.exit(1);
  }
  if (!(lS < lE)) {
    console.error('[ISO 段标记] ' + who + '：' + detail + ' —— 开始标记必须在结束标记之前。拒绝构建。');
    console.error('  顺序反了等于把段外代码划进段内，两边都会越界。');
    process.exit(1);
  }
  console.log('[ISO 段标记] ' + who + '：' + detail + ' ✔ 段内 ' + (lE - lS - 1) + ' 行');
  return { start: lS, end: lE, span: lE - lS - 1 };
}

const sec = loadSections(dataFile);

/* --- 4-5a：3D 段内联进 2D 产物（A 已在 3D 源码里加 s3d- 前缀，这里零 replace）---
   豆姐 08:22 批复：iframe 不批（iframe 里 DATA 是构建时快照，玩家围十旬城破了切过去还看开局）。
   走同页双叠：3D 的 style/DOM/js 原样进 2D 页面，数据共享 2D 已有的同一份全局 DATA/ROADS/GATES/TERR。
   防撞名靠 A 源码里的 s3d- 前缀 + body.s3d-body（嵌入时那份 body 不存在，自然不生效）。 */
const eng3d = path.join(dir, '_engine_3d_src.txt');
let SRC3D = null;
if (fs.existsSync(eng3d)) {
  const src = fs.readFileSync(eng3d, 'utf8');
  const st = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
  const bodyDom = (src.match(/<body[^>]*>([\s\S]*?)(?=<script>)/) || ['', ''])[1];   // A 改成了 <body class="s3d-body">
  const js = (src.match(/<script>([\s\S]*?)<\/script>/) || ['', ''])[1]
    .replace(/\/\*__(DATA|ROADS|GATES|TERR)__\*\//g, '');   // 数据用 2D 已有的，不重复内联
  SRC3D = { st, dom: bodyDom, js };
  /* 拼前检查①：3D 引擎里若有 on…= 内联事件，IIFE 包裹后会失效（作用域里找不到那个函数）。
     只报警不改，改法是让 A 换成 addEventListener。 */
  const onEv = (SRC3D.dom + SRC3D.js).match(/\son(click|change|input|load|error|submit|focus|blur|wheel|key[a-z]*|mouse[a-z]*|touch[a-z]*|drag[a-z]*|dblclick|contextmenu)\s*=/gi) || [];
  if (onEv.length) {
    console.error('[3D 内联事件] 3D 引擎里有 ' + onEv.length + ' 处 on…= 内联事件（' +
      [...new Set(onEv.map(x => x.trim()))].join('、') + '）。**IIFE 包裹后这些内联事件会失效**（函数在函数作用域里，全局找不到）——请让 A 改 addEventListener。');
  }
  /* 拼前检查②：抽段断言。A 把 body 改成了 <body class="s3d-body">，写死 /<body>/ 会抽出空串，
     产物里就是 <div id="pane3d"></div>，切 3D 报 getContext of null。这个坑踩过一次，这里钉住。 */
  if (!SRC3D.dom.trim()) {
    console.error('[3D 抽段] 从 3D 引擎抽出的 <body> 段是空的（body 标签可能带属性了）——拒绝拼出空 pane3d');
    process.exit(1);
  }
  if (!/id="s3d-map"/.test(SRC3D.dom)) {
    console.error('[3D 抽段] 抽出的 DOM 里没有 id="s3d-map"（canvas 没进来）——拒绝拼出无画布的 pane3d');
    process.exit(1);
  }
}
/* 3D 语法闸：默认开启，没有开关。写坏 3D 不许连累主线，但也不许静默降级。 */
let skip3d = '';
if (SRC3D) { try { new Function(SRC3D.js); } catch (e) { skip3d = e.message; } }
if (skip3d) {
  console.error('[3D 跳过] 3D 引擎语法错，本次不拼进 2D 产物：' + skip3d);
  sec.ENGINE3D = '<!-- 3D 段因语法错被跳过：' + skip3d.replace(/-->/g, '>') + ' -->';
} else if (!SRC3D) {
  sec.ENGINE3D = '';
} else {
  sec.ENGINE3D = [
    /* v39.25：pane3d 不再写死 inset:0 —— 打开时由 __s3dSet 把 top 设成顶栏实际高度，
       顶栏那个「3D」按钮才真实露出来能点到（老板 2A 的硬要求）。 */
    '<style>#pane3d{position:fixed;left:0;right:0;bottom:0;top:0;z-index:9999;background:#14120f;visibility:hidden}' +
    '#pane3d.on{visibility:visible}' +
    '#btn3d.on{background:#3d372a;border-color:#c9b070;color:#f0e2bd}' +
    /* 返回按钮在 pane 内部：pane 是全屏覆盖层（z-index 9999），2D 顶栏被它盖住，点不到，必须自带出口 */
    '#pane3d .p3back{position:fixed;top:10px;right:12px;z-index:2;background:#2b261d;color:#e8dcc0;' +
    'border:1px solid #5c5742;border-radius:4px;padding:5px 11px;font:13px/1.2 "Microsoft YaHei",sans-serif;' +
    'cursor:pointer}#pane3d .p3back:hover{background:#3d372a;border-color:#8a7f5e}' +
    '@media (max-width:560px){#pane3d .p3back{font-size:12px;padding:4px 9px}}' +
    /* v39.28 3B：3D 开着时所有 .dlg 弹窗与军务台 #warPanel 抬到 10000，压过 #pane3d(9999)。
       用 body.in3d 统一开关，三处出口（出征/调兵/弹窗）与军务台一视同仁；关 3D 摘掉类，2D 层叠完全复原。 */
    'body.in3d .dlg,body.in3d #warPanel{z-index:10000}</style>',
    '<div id="pane3d">' + SRC3D.dom +
      '<button class="p3back" id="pane3d-back" type="button">← 返回 2D</button></div>',
    '<style>' + SRC3D.st + '</style>',
    /* 3D 的 js 用 IIFE 包起来：两边有 4 个同名顶层声明（QS/drawGates/drawTowns/view），
       同页 classic script 共享全局词法环境，不包就会 Uncaught SyntaxError 整段不执行。
       包起来后 3D 的所有顶层声明变成函数局部，与 2D 零冲突；A 的源码一个字没改。 */
    '<script>(function(){' + SRC3D.js + '})();<\/script>',
    /* 切 3D 的唯一入口（豆姐 0955 批复第四节）。显隐与停帧必须成对：
       进入 = 先显再排帧；退出 = 先停帧再藏。反过来「先藏再停帧」时 pane 已 hidden，
       __setActive → resize() 量到 0 尺寸，自恢复的取景会算错。 */
    /* v39.27 ①：把「顶栏现量 → pane / HUD / 浮动关闭钮」收进 __s3dLayout，并在 resize 里按一帧防抖重算。
       原写法只在 __s3dSet(on) 那一刻量一次顶栏：768→390 开着 3D 缩窗口时顶栏会折行变高，
       pane 仍停在旧高度，A 的窄屏验收实测压出 -120.16px 重叠。rAF 保证在折行重排之后再读 offsetHeight。
       v39.27 ②：.p3back 原固定 top:10px 会压住顶栏副标题 → 改到「顶栏高 + 14」、right:12px，
       与左上 HUD 同排左右呼应；不压顶栏任何文字，也不碰 HUD。顶栏高现量，不写死 82px。 */
    '<script>window.__s3dTick=0;window.__s3dRaf=0;' +
    'window.__s3dLayout=function(){var p=document.getElementById("pane3d");if(!p)return 0;' +
    'var hd=document.querySelector("header"),hh=(hd?hd.offsetHeight:0);p.style.top=hh+"px";' +
    'var hu=document.querySelector(".s3d-hud");if(hu)hu.style.top=(hh+14)+"px";' +
    'var pb=document.getElementById("pane3d-back");if(pb)pb.style.top=(hh+14)+"px";' +
    'var bk=document.getElementById("pane3d-back");if(bk)bk.textContent=(window.innerWidth<560)?"\u2190 \u5173\u95ed 3D":"\u2190 \u5173\u95ed 3D\uff08\u6216\u70b9\u9876\u680f 3D\uff09";' +
    'return hh;};' +
    'window.__s3dRaw=function(on){var p=document.getElementById("pane3d");if(!p)return null;' +
    'if(on){if(!p.classList.contains("on")){p.classList.add("on");document.body.classList.add("in3d");window.__s3dLayout();' +
    'if(window.__setActive)window.__setActive(true);}else{window.__s3dLayout();}}' +
    'else{if(p.classList.contains("on")){if(window.__setActive)window.__setActive(false);p.classList.remove("on");' +
    'document.body.classList.remove("in3d");p.style.top="0px";' +
    'var hu2=document.querySelector(".s3d-hud");if(hu2)hu2.style.top="14px";' +
    'var pb2=document.getElementById("pane3d-back");if(pb2)pb2.style.top="10px";}else{p.classList.remove("on");document.body.classList.remove("in3d");}}' +
    'if(typeof window.syncViewModeUI==="function")window.syncViewModeUI();' +
    'return{on:!!on,active:window.__active,raf:window.__rafCount,sched:window.__rafSched,skip:window.__drawSkip,tick:window.__s3dTick};};' +
    'window.__s3dSet=function(on){var cur=(typeof window.getActiveMode==="function")?window.getActiveMode():"";' +
    'if(on){if(cur!=="3d"&&typeof window.setViewMode==="function")window.setViewMode("3d");else window.__s3dRaw(true);}' +
    'else{if(cur==="3d"&&typeof window.setViewMode==="function")window.setViewMode("2d");else window.__s3dRaw(false);}' +
    'return window.__s3dRaw(!!on);};' +
    'window.addEventListener("resize",function(){var p=document.getElementById("pane3d");' +
    'if(!p||!p.classList.contains("on"))return;if(window.__s3dRaf)return;' +
    'window.__s3dRaf=requestAnimationFrame(function(){window.__s3dRaf=0;window.__s3dTick++;window.__s3dLayout();});} );' +
    /* 2D 那个按钮（默认 display:none）由这里点亮并绑定：只有 3D 段在场时按钮才存在。
       这样 2D 引擎零 JS、不认识 3D，node:vm 自检桩（没有 addEventListener）也不会被炸。 */
    'var b3=document.getElementById("btn3d");' +
    'if(b3){b3.style.display="";b3.title="打开 / 关闭 3D 地形视图";' +
    'b3.addEventListener("click",function(){var pp=document.getElementById("pane3d");' +
    'if(typeof window.setViewMode==="function")window.setViewMode("3d");else window.__s3dSet(!(pp&&pp.classList.contains("on")));});}' +
    'var bk=document.getElementById("pane3d-back");' +
    'if(bk){bk.textContent="← 关闭 3D（或点顶栏 3D）";' +
    'bk.addEventListener("click",function(){if(typeof window.setViewMode==="function")window.setViewMode("2d");else window.__s3dSet(false);});}<\/script>'
  ].join('\n');
}
console.log('[3D 段] ' + (skip3d ? '已跳过（语法错）' : SRC3D ? '已内联（s3d- 前缀隔离，数据共享）' : '无 3D 引擎'));

console.log('数据源', path.basename(dataFile), '字节', fs.statSync(dataFile).size);

/* ---------- 防分叉：_terr.txt / _gens.txt 现在只是存档，改了也不生效，不一致就喊一声 ---------- */
function driftCheck(key, file) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) return;
  if (fs.readFileSync(p, 'utf8').trim() === sec[key]) return;
  console.warn('⚠ ' + file + ' 和 _data_src.txt 的 ' + key + ' 段对不上。构建用的是 _data_src.txt，' + file + ' 已不参与构建——要改数据请改 _data_src.txt。');
}
driftCheck('TERR', '_terr.txt');
driftCheck('GENS', '_gens.txt');

/* 2D 主线 —— 产物名固定，不许改成别的名字 */
if (want('2D')) {
/* 批5A-A1：2D 物理模块拼装硬门 —— 在任何 __DATA__/__DEM25D__ 替换之前先校验并展开 src/ 模块；不过则报错退出，不落地 HTML */
  const modGuard = require('./_check_modules.js');
  let modVerifyRes = null;
  try {
    modVerifyRes = modGuard.verify({ dir: dir, verbose: true });
  } catch (e) {
    console.error('[2D 模块护栏] 校验未通过，拒绝构建：' + (e && e.message || e));
    process.exit(1);
  }
  const eng2dTxt = modVerifyRes.expandedSrc;
  const eng3dTxt = fs.existsSync(path.join(dir, '_engine_3d_src.txt')) ? fs.readFileSync(path.join(dir, '_engine_3d_src.txt'), 'utf8') : '';
  /* 拼之前先验段标记（放在 build() 之前：build 会写文件，验不过就一个字节都不许落地） */
  checkIsoSection(eng2dTxt, '2D 引擎');
  const head2d = '<!-- build | 2D引擎 md5:' + md5(eng2dTxt) + ' ' + Buffer.byteLength(eng2dTxt) + 'B | ' +
    '3D引擎 md5:' + (eng3dTxt ? md5(eng3dTxt) + ' ' + Buffer.byteLength(eng3dTxt) + 'B' : '（无）') + ' | ' +
    '数据 md5:' + md5(fs.readFileSync(dataFile, 'utf8')) + ' | ' + new Date().toISOString().slice(0, 19) + 'Z' + ' -->';
  const html2d = build(sec, path.join(dir, '_engine_2d_src.txt'), path.join(dir, '益州割据_地理版.html'), '2D', head2d, eng2dTxt);
  if (html2d) {
    /* 批5A-A1：拼成最终 HTML 后自动执行模块复核，不过则报错退出 */
    try {
      modGuard.verifyProductHtml(html2d, { dir: dir, verbose: true });
    } catch (e) {
      console.error('[2D 模块护栏·拼后复核] 未通过：' + (e && e.message || e));
      process.exit(1);
    }
    const m = html2d.match(/<script>([\s\S]*?)<\/script>/);   // 非贪婪：只抽第一个（2D 主脚本），别把 3D 段吞进来
    if (!m) { console.error('script block not found'); process.exit(1); }
    fs.writeFileSync(path.join(dir, '_c.js'), m[1], 'utf8');
    console.log('[2D] 抽出 _c.js', m[1].length, '字符');
    /* 探针剥离检查：我的测试探针（RAFCHK / SWCH / __snap 这些）只能留在副本里，
       一旦被打进现役产物就报错——测试代码进产物比不留痕更糟（玩家会看到控制台在刷）。 */
    /* v39.66：300m DEM 的 base64 压缩串是随机字符，实测偶发撞出 "SWCH" 四字母造成误报；
       探针检查先剔除 DEM300 数据常量块再扫正文，其余强度不变（纯 base64 数据块里不可能藏 JS 探针）。 */
    let probeScope = html2d;
    const d300s = probeScope.indexOf('const DEM300_SOFT_DATA = {');
    if (d300s >= 0) {
      const d300e = probeScope.indexOf('\n};', d300s);
      if (d300e > d300s) probeScope = probeScope.slice(0, d300s) + probeScope.slice(d300e + 3);
    }
    const probeHit = ['RAFCHK', 'SWCH', '__snap', '__buildProbe'].filter(k => probeScope.includes(k));
    if (probeHit.length) {
      console.error('[探针残留] 2D 产物里出现测试探针标记：' + probeHit.join('、') + '——测试只能在 /tmp 副本上做，现役产物必须干净');
      process.exit(1);
    }
  }
} else console.log('[2D] 不在 --only 内，跳过（产物与 _c.js 都没碰）');

/* 2.5D 试验分支 —— 数据还是同一份，只把引擎换成带倾斜/等高线板的那份 */
if (want('2.5D')) build(sec, path.join(dir, '_engine_iso_src.txt'), path.join(dir, '益州割据_2.5D试验.html'), '2.5D');
else console.log('[2.5D] 不在 --only 内，跳过（产物没碰）');

/* 3D 独立产物 —— 单独文件名，绝不写进 2D 那个文件 */
if (want('3D')) build(sec, path.join(dir, '_engine_3d_src.txt'), path.join(dir, '益州割据_3D.html'), '3D');
else console.log('[3D] 不在 --only 内，跳过（产物没碰）');

if (ONLY) {
  const hit = Object.keys(VALID).filter(k => ONLY.has(k)).map(k => VALID[k]).join(' / ');
  console.log('完事（本次只构建了 ' + hit + '）。' + (want('2D') ? ' 记得 node --check _c.js' : ''));
} else {
  console.log('完事。记得 node --check _c.js');
}

/* ---------- 「3D 落后」检查（批复 0822 第五节）：只看不建，绝不自动重建别人的产物 ----------
   2D 产物从今天起依赖两个引擎。A 改完 3D 若不跑 --only=2d,3d，2D 里嵌的就是旧 3D，而截图看不出来
   （默认不显示）。所以每次跑构建都顺手比一次 mtime，旧了就喊。本次要建 2D 就不用查（马上就是新的）。 */
if (!want('2D')) {
  const f2d = path.join(dir, '益州割据_地理版.html'), f3e = path.join(dir, '_engine_3d_src.txt');
  if (fs.existsSync(f2d) && fs.existsSync(f3e)) {
    const t2 = fs.statSync(f2d).mtimeMs, t3 = fs.statSync(f3e).mtimeMs;
    if (t3 > t2) {
      const hm = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()); };
      console.error('[3D 落后] 2D 产物里嵌的 3D 是旧的（引擎 ' + hm(t3) + ' > 产物 ' + hm(t2) + '），请重跑 --only=2d,3d');
    }
  }
}
