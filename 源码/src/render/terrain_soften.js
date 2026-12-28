/* RENDER_TERRAIN_SOFTEN v1 BEGIN */
/* v39.66 批5E：超细尖峰柔化山体视图（layer=render，manifest id=RENDER_TERRAIN_SOFTEN）
   画法蓝本为只读参考 peak_module.js（72,477 B）；本模块重构为「只经 TerrainDataSource 只读接口现取主线数据」：
   - 城/路/地形/底图/账本/H=300m 高程 一律每次现取，不存任何静态快照（旧参考稿里那几个快照变量名本模块一个都不用）；
   - 自己画的 WebGL 顶点缓冲/纹理/高程平滑数组都只是派生渲染缓存，记录 sourceRevision，接口版本号一变立即丢弃重建；
   - 严禁写 S / TOWNS / ROADS / TERR / K；入口统一 setTerrainViewMode('2d'|'mt25d'|'softPeak')，与按 3 的 2.5D 互斥不叠画；
   - 不新增任何 window.* 全局；给测试的只读观测点走 #softPeakStage 的 data-soft-* 属性与冻结门面方法。 */
const TerrainSoftPeak = (function(){
  "use strict";
  var MODULE_TAG = "RENDER_TERRAIN_SOFTEN";
  var FRAME_BUDGET_HW_MS = 150;         /* 硬件 GPU 单帧渲染耗时预算（毫秒）：连续 3 帧超即降档，降到底仍超则自动关闭回 2D */
  var FRAME_BUDGET_SOFT_MS = 6000;      /* 检测到 SwiftShader/llvmpipe 软件光栅时的兼容预算：软件光栅没有硬件可换档，仍按 150ms 会在无显卡云主机上每次打开即被误杀 */
  var SLOW_FRAMES_TO_DEGRADE = 3;
  var MESH_LEVELS = [
    { name: "fine",   stepSoft: 0.0085, stepStd: 0.006 },
    { name: "coarse", stepSoft: 0.014,  stepStd: 0.011 }
  ];
  /* 势力色只作画面着色用的展示调色板（与主线势力配色一致），不属于业务数据读取 */
  var OWNER_COLORS = { ci: "#9a5a92", shu: "#5b7fbf", qian: "#b98a3c", ba: "#5f9b74", yue: "#b0614a", zang: "#7d8b98", yijun: "#a8703e", yong: "#6f8a6a" };

  var mode = "2d";          /* 用户目标模式：'2d' | 'mt25d' | 'softPeak' */
  var visible = false;      /* 超细尖峰覆盖层是否正在显示 */
  var token = 0;            /* 目标模式令牌：异步解码完成时校验，防「切走又弹回」竞态 */
  var rafId = 0, zoomTimer = 0, panStart = null, frameSlowAutoClosed = false;
  var stageEl = null, glCanvas = null, ovCanvas = null, ovCtx = null, sceneCan = null, sceneCtx = null;

  var params = {
    exag: 20, pitchDeg: 48, azimDeg: 0, ridgeGain: 1.3, snowLine: 3550, snowOn: true,
    showTowns: true, showLabels: true, showRoads: true, showRivers: true, showMtnNames: true
  };
  var view3 = { x: 0, y: 0, zoom: 1 };
  var lastRV = { x: 0, y: 0, zoom: 1 };

  var gl = null, progTer = null, progWall = null, meshes = {}, wallInfo = null, colTex = null, colTexDirty = true;
  var rendererName = "", isSoftwareGL = false;
  var maskPixels = null, maskW = 0, maskH = 0, colW = 0, colH = 0;
  var boundaryPts = [], townScreen = [];
  var mvp = new Float32Array(16), viewW = 1600, viewH = 1000;

  /* 派生渲染缓存（只从接口取数生成；记录 sourceRevision，接口版本号变了就丢弃重建） */
  var sourceRevision = -1;
  var DM = null, GM = null, HS = null, HZ = null, LON_C = 0, LAT_C = 0, KM_X = 96.5, KM_Y = 110.3;
  var townCount = 0, roadCount = 0, maxObserved = 0, meshBuildMs = 0, texBuildMs = 0, smoothBuildMs = 0, decodeMsAtShow = 0;

  var meshLevelIdx = 0, diagLogged = false;
  var slowStreak = 0, lastFrameMs = 0, frameCount = 0, degradeCount = 0, autoCloseCount = 0, maxFrameMs = 0;
  function currentFrameBudget(){ return isSoftwareGL ? FRAME_BUDGET_SOFT_MS : FRAME_BUDGET_HW_MS; }

  function nowMs(){ return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now(); }
  function warn(msg){ try { if(typeof console !== "undefined" && console.warn) console.warn("[TerrainSoftPeak] " + msg); } catch(e){} }
  function info(msg){ try { if(typeof console !== "undefined" && console.info) console.info("[TerrainSoftPeak] " + msg); } catch(e){} }
  function toastSafe(msg){ try { if(typeof toast === "function") toast(msg); } catch(e){} }
  function getDS(){
    try {
      if(typeof TerrainDataSource === "undefined" || !TerrainDataSource) return null;
      if(TerrainDataSource.apiVersion !== 1) return null;
      return TerrainDataSource;
    } catch(e){ return null; }
  }
  function rawDS(){ try { return (typeof TerrainDataSource !== "undefined") ? TerrainDataSource : null; } catch(e){ return null; } }

  /* ---------------- DOM 观测点与舞台 ---------------- */
  function setStageAttr(k, v){ if(stageEl) stageEl.setAttribute(k, String(v)); }
  function setStageState(s){ setStageAttr("data-soft-state", s); }
  function refreshStatAttrs(){
    setStageAttr("data-soft-towns", townCount);
    setStageAttr("data-soft-roads", roadCount);
    setStageAttr("data-soft-rev", sourceRevision);
    setStageAttr("data-soft-mesh", MESH_LEVELS[meshLevelIdx].name);
    setStageAttr("data-soft-frame-ms", lastFrameMs.toFixed(1));
    setStageAttr("data-soft-frame-budget", isSoftwareGL ? FRAME_BUDGET_SOFT_MS : FRAME_BUDGET_HW_MS);
    setStageAttr("data-soft-renderer", rendererName);
    setStageAttr("data-soft-max-frame-ms", maxFrameMs.toFixed(1));
    setStageAttr("data-soft-frames", frameCount);
    setStageAttr("data-soft-degrade-count", degradeCount);
    setStageAttr("data-soft-autoclose-count", autoCloseCount);
    setStageAttr("data-soft-soft-towns", townScreen.length);
  }
  function updateButton(){
    try {
      if(typeof document === "undefined") return;
      var b = document.getElementById("btnSoftPeak");
      if(!b) return;
      var on = (mode === "softPeak");
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      if(typeof window !== "undefined" && typeof window.syncViewModeUI === "function") window.syncViewModeUI();
    } catch(e){}
  }

  function bindStageEvents(){
    if(!glCanvas) return;
    glCanvas.addEventListener("wheel", function(e){
      e.preventDefault(); e.stopPropagation();
      var r = glCanvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      var oldZ = view3.zoom, newZ = Math.max(0.5, Math.min(10, view3.zoom * Math.exp(-e.deltaY * 0.0014)));
      view3.x = mx - (mx - view3.x) * (newZ / oldZ);
      view3.y = my - (my - view3.y) * (newZ / oldZ);
      view3.zoom = newZ;
      fastBlit();
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(function(){ if(visible) scheduleDraw(true); }, 130);
    }, { passive: false });
    glCanvas.addEventListener("pointerdown", function(e){
      if(e.button !== 0) return;
      panStart = { x: e.clientX, y: e.clientY, vx: view3.x, vy: view3.y, moved: false };
      try { glCanvas.setPointerCapture(e.pointerId); } catch(_){}
      glCanvas.style.cursor = "grabbing";
    });
    glCanvas.addEventListener("pointermove", function(e){
      if(!panStart) return;
      var dx = e.clientX - panStart.x, dy = e.clientY - panStart.y;
      if(Math.hypot(dx, dy) > 4) panStart.moved = true;
      view3.x = panStart.vx + dx; view3.y = panStart.vy + dy;
      fastBlit();
    });
    function endPan(){
      if(panStart && panStart.moved && visible) scheduleDraw(true);
      panStart = null;
      if(glCanvas) glCanvas.style.cursor = "grab";
    }
    glCanvas.addEventListener("pointerup", endPan);
    glCanvas.addEventListener("pointercancel", endPan);
    glCanvas.addEventListener("webglcontextlost", function(ev){
      ev.preventDefault();
      onContextLost();
    }, false);
  }

  function ensureStage(){
    if(stageEl) return true;
    if(typeof document === "undefined" || !document.body) return false;
    stageEl = document.createElement("div");
    stageEl.id = "softPeakStage";
    stageEl.setAttribute("data-soft-state", "off");
    stageEl.setAttribute("data-soft-towns", "0");
    stageEl.setAttribute("data-soft-roads", "0");
    stageEl.setAttribute("data-soft-mode", MODULE_TAG + " v1");
    stageEl.style.cssText = "position:fixed;left:0;right:0;top:0;bottom:0;z-index:8;display:none;overflow:hidden;touch-action:none;background:radial-gradient(circle at 54% 44%, #302b22 0%, #15130f 78%)";
    glCanvas = document.createElement("canvas");
    glCanvas.id = "softPeakGL";
    glCanvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block;cursor:grab";
    ovCanvas = document.createElement("canvas");
    ovCanvas.id = "softPeakOv";
    ovCanvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block;pointer-events:none";
    stageEl.appendChild(glCanvas);
    stageEl.appendChild(ovCanvas);
    /* v4.01 追加⑥：不再创建第二排尖峰状态条；诊断改 console.info，关闭仍用顶栏「尖峰」或按 4。 */
    var css = document.createElement("style");
    css.id = "softPeakCss";
    css.textContent = "#btnSoftPeak.on{background:#3d372a;border-color:#c9b070;color:#f0e2bd}";
    document.head.appendChild(css);
    document.body.appendChild(stageEl);
    ovCtx = ovCanvas.getContext("2d");
    sceneCan = document.createElement("canvas");
    sceneCtx = sceneCan.getContext("2d");
    bindStageEvents();
    if(typeof window !== "undefined" && window.addEventListener){
      window.addEventListener("resize", function(){ if(visible){ layoutStage(); scheduleDraw(true); } });
    }
    return true;
  }
  function layoutStage(){
    if(!stageEl) return;
    var hd = (typeof document !== "undefined") ? document.querySelector("header") : null;
    var top = hd ? Math.max(0, Math.round(hd.getBoundingClientRect().bottom)) : 0;
    stageEl.style.top = top + "px";
  }

  /* ---------------- 矩阵与投影 ---------------- */
  function matMul(a, b){
    var o = new Float32Array(16);
    for(var c = 0; c < 4; c++) for(var r = 0; r < 4; r++){
      o[c * 4 + r] = a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] + a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function perspective(fovyRad, aspect, near, far){
    var f = 1 / Math.tan(fovyRad / 2);
    var o = new Float32Array(16);
    o[0] = f / aspect; o[5] = f;
    o[10] = (far + near) / (near - far); o[11] = -1;
    o[14] = (2 * far * near) / (near - far);
    return o;
  }
  function lookAt(ex, ey, ez, tx, ty, tz){
    var zx = ex - tx, zy = ey - ty, zz = ez - tz;
    var l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    var xx = -zy, xy = zx, xz = 0;
    l = Math.hypot(xx, xy) || 1; xx /= l; xy /= l;
    var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    var o = new Float32Array(16);
    o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
    o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
    o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
    o[12] = -(xx * ex + xy * ey + xz * ez);
    o[13] = -(yx * ex + yy * ey + yz * ez);
    o[14] = -(zx * ex + zy * ey + zz * ez);
    o[15] = 1;
    return o;
  }
  function buildMVP(baseOnly){
    var w = viewW, h = viewH, aspect = w / h;
    var pitch = params.pitchDeg * Math.PI / 180, az = params.azimDeg * Math.PI / 180;
    var dist = 4200;
    var ex = dist * Math.cos(pitch) * Math.sin(az);
    var ey = -dist * Math.cos(pitch) * Math.cos(az);
    var ez = 10 + dist * Math.sin(pitch);
    var P = perspective(26 * Math.PI / 180, aspect, 1500, 9000);
    var V = lookAt(ex, ey, ez, 0, 0, 10);
    var PV = matMul(P, V);
    if(baseOnly) return PV;
    var zx = view3.zoom, zy = view3.zoom;
    var tx = 2 * view3.x / w + zx - 1;
    var ty = 1 - 2 * view3.y / h - zy;
    var T = new Float32Array([zx,0,0,0,  0,zy,0,0,  0,0,1,0,  tx,ty,0,1]);
    return matMul(T, PV);
  }
  function zFactorOfM(hM){
    if(hM <= 0) return hM / 1000.0;
    return 0.44 * Math.pow(hM / 1000.0, 1.65);
  }
  function sampleArrLocal(arr, lon, lat){
    if(!arr || !DM) return 0;
    var gx = (lon - DM.lon0) / DM.step, gy = (DM.lat1 - lat) / DM.step;
    if(gx < 0 || gy < 0 || gx >= DM.nx - 1 || gy >= DM.ny - 1) return 0;
    var x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0;
    var i = y0 * DM.nx + x0, n = DM.nx;
    var a = arr[i] * (1 - fx) + arr[i + 1] * fx;
    var b = arr[i + n] * (1 - fx) + arr[i + n + 1] * fx;
    return a + (b - a) * fy;
  }
  function sampleGeoZ(lon, lat){
    if(!HZ || !GM) return zFactorOfM(sampleArrLocal(HS, lon, lat));
    var gx = (lon - GM.lon0) / GM.step, gy = (GM.lat1 - lat) / GM.step;
    if(gx < 0 || gy < 0 || gx >= GM.nx - 1 || gy >= GM.ny - 1) return zFactorOfM(sampleArrLocal(HS, lon, lat));
    var x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0, i = y0 * GM.nx + x0, n = GM.nx;
    var a = HZ[i] * (1 - fx) + HZ[i + 1] * fx, b = HZ[i + n] * (1 - fx) + HZ[i + n + 1] * fx;
    return a + (b - a) * fy;
  }
  function sampleGeoH(lon, lat){
    if(!HS || !GM) return sampleArrLocal(HS, lon, lat);
    var gx = (lon - GM.lon0) / GM.step, gy = (GM.lat1 - lat) / GM.step;
    if(gx < 0 || gy < 0 || gx >= GM.nx - 1 || gy >= GM.ny - 1) return sampleArrLocal(HS, lon, lat);
    var x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0, i = y0 * GM.nx + x0, n = GM.nx;
    var a = HS[i] * (1 - fx) + HS[i + 1] * fx, b = HS[i + n] * (1 - fx) + HS[i + n + 1] * fx;
    return a + (b - a) * fy;
  }
  function projGround(mat, lon, lat){
    var wx = (lon - LON_C) * KM_X, wy = (lat - LAT_C) * KM_Y;
    var wz = sampleGeoZ(lon, lat) * params.exag;
    var cw = mat[3] * wx + mat[7] * wy + mat[11] * wz + mat[15];
    if(!(cw > 1e-6)) cw = 1e-6;
    var cx = (mat[0] * wx + mat[4] * wy + mat[8] * wz + mat[12]) / cw;
    var cy = (mat[1] * wx + mat[5] * wy + mat[9] * wz + mat[13]) / cw;
    return { sx: (cx * 0.5 + 0.5) * viewW, sy: (0.5 - cy * 0.5) * viewH };
  }
  function projMat(mat, lon, lat, hM){
    var wx = (lon - LON_C) * KM_X, wy = (lat - LAT_C) * KM_Y, wz = zFactorOfM(hM) * params.exag;
    var cw = mat[3] * wx + mat[7] * wy + mat[11] * wz + mat[15];
    if(!(cw > 1e-6)) cw = 1e-6;
    var cx = (mat[0] * wx + mat[4] * wy + mat[8] * wz + mat[12]) / cw;
    var cy = (mat[1] * wx + mat[5] * wy + mat[9] * wz + mat[13]) / cw;
    return { sx: (cx * 0.5 + 0.5) * viewW, sy: (0.5 - cy * 0.5) * viewH };
  }

  /* ---------------- 派生缓存：只从接口取数；数据版本变了整批作废 ---------------- */
  function gaussBlur(src, w, h, sigma){
    var rad = Math.ceil(sigma * 3), kern = new Float32Array(2 * rad + 1);
    var i, ksum = 0;
    for(i = -rad; i <= rad; i++){ var v = Math.exp(-(i * i) / (2 * sigma * sigma)); kern[i + rad] = v; ksum += v; }
    for(i = 0; i < kern.length; i++) kern[i] /= ksum;
    var tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    var x, y, sum, k, xx, yy, row;
    for(y = 0; y < h; y++){
      row = y * w;
      for(x = 0; x < w; x++){
        sum = 0;
        for(k = -rad; k <= rad; k++){
          xx = x + k < 0 ? 0 : (x + k >= w ? w - 1 : x + k);
          sum += src[row + xx] * kern[k + rad];
        }
        tmp[row + x] = sum;
      }
    }
    for(y = 0; y < h; y++) for(x = 0; x < w; x++){
      sum = 0;
      for(k = -rad; k <= rad; k++){
        yy = y + k < 0 ? 0 : (y + k >= h ? h - 1 : y + k);
        sum += tmp[yy * w + x] * kern[k + rad];
      }
      out[y * w + x] = sum;
    }
    return out;
  }
  function boxBlur(src, w, h, r){
    var out = new Float32Array(src.length), tmp = new Float32Array(src.length);
    var x, y, sum, cnt, row, ax, dx, ay, dy;
    for(y = 0; y < h; y++){
      row = y * w; sum = 0; cnt = 0;
      for(x = -r; x <= r; x++) if(x >= 0 && x < w){ sum += src[row + x]; cnt++; }
      for(x = 0; x < w; x++){
        tmp[row + x] = sum / cnt;
        ax = x + r + 1; dx = x - r;
        if(ax < w){ sum += src[row + ax]; cnt++; }
        if(dx >= 0){ sum -= src[row + dx]; cnt--; }
      }
    }
    for(x = 0; x < w; x++){
      sum = 0; cnt = 0;
      for(y = -r; y <= r; y++) if(y >= 0 && y < h){ sum += tmp[y * w + x]; cnt++; }
      for(y = 0; y < h; y++){
        out[y * w + x] = sum / cnt;
        ay = y + r + 1; dy = y - r;
        if(ay < h){ sum += tmp[ay * w + x]; cnt++; }
        if(dy >= 0){ sum -= tmp[dy * w + x]; cnt--; }
      }
    }
    return out;
  }

  function dropDerived(){
    meshes = {}; wallInfo = null; colTex = null; colTexDirty = true;
    maskPixels = null; maskW = 0; maskH = 0; colW = 0; colH = 0;
    boundaryPts = []; townScreen = [];
    HS = null; HZ = null; GM = null; DM = null; sourceRevision = -1;
  }

  /* 从 TerrainDataSource 现取一次真源并生成派生缓存；任何异常一律抛出由调用方兜底退回 2D */
  function prepareFromInterface(){
    var ds = getDS();
    if(!ds) throw new Error("TerrainDataSource 不存在或 apiVersion 不是 1");
    var dem = ds.getDEM("softFine");
    if(!dem || dem.status !== "ready") throw new Error("300m 高程尚未就绪（status=" + (dem && dem.status) + "）");
    var meta = dem.meta;
    if(!meta || !(meta.nx > 1) || !(meta.ny > 1) || !(meta.step > 0)) throw new Error("300m 高程 meta 不合法");
    var heights = dem.getHeights();
    if(!heights) throw new Error("300m 高程高度视图为空");
    if(heights.length !== meta.nx * meta.ny) throw new Error("300m 高程点数不符：" + heights.length + " ≠ " + (meta.nx * meta.ny));
    var baseMap = ds.getBaseMap();
    var towns = ds.getTowns();
    var roads = ds.getRoads();
    var terr = ds.getTerrain();
    if(!towns || !towns.length) throw new Error("主线城镇表为空，拒绝绘制");
    if(!roads || !roads.length) throw new Error("主线道路表为空，拒绝绘制");
    if(!terr || typeof terr.s !== "string" || !terr.s.length) throw new Error("主线地形编码为空，拒绝绘制");
    if(!baseMap || !baseMap.outline || !baseMap.outline.length || !baseMap.bounds) throw new Error("主线 BASE_MAP 底图不完整，拒绝绘制");
    var rev = ds.getRevision();
    if(rev !== sourceRevision || !DM || !HS || !HZ || !GM){
      var t0 = nowMs();
      townCount = towns.length;
      roadCount = roads.length;
      maxObserved = dem.maxObserved || 0;
      var BB = baseMap.bounds;
      var KX = BB.kx, KY = BB.ky;
      var outline = baseMap.outline;
      var sumLon = 0, sumLat = 0;
      for(var oi = 0; oi < outline.length; oi++){ sumLon += outline[oi][0]; sumLat += outline[oi][1]; }
      LON_C = sumLon / outline.length; LAT_C = sumLat / outline.length;
      KM_X = 96.5; KM_Y = KM_X * (KY / KX);
      DM = { lon0: meta.lon0, lat1: meta.lat1, step: meta.step, nx: meta.nx, ny: meta.ny };
      var nx = DM.nx, ny = DM.ny;
      /* 半分辨率平滑底片（派生渲染缓存，用完即弃可重建） */
      var gw = Math.floor((nx - 1) / 2) + 1, gh = Math.floor((ny - 1) / 2) + 1;
      var g0 = new Float32Array(gw * gh);
      for(var gy = 0; gy < gh; gy++){
        var r = Math.min(ny - 1, gy * 2) * nx;
        for(var gx = 0; gx < gw; gx++) g0[gy * gw + gx] = heights[r + Math.min(nx - 1, gx * 2)];
      }
      HS = gaussBlur(g0, gw, gh, 2.4);
      var z0 = new Float32Array(gw * gh);
      for(var zi = 0; zi < z0.length; zi++) z0[zi] = zFactorOfM(HS[zi]);
      HZ = gaussBlur(z0, gw, gh, 1.6);
      GM = { nx: gw, ny: gh, step: DM.step * 2, lon0: DM.lon0, lat1: DM.lat1 };
      smoothBuildMs = Math.round(nowMs() - t0);
      sourceRevision = rev;
      meshes = {}; colTexDirty = true; wallInfo = null;
    }
    return ds;
  }

  /* ---------------- WebGL ---------------- */
  function compile(type, src){
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if(!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader err");
    return s;
  }
  function makeProg(vs, fs){
    var p = gl.createProgram(); gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link err");
    var u = {}, a = {};
    var nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS), na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for(var i = 0; i < nu; i++){ var infoU = gl.getActiveUniform(p, i); u[infoU.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, infoU.name); }
    for(var j = 0; j < na; j++){ var infoA = gl.getActiveAttrib(p, j); a[infoA.name] = gl.getAttribLocation(p, infoA.name); }
    return { p: p, u: u, a: a };
  }
  function buildMaskCanvas(){
    var ds = getDS();
    var baseMap = ds ? ds.getBaseMap() : null;
    var outline = baseMap && baseMap.outline ? baseMap.outline : [];
    var c = document.createElement("canvas");
    c.width = 2048; c.height = Math.round(2048 * (DM.ny - 1) / (DM.nx - 1));
    var ctx = c.getContext("2d", { willReadFrequently: true });
    var w = c.width, h = c.height;
    var lonSpan = (DM.nx - 1) * DM.step, latSpan = (DM.ny - 1) * DM.step;
    var tx = function(lon){ return (lon - DM.lon0) / lonSpan * w; }, ty = function(lat){ return (DM.lat1 - lat) / latSpan * h; };
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
    var trace = function(){
      ctx.beginPath();
      for(var i = 0; i < outline.length; i++){ var p = outline[i]; if(i) ctx.lineTo(tx(p[0]), ty(p[1])); else ctx.moveTo(tx(p[0]), ty(p[1])); }
      ctx.closePath();
    };
    ctx.lineJoin = "round"; ctx.strokeStyle = "rgb(150,150,150)"; ctx.lineWidth = 24; trace(); ctx.stroke();
    ctx.fillStyle = "rgb(255,255,255)"; trace(); ctx.fill();
    maskPixels = ctx.getImageData(0, 0, w, h).data; maskW = w; maskH = h;
  }
  function buildColTexture(){
    var t0 = nowMs();
    var ds = getDS();
    var dem = ds.getDEM("softFine");
    var heights = dem.getHeights();
    var nx = DM.nx, ny = DM.ny;
    colW = Math.floor((nx - 1) / 2) + 1;
    colH = Math.floor((ny - 1) / 2) + 1;
    var N = colW * colH;
    var hArr = new Float32Array(N);
    var ty, tx;
    for(ty = 0; ty < colH; ty++){
      var gy = Math.min(ny - 1, ty * 2) * nx;
      var row = ty * colW;
      for(tx = 0; tx < colW; tx++) hArr[row + tx] = heights[gy + Math.min(nx - 1, tx * 2)];
    }
    var hSmooth = gaussBlur(hArr, colW, colH, 1.15);
    var shadowArr = new Float32Array(N);
    var dirX = -0.74, dirY = 0.67;
    for(ty = 0; ty < colH; ty++) for(tx = 0; tx < colW; tx++){
      var maxSlope = 0;
      for(var step = 2; step <= 44; step += 2){
        var sx = Math.round(tx + dirX * step), sy = Math.round(ty - dirY * step);
        if(sx < 0 || sx >= colW || sy < 0 || sy >= colH) break;
        var dh = (hArr[sy * colW + sx] - hArr[ty * colW + tx]) / (step * 0.6 * 1000);
        if(dh > maxSlope) maxSlope = dh;
      }
      shadowArr[ty * colW + tx] = Math.max(0, Math.min(1, (maxSlope - 0.40) / 0.55));
    }
    var bgA = boxBlur(hSmooth, colW, colH, 4), bgB = boxBlur(hSmooth, colW, colH, 12);
    var data = new Uint8Array(N * 4);
    var lonSpan = (nx - 1) * DM.step, latSpan = (ny - 1) * DM.step;
    var rg = params.ridgeGain, snow = params.snowLine, snowOn = params.snowOn;
    var Lx = -0.53, Ly = 0.55, Lz = 0.64, Ll = Math.hypot(Lx, Ly, Lz);
    var C = [[0.33, 0.53, 0.33], [0.41, 0.55, 0.33], [0.54, 0.56, 0.34], [0.65, 0.50, 0.35], [0.61, 0.53, 0.46], [0.81, 0.79, 0.75]];
    var BND = [350, 860, 1620, 2650, 3850, 4950];
    var texStepX = 2 * DM.step * 96.5 * 1000, texStepY = 2 * DM.step * KM_Y * 1000;
    for(ty = 0; ty < colH; ty++){
      var lat = DM.lat1 - (ty * 2) * DM.step;
      var yN = Math.max(0, ty - 1) * colW, yS = Math.min(colH - 1, ty + 1) * colW, rowT = ty * colW;
      for(tx = 0; tx < colW; tx++){
        var i = rowT + tx, o = i * 4;
        var lon = DM.lon0 + (tx * 2) * DM.step;
        var mx = Math.min(maskW - 1, Math.max(0, Math.floor((lon - DM.lon0) / lonSpan * maskW)));
        var my = Math.min(maskH - 1, Math.max(0, Math.floor((DM.lat1 - lat) / latSpan * maskH)));
        var mv = maskPixels[(my * maskW + mx) * 4] || 0;
        if(mv < 105){ data[o + 3] = 0; continue; }
        data[o + 3] = 255;
        var h = hSmooth[i];
        var xl = tx > 0 ? tx - 1 : tx, xr = tx < colW - 1 ? tx + 1 : tx;
        var gEast = (hSmooth[rowT + xr] - hSmooth[rowT + xl]) / ((xr - xl) * texStepX);
        var gNorth = (hSmooth[yN + tx] - hSmooth[yS + tx]) / (((yS - yN) / colW) * texStepY);
        var nl = 1 / Math.sqrt(gEast * gEast + gNorth * gNorth + 1);
        var nxn = -gEast * nl, nyn = -gNorth * nl, nzn = nl;
        var diff = Math.max(0, (nxn * Lx + nyn * Ly + nzn * Lz) / Ll);
        var cav = Math.max(-60, Math.min(60, (h - bgA[i]) * 0.7 + (h - bgB[i]) * 0.45)) / 60;
        var r, g, b, a0, a1, t, mixC, c0, c1;
        if(h < BND[1]){ c0 = C[0]; c1 = C[1]; t = Math.max(0, (h - BND[0]) / 510); }
        else if(h < BND[2]){ c0 = C[1]; c1 = C[2]; t = (h - BND[1]) / 760; }
        else if(h < BND[3]){ c0 = C[2]; c1 = C[3]; t = (h - BND[2]) / 1100; }
        else if(h < BND[4]){ c0 = C[3]; c1 = C[4]; t = (h - BND[3]) / 1100; }
        else { c0 = C[4]; c1 = C[5]; t = Math.min(1, (h - BND[4]) / 1000); }
        r = c0[0] + (c1[0] - c0[0]) * t; g = c0[1] + (c1[1] - c0[1]) * t; b = c0[2] + (c1[2] - c0[2]) * t;
        var steep = Math.max(0, Math.min(1, (0.76 - nzn) * 3.2));
        r += (0.56 - r) * steep * 0.72; g += (0.43 - g) * steep * 0.72; b += (0.34 - b) * steep * 0.72;
        if(snowOn && h > snow - 120){
          var sf = Math.max(0, Math.min(1, (h - (snow - 120)) / 240)) * Math.max(0, Math.min(1, (nzn - 0.25) / 0.35));
          var sfw = sf * 0.97;
          r += (0.98 - r) * sfw; g += (0.98 - g) * sfw; b += (1.0 - b) * sfw;
        }
        var castSh = shadowArr[i];
        var litTerm = 0.38 + 0.80 * diff * rg;
        var shMix = castSh * 0.62;
        var rC = r * litTerm * (1 - shMix * 0.55) + 0.035 * shMix;
        var gC = g * litTerm * (1 - shMix * 0.42) + 0.045 * shMix;
        var bC = b * litTerm * (1 - shMix * 0.20) + 0.085 * shMix;
        var cvTerm = 1 + (cav >= 0 ? cav * 0.18 : cav * 0.16) * rg;
        var k = cvTerm * (mv < 210 ? 0.84 : 1.0);
        data[o]     = Math.max(0, Math.min(255, Math.round(rC * k * 255)));
        data[o + 1] = Math.max(0, Math.min(255, Math.round(gC * k * 255)));
        data[o + 2] = Math.max(0, Math.min(255, Math.round(bC * k * 255)));
      }
    }
    if(!colTex) colTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, colTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, colW, colH, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    colTexDirty = false;
    texBuildMs = Math.round(nowMs() - t0);
  }
  function initGL(){
    if(gl) return true;
    if(!glCanvas) return false;
    try {
      gl = glCanvas.getContext("webgl", { antialias: true, depth: true, preserveDrawingBuffer: true });
      if(!gl) return false;
      if(!gl.getExtension("OES_element_index_uint")){ warn("本机 WebGL 缺少大索引扩展 OES_element_index_uint"); gl = null; return false; }
      var dbg = gl.getExtension("WEBGL_debug_renderer_info");
      rendererName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      isSoftwareGL = /swiftshader|llvmpipe|software|basic render/i.test(rendererName);
      progTer = makeProg(
        "attribute vec3 aPos;\n" +
        "uniform mat4 uMVP; uniform float uExag;\n" +
        "varying float vLon, vLat;\n" +
        "void main(){\n" +
        "  float wx = aPos.x, wy = aPos.y, wz = aPos.z * uExag;\n" +
        "  gl_Position = uMVP * vec4(wx, wy, wz, 1.0);\n" +
        "  vLon = wx / " + KM_X.toFixed(4) + " + " + LON_C.toFixed(6) + ";\n" +
        "  vLat = " + LAT_C.toFixed(6) + " + wy / " + KM_Y.toFixed(4) + ";\n" +
        "}",
        "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n" +
        "uniform sampler2D uCol; uniform vec4 uRect;\n" +
        "varying float vLon, vLat;\n" +
        "void main(){\n" +
        "  vec2 uv = vec2((vLon - uRect.x) / uRect.z, (uRect.y - vLat) / uRect.w);\n" +
        "  vec4 c = texture2D(uCol, uv);\n" +
        "  if(c.a < 0.5) discard;\n" +
        "  gl_FragColor = vec4(c.rgb, 1.0);\n" +
        "}");
      progWall = makeProg(
        "attribute vec3 aPos; attribute vec3 aWall;\n" +
        "uniform mat4 uMVP; uniform float uExag;\n" +
        "varying float vFrac, vElevM, vNx, vNy;\n" +
        "void main(){\n" +
        "  gl_Position = uMVP * vec4(aPos.x, aPos.y, aPos.z * uExag, 1.0);\n" +
        "  vFrac = aWall.z; vElevM = max(0.0, aPos.z * 1000.0);\n" +
        "  vNx = aWall.x; vNy = aWall.y;\n" +
        "}",
        "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n" +
        "varying float vFrac, vElevM, vNx, vNy;\n" +
        "void main(){\n" +
        "  vec3 bed = vec3(0.27, 0.23, 0.19);\n" +
        "  vec3 rock1 = vec3(0.42, 0.34, 0.26);\n" +
        "  vec3 rock2 = vec3(0.50, 0.42, 0.32);\n" +
        "  vec3 soil = vec3(0.31, 0.25, 0.18);\n" +
        "  float band = fract(vElevM * 0.004);\n" +
        "  vec3 col = mix(bed, rock1, smoothstep(0.1, 0.45, band));\n" +
        "  col = mix(col, rock2, smoothstep(0.55, 0.9, band) * 0.65);\n" +
        "  float line = smoothstep(0.88, 1.0, sin(vElevM * 0.035) * 0.5 + 0.5);\n" +
        "  col *= (1.0 - line * 0.18);\n" +
        "  col = mix(col, soil, smoothstep(0.94, 0.99, vFrac) * 0.8);\n" +
        "  float lit = 0.66 + 0.32 * max(0.0, -vNy * 0.82 - vNx * 0.36);\n" +
        "  gl_FragColor = vec4(clamp(col * lit, 0.0, 1.0), 1.0);\n" +
        "}");
      buildMaskCanvas();
      buildColTexture();
      buildWallMesh();
      return true;
    } catch(err){
      warn("WebGL 初始化失败：" + ((err && err.message) || err));
      try { gl = null; progTer = null; progWall = null; meshes = {}; wallInfo = null; colTex = null; } catch(e2){}
      return false;
    }
  }

  function buildTerrainMesh(stepDeg){
    var lon0 = DM.lon0 + 0.003, lat1 = DM.lat1 - 0.003;
    var lonMax = DM.lon0 + (DM.nx - 1) * DM.step - 0.003;
    var latMin = DM.lat1 - (DM.ny - 1) * DM.step + 0.003;
    var nx = Math.round((lonMax - lon0) / stepDeg) + 1;
    var ny = Math.round((lat1 - latMin) / stepDeg) + 1;
    var arr = new Float32Array(nx * ny * 3);
    var p = 0, x, y;
    for(y = 0; y < ny; y++){
      var lat = lat1 - y * ((lat1 - latMin) / (ny - 1));
      var wy = (lat - LAT_C) * KM_Y;
      for(x = 0; x < nx; x++){
        var lon = lon0 + x * ((lonMax - lon0) / (nx - 1));
        arr[p++] = (lon - LON_C) * KM_X;
        arr[p++] = wy;
        arr[p++] = sampleGeoZ(lon, lat);
      }
    }
    var idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
    var q = 0;
    for(y = 0; y < ny - 1; y++) for(x = 0; x < nx - 1; x++){
      var a = y * nx + x, b = a + 1, c = a + nx, d = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
    }
    var vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    var ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    return { vb: vb, ib: ib, count: idx.length, nx: nx, ny: ny, stepDeg: stepDeg };
  }
  function currentMeshKey(){ return MESH_LEVELS[meshLevelIdx].name; }
  function ensureMesh(){
    var k = currentMeshKey();
    if(meshes[k]) return meshes[k];
    var L = MESH_LEVELS[meshLevelIdx];
    var stepDeg = isSoftwareGL ? L.stepSoft : L.stepStd;
    var t0 = nowMs();
    meshes[k] = buildTerrainMesh(stepDeg);
    meshBuildMs = Math.round(nowMs() - t0);
    refreshStatAttrs();
    return meshes[k];
  }
  function buildWallMesh(){
    var ds = getDS();
    var baseMap = ds ? ds.getBaseMap() : null;
    var ol = baseMap && baseMap.outline ? baseMap.outline : [];
    boundaryPts = [];
    var stepDeg = 0.008;
    for(var i = 0; i < ol.length; i++){
      var a = ol[i], b = ol[(i + 1) % ol.length];
      var n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepDeg));
      for(var k = 0; k < n; k++){
        var t = k / n; boundaryPts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    var N = boundaryPts.length;
    var verts = new Float32Array(N * 2 * 6), idx = new Uint32Array(N * 6);
    var vp = 0, ip = 0;
    for(i = 0; i < N; i++){
      var p = boundaryPts[i], prev = boundaryPts[(i - 1 + N) % N], next = boundaryPts[(i + 1) % N];
      var tx = (next[0] - prev[0]) * KM_X, ty = (next[1] - prev[1]) * KM_Y;
      var nx0 = -ty, ny0 = tx;
      var cx = (p[0] - LON_C) * KM_X, cy = (p[1] - LAT_C) * KM_Y;
      if(nx0 * cx + ny0 * cy < 0){ nx0 = -nx0; ny0 = -ny0; }
      var nl = Math.hypot(nx0, ny0) || 1; nx0 /= nl; ny0 /= nl;
      var wx = (p[0] - LON_C) * KM_X, wy = (p[1] - LAT_C) * KM_Y;
      var hTopKm = Math.max(sampleGeoZ(p[0], p[1]), sampleGeoZ(p[0] + 0.008, p[1]), sampleGeoZ(p[0] - 0.008, p[1]), sampleGeoZ(p[0], p[1] + 0.008), sampleGeoZ(p[0], p[1] - 0.008));
      verts[vp++] = wx; verts[vp++] = wy; verts[vp++] = -1.6;  verts[vp++] = nx0; verts[vp++] = ny0; verts[vp++] = 0;
      verts[vp++] = wx; verts[vp++] = wy; verts[vp++] = hTopKm; verts[vp++] = nx0; verts[vp++] = ny0; verts[vp++] = 1;
    }
    for(i = 0; i < N; i++){
      var j = (i + 1) % N, b0 = i * 2, t0 = b0 + 1, b1 = j * 2, t1 = b1 + 1;
      idx[ip++] = b0; idx[ip++] = t0; idx[ip++] = b1; idx[ip++] = t0; idx[ip++] = t1; idx[ip++] = b1;
    }
    var vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    var ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    wallInfo = { vb: vb, ib: ib, count: idx.length };
  }

  /* ---------------- 取景 ---------------- */
  function fitView(){
    layoutStage();
    viewW = glCanvas.clientWidth || stageEl.clientWidth || window.innerWidth;
    viewH = glCanvas.clientHeight || stageEl.clientHeight || window.innerHeight;
    var old = { x: view3.x, y: view3.y, zoom: view3.zoom };
    view3.x = 0; view3.y = 0; view3.zoom = 1;
    var PV = buildMVP(true);
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    var consider = function(lon, lat, hM){
      var p = projMat(PV, lon, lat, hM);
      if(p.sx < minX) minX = p.sx; if(p.sx > maxX) maxX = p.sx;
      if(p.sy < minY) minY = p.sy; if(p.sy > maxY) maxY = p.sy;
    };
    boundaryPts.forEach(function(p){
      var g = projGround(PV, p[0], p[1]);
      consider(p[0], p[1], -1600);
      if(g.sx < minX) minX = g.sx; if(g.sx > maxX) maxX = g.sx;
      if(g.sy < minY) minY = g.sy; if(g.sy > maxY) maxY = g.sy;
    });
    consider(LON_C, LAT_C, 5500);
    var w = viewW, h = viewH;
    var narrow = w < 700;
    var padLeft = narrow ? 22 : 78, padRight = narrow ? 18 : 42, padTop = narrow ? 82 : 62, padBot = narrow ? 42 : 52;
    var availW = Math.max(260, w - padLeft - padRight), availH = Math.max(200, h - padTop - padBot);
    var k = Math.min(availW / Math.max(1, maxX - minX), availH / Math.max(1, maxY - minY));
    view3.zoom = k;
    var cx0 = (minX + maxX) * 0.5, cy0 = (minY + maxY) * 0.5;
    var targetCx = padLeft + availW * 0.5, targetCy = padTop + availH * 0.5;
    view3.x = targetCx - cx0 * k;
    view3.y = targetCy - cy0 * k;
  }
  function fastBlit(){
    if(!sceneCan || !ovCtx || !glCanvas) return;
    var cw = glCanvas.width, ch = glCanvas.height;
    if(!cw || !ch) return;
    var sc = view3.zoom / (lastRV.zoom || 1);
    var tx = view3.x - lastRV.x * sc, ty = view3.y - lastRV.y * sc;
    ovCtx.setTransform(1, 0, 0, 1, 0, 0);
    ovCtx.clearRect(0, 0, cw, ch);
    ovCtx.setTransform(sc, 0, 0, sc, tx, ty);
    ovCtx.drawImage(sceneCan, 0, 0);
    ovCtx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* ---------------- 画面：WebGL 地形 + 2D 叠加（城/路/河/山名） ---------------- */
  function renderGLScene(){
    var w = glCanvas.clientWidth || stageEl.clientWidth || window.innerWidth, h = glCanvas.clientHeight || stageEl.clientHeight || window.innerHeight;
    viewW = w; viewH = h;
    if(glCanvas.width !== w || glCanvas.height !== h){ glCanvas.width = w; glCanvas.height = h; }
    if(ovCanvas.width !== w || ovCanvas.height !== h){ ovCanvas.width = w; ovCanvas.height = h; }
    mvp = buildMVP(false);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
    var cur = ensureMesh();
    if(colTexDirty || !colTex) buildColTexture();
    gl.useProgram(progTer.p);
    gl.uniformMatrix4fv(progTer.u.uMVP, false, mvp);
    gl.uniform1f(progTer.u.uExag, params.exag);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, colTex); gl.uniform1i(progTer.u.uCol, 0);
    gl.uniform4f(progTer.u.uRect, DM.lon0, DM.lat1, (DM.nx - 1) * DM.step, (DM.ny - 1) * DM.step);
    gl.bindBuffer(gl.ARRAY_BUFFER, cur.vb);
    gl.enableVertexAttribArray(progTer.a.aPos);
    gl.vertexAttribPointer(progTer.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cur.ib);
    gl.drawElements(gl.TRIANGLES, cur.count, gl.UNSIGNED_INT, 0);
    gl.useProgram(progWall.p);
    gl.uniformMatrix4fv(progWall.u.uMVP, false, mvp);
    gl.uniform1f(progWall.u.uExag, params.exag);
    gl.bindBuffer(gl.ARRAY_BUFFER, wallInfo.vb);
    gl.enableVertexAttribArray(progWall.a.aPos);
    gl.vertexAttribPointer(progWall.a.aPos, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(progWall.a.aWall);
    gl.vertexAttribPointer(progWall.a.aWall, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wallInfo.ib);
    gl.drawElements(gl.TRIANGLES, wallInfo.count, gl.UNSIGNED_INT, 0);
  }

  function ownerColorOf(t, stateSlice){
    try {
      if(stateSlice && stateSlice.towns){
        var c = stateSlice.towns[t.n];
        if(c && c.owner && OWNER_COLORS[c.owner]) return OWNER_COLORS[c.owner];
      }
    } catch(e){}
    return "#d9c48c";
  }

  function drawOverlayTo(g, cw, ch){
    var ds = getDS();
    if(!ds || !DM) return;
    var baseMap = ds.getBaseMap();
    var roads = ds.getRoads();
    var towns = ds.getTowns();
    var stateSlice = ds.getStateSlice();
    g.save();
    g.clearRect(0, 0, cw, ch);
    var zoom = view3.zoom;

    var topScreen = boundaryPts.map(function(p){ var q = projGround(mvp, p[0], p[1]); return [q.sx, q.sy]; });
    var boardPath = new Path2D();
    topScreen.forEach(function(q, i){ if(i) boardPath.lineTo(q[0], q[1]); else boardPath.moveTo(q[0], q[1]); });
    boardPath.closePath();

    /* 朝镜头侧壁底边线 */
    g.save();
    g.lineJoin = "round"; g.lineCap = "round";
    g.beginPath();
    for(var i = 0; i < boundaryPts.length; i++){
      var j = (i + 1) % boundaryPts.length, p0 = boundaryPts[i], p1 = boundaryPts[j];
      var tX = (p1[0] - p0[0]) * KM_X, tY = (p1[1] - p0[1]) * KM_Y;
      var nX = -tY, nY = tX;
      var cX = (p0[0] - LON_C) * KM_X, cY = (p0[1] - LAT_C) * KM_Y;
      if(nX * cX + nY * cY < 0){ nX = -nX; nY = -nY; }
      var az = params.azimDeg * Math.PI / 180;
      var camDirX = Math.sin(az), camDirY = -Math.cos(az);
      if((nX * camDirX + nY * camDirY) < 0) continue;
      var b0 = projMat(mvp, p0[0], p0[1], -1600), b1 = projMat(mvp, p1[0], p1[1], -1600);
      g.moveTo(b0.sx, b0.sy); g.lineTo(b1.sx, b1.sy);
    }
    g.strokeStyle = "rgba(12,9,6,.8)"; g.lineWidth = Math.max(1.2, 1.8 * Math.min(3, zoom)); g.stroke();
    g.restore();

    /* 州内裁剪：河流/道路 */
    g.save();
    g.clip(boardPath);
    if(params.showRivers){
      var rivers = baseMap.rivers || [];
      for(var ri = 0; ri < rivers.length; ri++){
        var rv = rivers[ri], pts = rv.pts || [];
        if(pts.length < 2) continue;
        var tier = rv.tier || "small";
        var wS = (tier === "big" ? 2.1 : tier === "mid" ? 1.5 : 1.05) * Math.max(0.9, Math.min(2.6, Math.pow(zoom, 0.6)));
        g.lineCap = "round"; g.lineJoin = "round";
        var traceRiver = function(){
          g.beginPath(); var started = false;
          for(var k = 1; k < pts.length; k++){
            var a = pts[k - 1], b = pts[k];
            var ax = (a[0] - LON_C) * (KM_X * 0.472), ay = (LAT_C - a[1]) * (KM_Y * 0.472);
            var bx0 = (b[0] - LON_C) * (KM_X * 0.472), by0 = (LAT_C - b[1]) * (KM_Y * 0.472);
            var nn = Math.max(1, Math.ceil(Math.hypot(bx0 - ax, by0 - ay) * zoom / 2.5));
            for(var kk = (k === 1 ? 0 : 1); kk <= nn; kk++){
              var lon = a[0] + (b[0] - a[0]) * kk / nn, lat = a[1] + (b[1] - a[1]) * kk / nn;
              var q = projGround(mvp, lon, lat);
              if(!started){ g.moveTo(q.sx, q.sy); started = true; } else g.lineTo(q.sx, q.sy);
            }
          }
        };
        traceRiver(); g.strokeStyle = "rgba(12,24,32,.5)"; g.lineWidth = wS + 1.6; g.stroke();
        traceRiver(); g.strokeStyle = tier === "big" ? "rgba(124,188,218,.86)" : "rgba(118,180,208,.68)"; g.lineWidth = wS; g.stroke();
      }
      var lakes = baseMap.lakes || [];
      for(var li = 0; li < lakes.length; li++){
        var lk = lakes[li];
        var hL = sampleGeoH(lk.lon, lk.lat);
        var c = projMat(mvp, lk.lon, lk.lat, hL);
        var e1 = projMat(mvp, lk.lon + (lk.r || 5) * 0.022, lk.lat, hL);
        var rad = Math.max(2.5, Math.hypot(e1.sx - c.sx, e1.sy - c.sy));
        g.beginPath(); g.ellipse(c.sx, c.sy, rad, rad * Math.sin(params.pitchDeg * Math.PI / 180) * 0.9, 0, 0, Math.PI * 2);
        g.fillStyle = "rgba(98,166,198,.82)"; g.fill();
        g.strokeStyle = "rgba(20,46,60,.7)"; g.lineWidth = 1; g.stroke();
      }
    }
    if(params.showRoads){
      var style = { g: { c: "#f5e2a8", w: 1.5, d: [] }, d: { c: "#ebd293", w: 1.2, d: [7, 4] },
                    s: { c: "#cbb27e", w: 0.95, d: [4, 4] }, z: { c: "#a99772", w: 0.8, d: [2, 3] } };
      var lwS = Math.max(0.85, Math.min(2.2, Math.pow(zoom, 0.55)));
      ["g", "d", "s", "z"].forEach(function(kind){
        var st = style[kind];
        var buildPath = function(){
          g.beginPath();
          for(var rri = 0; rri < roads.length; rri++){
            var r = roads[rri];
            if(r[2] !== kind) continue;
            var rpts = String(r[4] || "").split(";").map(function(q){ return q.split(",").map(Number); });
            for(var pk = 1; pk < rpts.length; pk++){
              var a = rpts[pk - 1], b = rpts[pk];
              var ax = (a[0] - LON_C) * (KM_X * 0.472), ay = (LAT_C - a[1]) * (KM_Y * 0.472);
              var bx0 = (b[0] - LON_C) * (KM_X * 0.472), by0 = (LAT_C - b[1]) * (KM_Y * 0.472);
              var nn = Math.max(1, Math.ceil(Math.hypot(bx0 - ax, by0 - ay) * zoom / 2.5));
              for(var kk = (pk === 1 ? 0 : 1); kk <= nn; kk++){
                var lon = a[0] + (b[0] - a[0]) * kk / nn, lat = a[1] + (b[1] - a[1]) * kk / nn;
                var q = projGround(mvp, lon, lat);
                if(kk === (pk === 1 ? 0 : 1)) g.moveTo(q.sx, q.sy); else g.lineTo(q.sx, q.sy);
              }
            }
          }
        };
        buildPath(); g.setLineDash(st.d.map(function(x){ return x * lwS; })); g.strokeStyle = "rgba(20,14,8,.55)"; g.lineWidth = (st.w + 1.6) * lwS; g.stroke();
        buildPath(); g.strokeStyle = st.c; g.lineWidth = st.w * lwS; g.stroke();
      });
      g.setLineDash([]);
    }
    g.restore();

    /* 州界顶边线 */
    g.lineJoin = "round";
    g.strokeStyle = "rgba(248,238,214,.70)"; g.lineWidth = 2.2; g.stroke(boardPath);
    g.strokeStyle = "rgba(48,34,20,.92)"; g.lineWidth = 1.1; g.stroke(boardPath);

    /* 山名 */
    if(params.showMtnNames){
      g.font = '600 12px "Noto Serif SC","Songti SC","SimSun",serif';
      g.textAlign = "center"; g.textBaseline = "middle";
      var mts = baseMap.mountains || [];
      for(var mi = 0; mi < mts.length; mi++){
        var m = mts[mi];
        var qm = projGround(mvp, m.lon, m.lat);
        g.strokeStyle = "rgba(16,12,8,.88)"; g.lineWidth = 3;
        g.strokeText(m.n, qm.sx, qm.sy); g.fillStyle = "rgba(236,224,190,.92)"; g.fillText(m.n, qm.sx, qm.sy);
      }
    }

    /* 城点与城名：每次现取主线城镇，按 300m 高程采样后贴在投影表面 */
    townScreen = [];
    if(params.showTowns || params.showLabels){
      var items = [];
      for(var ti = 0; ti < towns.length; ti++){
        var t = towns[ti];
        if(!t) continue;
        var lonT = t.lon, latT = t.lat;
        if(!(typeof lonT === "number" && typeof latT === "number" && isFinite(lonT) && isFinite(latT))) continue;
        var q = projGround(mvp, lonT, latT);
        var hM = demSampleHeight(ds, lonT, latT);
        if(!isFinite(hM)) hM = 0;
        items.push({ t: t, hM: hM, gx: q.sx, gy: q.sy, idx: ti });
      }
      var placed = [];
      var fsOf = function(tt){ return ((tt.rank || 2) === 1 || tt.zhou) ? 12.5 : 11.5; };
      items.slice().sort(function(a, b){ return (b.t.rank || 2) - (a.t.rank || 2); }).forEach(function(o){
        var fs = fsOf(o.t), bw = String(o.t.n).length * (fs + 0.5) + 6, bh = fs + 4;
        var lx = o.gx, ly = o.gy - 15;
        if(params.showLabels){
          var cand = [[0,-15],[0,-24],[-18,-17],[18,-17],[-10,-32],[10,-32],[0,-40],[-30,-18],[30,-18],[0,14]];
          for(var ci = 0; ci < cand.length; ci++){
            var tx = o.gx + cand[ci][0], ty = o.gy + cand[ci][1];
            var L = tx - bw / 2, R = tx + bw / 2, T = ty - bh / 2, B = ty + bh / 2;
            var hit = false;
            for(var jj = 0; jj < placed.length; jj++){
              var p = placed[jj]; if(R > p.L && L < p.R && B > p.T && T < p.B){ hit = true; break; }
            }
            if(!hit){ lx = tx; ly = ty; placed.push({ L: L, R: R, T: T, B: B }); break; }
          }
        }
        o.lx = lx; o.ly = ly;
      });
      items.sort(function(a, b){ return (a.t.rank || 2) - (b.t.rank || 2); });
      items.forEach(function(o){
        var t = o.t, isR1 = (t.rank || 2) === 1 || t.zhou;
        g.save();
        if(params.showLabels && (Math.hypot(o.lx - o.gx, o.ly - o.gy) > 19)){
          g.beginPath(); g.moveTo(o.gx, o.gy); g.lineTo(o.lx, o.ly + 4);
          g.strokeStyle = "rgba(255,244,214,.62)"; g.lineWidth = 0.9; g.stroke();
        }
        if(params.showTowns){
          var r = isR1 ? 4.4 : 3.2;
          g.beginPath(); g.arc(o.gx, o.gy, r + 1.7, 0, Math.PI * 2);
          g.fillStyle = "rgba(14,10,6,.88)"; g.fill();
          g.beginPath(); g.arc(o.gx, o.gy, r, 0, Math.PI * 2);
          g.fillStyle = ownerColorOf(t, stateSlice); g.fill();
          g.strokeStyle = "rgba(255,248,228,.9)"; g.lineWidth = 1.0; g.stroke();
        }
        if(params.showLabels){
          var fs2 = fsOf(t);
          g.font = (isR1 ? "700 " : "600 ") + fs2 + 'px "Microsoft YaHei","PingFang SC",sans-serif';
          g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
          g.strokeStyle = "rgba(14,10,6,.88)"; g.lineWidth = 3.2; g.strokeText(String(t.n), o.lx, o.ly);
          g.fillStyle = isR1 ? "#fff2cf" : "#f4eee0"; g.fillText(String(t.n), o.lx, o.ly);
        }
        g.restore();
        townScreen.push({ n: t.n, gx: o.gx, gy: o.gy, lx: o.lx, ly: o.ly, elevM: Math.round(o.hM) });
      });
    }
    g.restore();
    setStageAttr("data-soft-soft-towns", townScreen.length);

    if(sceneCan.width !== cw || sceneCan.height !== ch){ sceneCan.width = cw; sceneCan.height = ch; }
    sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
    sceneCtx.clearRect(0, 0, cw, ch);
    sceneCtx.drawImage(glCanvas, 0, 0, cw, ch);
    sceneCtx.drawImage(ovCanvas, 0, 0, cw, ch);
    ovCtx.setTransform(1, 0, 0, 1, 0, 0);
    ovCtx.clearRect(0, 0, cw, ch);
    ovCtx.drawImage(sceneCan, 0, 0);
    lastRV = { x: view3.x, y: view3.y, zoom: view3.zoom };
  }
  function demSampleHeight(ds, lon, lat){
    var dem = ds.getDEM("softFine");
    var h = dem.sampleHeight(lon, lat);
    return h;
  }

  /* ---------------- 帧调度 / 性能预算 / 崩溃隔离 ---------------- */
  function drawFrameSafe(){
    if(!visible || !gl) return;
    var t0 = nowMs();
    try {
      /* 每次绘制先确认接口版本号：主线数据真源变了就丢弃派生缓存重建 */
      var ds = getDS();
      if(!ds) throw new Error("TerrainDataSource 在运行中不可用或 apiVersion 不符");
      var rev = ds.getRevision();
      if(rev !== sourceRevision){
        /* 主线数据真源变更：丢弃全部派生渲染缓存，按接口最新值重建（不存旧快照） */
        dropDerived();
        prepareFromInterface();
        buildMaskCanvas();
        buildWallMesh();
        fitView();
      }
      else { prepareFromInterface(); }
      renderGLScene();
      drawOverlayTo(ovCtx, glCanvas.width, glCanvas.height);
      frameCount++;
      refreshStatAttrs();
      if(!diagLogged){
        diagLogged = true;
        info("超细尖峰诊断：城 " + townCount + " · 路 " + roadCount + " · 网格 " + MESH_LEVELS[meshLevelIdx].name + " · 解码 " + decodeMsAtShow + "ms · 建面 " + (smoothBuildMs + meshBuildMs + texBuildMs) + "ms");
      }
    } catch(err){
      warn("渲染帧出错，自动关闭超细尖峰回 2D：" + ((err && err.message) || err));
      autoCloseTo2D("render-error", (err && err.message) || String(err));
      return;
    }
    var dt = nowMs() - t0;
    lastFrameMs = dt;
    if(dt > maxFrameMs) maxFrameMs = dt;
    var budgetNow = currentFrameBudget();
    var slow = dt > budgetNow;
    if(slow){
      slowStreak++;
      if(slowStreak >= SLOW_FRAMES_TO_DEGRADE){
        slowStreak = 0;
        if(meshLevelIdx < MESH_LEVELS.length - 1){
          meshLevelIdx++;
          degradeCount++;
          meshes = {};
          warn("单帧耗时连续 " + SLOW_FRAMES_TO_DEGRADE + " 帧超过预算 " + budgetNow + "ms（实测 " + dt.toFixed(1) + "ms），自动降低网格精度一档 → " + MESH_LEVELS[meshLevelIdx].name);
          toastSafe("超细尖峰：帧耗时过高，已自动降低网格精度一档");
          refreshStatAttrs();
          scheduleDraw();
        } else {
          warn("单帧耗时持续超过预算 " + budgetNow + "ms（实测 " + dt.toFixed(1) + "ms），自动关闭超细尖峰回 2D");
          autoCloseTo2D("frame-budget", "frame " + dt.toFixed(1) + "ms > budget " + budgetNow + "ms");
        }
      }
    } else slowStreak = 0;
    refreshStatAttrs();
  }
  function scheduleDraw(){
    if(!visible) return;
    if(rafId) return;
    rafId = requestAnimationFrame(function(){
      rafId = 0;
      drawFrameSafe();
    });
  }

  /* ---------------- 模式切换（唯一入口） ---------------- */
  function activateView(){
    var ds = getDS();
    if(!ds){ failAndReturn("api-missing", "TerrainDataSource 不可用或 apiVersion 不是 1"); return; }
    try {
      decodeMsAtShow = (ds.getDEM("softFine").decodeMs || 0);
      layoutStage();
      stageEl.style.display = "block";
      visible = true;
      setStageState("on");
      prepareFromInterface();          /* 先从接口现取真源 + 建派生缓存（DM/HS/HZ/边界取景前提） */
      if(!initGL()){
        failAndReturn("nogl", "本机 WebGL 不可用或初始化失败，已安全退回 2D");
        return;
      }
      fitView();
      frameSlowAutoClosed = false;
      diagLogged = false;
      refreshStatAttrs();
      setStageAttr("data-soft-last", "on");
      updateButton();
      scheduleDraw();
      toastSafe("超细尖峰柔化山体：开（按 4 或再点「尖峰」关；按 3 为原 2.5D）");
      info("超细尖峰已开启：城 " + townCount + " 路 " + roadCount + " 网格 " + MESH_LEVELS[meshLevelIdx].name + " renderer=" + rendererName);
    } catch(err){
      failAndReturn("data-error", (err && err.message) || String(err));
    }
  }
  function hideStage(){
    visible = false;
    if(stageEl) stageEl.style.display = "none";
    if(rafId && typeof cancelAnimationFrame === "function"){ cancelAnimationFrame(rafId); rafId = 0; }
    clearTimeout(zoomTimer);
    slowStreak = 0;
  }
  function exitSoftPeak(reason){
    token++;
    hideStage();
    setStageState("off");
    setStageAttr("data-soft-last", reason || "off");
    updateButton();
  }
  function failAndReturn(code, msg){
    warn("柔化拒绝启动/已退回 2D：" + msg);
    token++;
    mode = "2d";
    hideStage();
    setStageState("error");
    setStageAttr("data-soft-last", code || "error");
    setStageAttr("data-soft-error", msg || "");
    updateButton();
  }
  function autoCloseTo2D(code, msg){
    /* 自动降级/上下文丢失等「半路关闭」：不是启动被拒，状态记 off，原因记在 data-soft-last / data-soft-error */
    autoCloseCount++;
    warn("超细尖峰已自动关闭回 2D：" + msg);
    token++;
    mode = "2d";
    hideStage();
    setStageState("off");
    setStageAttr("data-soft-last", code || "auto-close");
    setStageAttr("data-soft-error", msg || "");
    updateButton();
  }
  function onContextLost(){
    warn("WebGL 上下文丢失（webglcontextlost），自动关闭超细尖峰回 2D 并释放资源");
    dropDerived();
    try { meshes = {}; wallInfo = null; colTex = null; progTer = null; progWall = null; } catch(e){}
    gl = null;
    autoCloseTo2D("contextlost", "webglcontextlost");
  }

  function setTerrainViewMode(target){
    target = (target === "mt25d" || target === "softPeak" || target === "2d") ? target : "2d";
    if(target === "softPeak"){
      var raw = rawDS();
      if(!raw || raw.apiVersion !== 1){
        try { ensureStage(); } catch(e){}
        failAndReturn("api-missing", "TerrainDataSource 不存在或 apiVersion 不是 1（当前 " + (raw ? raw.apiVersion : "undefined") + "），拒绝启动柔化");
        return false;
      }
      if(mode === "softPeak" && (visible || (stageEl && stageEl.getAttribute("data-soft-state") === "decoding"))){ /* 再按一次 4 = 关（含解码中取消） */
        mode = "2d";
        exitSoftPeak("toggle-off");
        toastSafe("超细尖峰柔化山体：关");
        return true;
      }
      mode = "softPeak";
      token++;
      var myToken = token;
      /* 开 4 时若 3 的 2.5D 正开着：先走原 toggleIso() 正常关掉 3 */
      try {
        if(typeof isoOn !== "undefined" && isoOn && typeof toggleIso === "function") toggleIso();
      } catch(e){ warn("关闭 2.5D 时出错（已忽略）：" + ((e && e.message) || e)); }
      var ds = getDS();
      var dem = ds.getDEM("softFine");
      if(!ensureStage()){ mode = "2d"; failAndReturn("no-stage", "无法创建柔化舞台 DOM"); return false; }
      updateButton();
      if(dem.status === "ready"){
        activateView();
        return true;
      }
      if(dem.status === "error"){
        mode = "2d";
        failAndReturn("decode-error", "300m 高程此前解码失败：" + dem.error);
        return false;
      }
      /* 异步解码：显示加载态，回调按令牌校验，切走/关闭后绝不再弹回 */
      layoutStage();
      stageEl.style.display = "block";
      visible = false;
      setStageState("decoding");
      info("超细尖峰：正在解码 300m 超细高程…");
      var cb = function(err){
        if(token !== myToken || mode !== "softPeak") return;   /* 已切走：丢弃结果，不弹回 */
        if(err){ mode = "2d"; failAndReturn("decode-error", err); return; }
        try { activateView(); } catch(e){ mode = "2d"; failAndReturn("activate-error", (e && e.message) || String(e)); }
      };
      dem.onReady(cb);
      dem.start();
      return true;
    }
    if(target === "mt25d"){
      /* 按 3：若超细尖峰开着先关掉它，再执行原 toggleIso()（与 v39.65 行为一致） */
      if(visible || mode === "softPeak" || stageEl && stageEl.getAttribute("data-soft-state") === "decoding"){
        exitSoftPeak("switch-to-mt25d");
      }
      mode = "mt25d";
      try { if(typeof toggleIso === "function") toggleIso(); } catch(e){ warn("toggleIso 出错：" + ((e && e.message) || e)); }
      mode = (typeof isoOn !== "undefined" && isoOn) ? "mt25d" : "2d";
      updateButton();
      return true;
    }
    /* target === '2d' */
    if(visible || mode === "softPeak"){ exitSoftPeak("to-2d"); }
    mode = "2d";
    try { if(typeof isoOn !== "undefined" && isoOn && typeof toggleIso === "function") toggleIso(); } catch(e){}
    updateButton();
    return true;
  }

  function getState(){
    return {
      module: MODULE_TAG, mode: mode, visible: visible, state: stageEl ? stageEl.getAttribute("data-soft-state") : "off",
      towns: townCount, roads: roadCount, softTowns: townScreen.length, revision: sourceRevision,
      mesh: MESH_LEVELS[meshLevelIdx].name, frameMs: +lastFrameMs.toFixed(1), frames: frameCount,
      degradeCount: degradeCount, autoCloseCount: autoCloseCount, renderer: rendererName, isSoftwareGL: isSoftwareGL,
      maxFrameMs: +maxFrameMs.toFixed(1), frameBudgetMs: currentFrameBudget(), decodeMs: decodeMsAtShow, smoothBuildMs: smoothBuildMs, meshBuildMs: meshBuildMs, texBuildMs: texBuildMs
    };
  }

  return Object.freeze({
    module: MODULE_TAG,
    version: 1,
    setMode: setTerrainViewMode,
    toggle: function(){ return setTerrainViewMode(mode === "softPeak" ? "2d" : "softPeak"); },
    getState: getState
  });
})();
/* RENDER_TERRAIN_SOFTEN v1 END */
