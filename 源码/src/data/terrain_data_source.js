/* v39.66 批5E：TerrainDataSource 只读数据适配接口（layer=data，manifest id=DATA_TERRAIN_SOURCE）
   契约来源：_批复/维护报告/M5_决策04 第二节 2.1 与 M5_决策06 第五节对齐裁定。
   - 每次调用 getter 时才回主线真源现取最新引用；只读 Proxy 拦截 set/deleteProperty/defineProperty，
     绝不对主线原数组/原对象 Object.freeze（避免冻死主线自己要改的账本），也不 slice()/深拷贝存数据快照。
   - 300m 高精度高程唯一一份来自构建期拼入的 DEM300_SOFT_DATA（_data_dem300_src.txt），异步解码，
     不阻塞主线程初始化；解码失败/长度不符/高度异常只置 error 状态，绝不往主线 TERR/S 塞假数据。
   - 本模块不挂 window.* 任何全局，使用方（同作用域 RENDER_TERRAIN_SOFTEN）直接读词法常量 TerrainDataSource。 */
const TerrainDataSource = (function(){
  "use strict";
  var API_VERSION = 1;

  /* ---------- 只读视图（代理按原对象缓存，不复制内容、不冻结原对象） ---------- */
  var proxyCache = new WeakMap();
  var ARR_MUTATORS = { push: 1, pop: 1, shift: 1, unshift: 1, splice: 1, sort: 1, reverse: 1, fill: 1, copyWithin: 1 };
  var TA_MUTATORS = { set: 1, fill: 1, copyWithin: 1, reverse: 1, sort: 1 };
  function isIndexKey(k){
    return typeof k === "string" && k !== "" && /^(0|[1-9]\d*)$/.test(k);
  }
  function roView(target){
    if(target === null || typeof target !== "object") return target;
    var hit = proxyCache.get(target);
    if(hit) return hit;
    var isArr = Array.isArray(target);
    var isTA = (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(target));
    var proxy;
    var handler = {
      get: function(t, k){
        if(typeof k === "symbol" || k === "constructor") return Reflect.get(t, k, t);
        var v = Reflect.get(t, k, t);
        if(typeof v === "function"){
          if(isArr && ARR_MUTATORS[k]){
            return function(){ throw new TypeError("TerrainDataSource 只读视图：禁止修改主线数组（" + k + "）"); };
          }
          if(isTA && TA_MUTATORS[k]){
            return function(){ throw new TypeError("TerrainDataSource 只读高度视图：禁止写入（" + k + "）"); };
          }
          return function(){ return roView(Reflect.apply(v, proxy, arguments)); };
        }
        if(v !== null && typeof v === "object") return roView(v);
        return v;
      },
      set: function(){ return false; },
      deleteProperty: function(){ return false; },
      defineProperty: function(){ return false; },
      setPrototypeOf: function(){ return false; },
      preventExtensions: function(){ return false; }
    };
    proxy = new Proxy(target, handler);
    proxyCache.set(target, proxy);
    return proxy;
  }

  /* ---------- 主线真源实时 getter（只在被调用那一刻取引用） ---------- */
  function getTowns(){ return roView(TOWNS.list); }
  function getRoads(){ return roView(ROADS); }
  function getTerrain(){ return roView(TERR); }
  function getBaseMap(){ return roView(BASE_MAP); }
  function getBounds(){ return roView(BASE_MAP.bounds); }
  function getStateSlice(){ return roView(S); }

  /* ---------- 数据版本号与变更订阅 ---------- */
  var revision = 1;
  var dataChangeSubs = [];
  function notifyDataChange(){
    var subs = dataChangeSubs.slice();
    for(var i = 0; i < subs.length; i++){ try { subs[i](revision); } catch(e){ console.warn("[TerrainDataSource] onDataChange 回调异常：" + (e && e.message || e)); } }
  }
  function bumpRevision(){ revision++; Promise.resolve().then(notifyDataChange); }
  function onDataChange(fn){
    if(typeof fn !== "function") return function(){};
    dataChangeSubs.push(fn);
    return function(){ var i = dataChangeSubs.indexOf(fn); if(i >= 0) dataChangeSubs.splice(i, 1); };
  }
  function sourceSig(){
    try {
      var tl = TOWNS.list, ol = BASE_MAP.outline || [];
      var s = tl.length + "|" + ROADS.length + "|" + (TERR.s ? TERR.s.length : 0) + "|" + (TERR.e ? TERR.e.length : 0) + "|" + ol.length;
      if(tl.length){
        var f = tl[0], l = tl[tl.length - 1];
        s += "|" + f.n + "," + f.lon + "," + f.lat + "|" + l.n + "," + l.lon + "," + l.lat;
      }
      return s;
    } catch(e){ return "err:" + String(e && e.message || e); }
  }
  var lastSig = null;
  function getRevision(){
    var sig = sourceSig();
    if(lastSig === null) lastSig = sig;
    else if(sig !== lastSig){ lastSig = sig; bumpRevision(); }
    return revision;
  }

  /* ---------- 主线 DEM25D（'main'，原位保留，继续供按 3 的原 2.5D 使用） ---------- */
  var mainDemFacade = Object.freeze({
    apiVersion: 1,
    which: "main",
    kind: "main",
    get meta(){ return roView(DEM25D.meta); },
    get b64(){ return DEM25D.b64; }
  });

  /* ---------- 300m 高精度高程（'softFine'，唯一一份 DEM300_SOFT_DATA，异步解码） ---------- */
  var softState = { status: "idle", ready: false, error: null, heights: null, maxObserved: 0, startedAt: 0, decodeMs: 0 };
  var readySubs = [];
  var softMeta = null;
  try {
    if(typeof DEM300_SOFT_DATA !== "undefined" && DEM300_SOFT_DATA && DEM300_SOFT_DATA.meta) softMeta = Object.freeze(DEM300_SOFT_DATA.meta);
  } catch(e){ softMeta = null; }

  function notifyReady(err){
    var subs = readySubs.slice();
    readySubs = [];
    for(var i = 0; i < subs.length; i++){ try { subs[i](err || null); } catch(e){ console.warn("[TerrainDataSource] onReady 回调异常：" + (e && e.message || e)); } }
  }
  function onReady(fn){
    if(typeof fn !== "function") return function(){};
    if(softState.status === "ready" || softState.status === "error"){
      setTimeout(function(){ try { fn(softState.status === "error" ? (softState.error || "decode error") : null); } catch(e){} }, 0);
      return function(){};
    }
    readySubs.push(fn);
    return function(){ var i = readySubs.indexOf(fn); if(i >= 0) readySubs.splice(i, 1); };
  }
  function failSoft(msg){
    softState.status = "error"; softState.ready = false; softState.error = String(msg);
    softState.heights = null;
    console.warn("[TerrainDataSource] 300m 高程解码失败：" + softState.error);
    notifyReady(softState.error);
  }
  async function decodeSoftFine(){
    var t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    try {
      if(typeof DEM300_SOFT_DATA === "undefined" || !DEM300_SOFT_DATA || !Array.isArray(DEM300_SOFT_DATA.parts)) throw new Error("DEM300_SOFT_DATA 未加载或缺少 parts 数组");
      var m = DEM300_SOFT_DATA.meta;
      if(!m || typeof m.nx !== "number" || typeof m.ny !== "number" || typeof m.qScale !== "number" || typeof m.step !== "number") throw new Error("DEM300 meta 缺少必要字段（nx/ny/qScale/step）");
      var joined = DEM300_SOFT_DATA.parts.join("");
      if(!joined || joined.length < 16) throw new Error("DEM300 parts 为空");
      if(typeof atob !== "function" || typeof DecompressionStream !== "function" || typeof Blob !== "function" || typeof Response !== "function") throw new Error("当前环境不支持 atob/DecompressionStream/Blob/Response，无法解码 300m 高程");
      var binStr = atob(joined);
      var bin = new Uint8Array(binStr.length);
      for(var i = 0; i < binStr.length; i++) bin[i] = binStr.charCodeAt(i) & 255;
      var stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate"));
      var rawBuf = await new Response(stream).arrayBuffer();
      var raw = new Uint8Array(rawBuf);
      var nx = m.nx, ny = m.ny, total = nx * ny;
      if(raw.length !== total * 2) throw new Error("DEM 解压长度不符：" + raw.length + "，期望 " + (total * 2) + "（nx*ny=" + total + "）");
      var H = new Uint16Array(total);
      var loBase = total;
      for(var y = 0; y < ny; y++){
        var row = y * nx;
        var acc = raw[loBase + row];
        H[row] = ((raw[row] << 8) | acc) * m.qScale;
        for(var x = 1; x < nx; x++){
          acc = (acc + raw[loBase + row + x]) & 255;
          H[row + x] = ((raw[row + x] << 8) | acc) * m.qScale;
        }
      }
      var mx = 0;
      for(var k = 0; k < total; k++){
        var v = H[k];
        if(!(v >= 0 && v <= 60000)) throw new Error("DEM 高度异常（非有限或越界），索引 " + k);
        if(v > mx) mx = v;
      }
      softState.heights = H; softState.maxObserved = mx;
      softState.status = "ready"; softState.ready = true; softState.error = null;
      softState.decodeMs = Math.round(((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now()) - t0);
      bumpRevision();
      notifyReady(null);
      return true;
    } catch(err){
      failSoft((err && err.message) || String(err));
      return false;
    }
  }
  function start(){
    if(softState.status === "ready" || softState.status === "decoding") return softDemFacade;
    softState.status = "decoding"; softState.error = null;
    softState.startedAt = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    Promise.resolve().then(decodeSoftFine);
    return softDemFacade;
  }
  function getHeights(){
    if(softState.status !== "ready" || !softState.heights) return null;
    return roView(softState.heights);
  }
  function sampleHeight(lon, lat){
    var H = softState.heights;
    if(!H || !softMeta) return NaN;
    var m = softMeta;
    var gx = (lon - m.lon0) / m.step, gy = (m.lat1 - lat) / m.step;
    if(!(gx >= 0 && gy >= 0 && gx < m.nx - 1 && gy < m.ny - 1)) return 0;
    var x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0;
    var i = y0 * m.nx + x0, n = m.nx;
    var a = H[i] * (1 - fx) + H[i + 1] * fx;
    var b = H[i + n] * (1 - fx) + H[i + n + 1] * fx;
    var out = a + (b - a) * fy;
    return (out === out && out !== Infinity && out !== -Infinity) ? out : NaN;
  }
  var softDemFacade = Object.freeze({
    apiVersion: 1,
    which: "softFine",
    kind: "softFine",
    meta: softMeta,
    get ready(){ return softState.ready === true; },
    get status(){ return softState.status; },
    get error(){ return softState.error; },
    get maxObserved(){ return softState.maxObserved; },
    get decodeMs(){ return softState.decodeMs; },
    isReady: function(){ return softState.ready === true; },
    start: start,
    onReady: onReady,
    getHeights: getHeights,
    sampleHeight: sampleHeight
  });

  /* getDEM(which)：'main' → 主线 DEM25D 只读信息视图；'softFine'（缺省也按 'softFine' 处理并已注明）→ 300m 唯一高精度视图 */
  function getDEM(which){
    if(which === "main") return mainDemFacade;
    if(which === undefined || which === null || which === "" || which === "softFine") return softDemFacade;
    console.warn("[TerrainDataSource] getDEM 不认识的参数：" + which + "（只接受 'main' 或 'softFine'；缺省按 'softFine'）");
    return softDemFacade;
  }

  return Object.freeze({
    apiVersion: API_VERSION,
    getTowns: getTowns,
    getRoads: getRoads,
    getTerrain: getTerrain,
    getBaseMap: getBaseMap,
    getBounds: getBounds,
    getStateSlice: getStateSlice,
    getDEM: getDEM,
    getRevision: getRevision,
    onDataChange: onDataChange
  });
})();
