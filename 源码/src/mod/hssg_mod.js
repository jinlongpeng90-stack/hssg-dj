/* 批5C-A1：官方 MOD 开放接口（apiVersion 1）与深冻结默认参数快照
   层归属：mod 层。对外唯一官方全局入口为末尾挂载的 MOD 插座对象（含 apiVersion 与五个方法），
   不额外挂载任何其他全局属性；命令注册底层复用批5B OrderRegistry 的同一注册表。
   深拷贝采用递归复制（不走 JSON 序列化），完整保留 K 内嵌套数组/对象与 Infinity 等字面数值。 */
const K_DEFAULT = (() => {
  const cloneVal = (v) => {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map((x) => cloneVal(x));
    const out = {};
    for (const k of Object.keys(v)) out[k] = cloneVal(v[k]);
    return out;
  };
  const freezeDeep = (v) => {
    if (!v || typeof v !== "object") return v;
    if (Object.isFrozen(v)) return v;
    for (const k of Object.keys(v)) freezeDeep(v[k]);
    return Object.freeze(v);
  };
  return freezeDeep(cloneVal(K));
})();

const HSSG_MOD_CORE = (() => {
  const RED_KEYS = ["siegeNeed", "starveNeed", "siegeWeaken", "siegeCap", "junReliefRate", "junReliefKeep", "retreatLoss"];
  const FORBID_KEYS = ["__proto__", "constructor", "prototype"];
  const BUILTIN_ACTS = ["tax", "relief", "suppress", "queueOrder", "setGuard", "openRecruit", "conscriptJun", "disbandCity", "openMarch", "openPassMove", "pick", "gatherAll", "gather", "talkGen", "hireGen", "searchHere", "campHere"];
  const BUILTIN_TABS = ["xianya", "junying", "jishi"];

  /* 闭包私有状态：外部不通过 HSSG_MOD 六键直接改写 */
  const modConfigOverrides = Object.create(null);
  const modActions = Object.create(null);
  const modPanelTabs = [];
  const modPanelTabIds = Object.create(null);
  const hooks = { beforeSettle: [], afterSettle: [], onInitGame: [] };

  const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
  const cloneVal = (v) => {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map((x) => cloneVal(x));
    const out = {};
    for (const k of Object.keys(v)) out[k] = cloneVal(v[k]);
    return out;
  };
  const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  /* 纯对象判定：原型必须是 Object.prototype 或 null（天然排除 DOM、Date、Map、类实例） */
  const isPlainObject = (v) => {
    try {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const proto = Object.getPrototypeOf(v);
      return proto === Object.prototype || proto === null;
    } catch (e) { return false; }
  };

  /* 严格按口令白名单校验参数值：有限 number / string / boolean / 纯对象 / 数组；
     拒绝 null、undefined、函数、NaN/Infinity、DOM 节点、循环引用、危险键名，异常一律安全返回 false。 */
  const isValidDataValue = (v, anc) => {
    try {
      if (typeof v === "number") return Number.isFinite(v);
      if (typeof v === "string" || typeof v === "boolean") return true;
      if (!v || typeof v !== "object") return false;
      if (anc.indexOf(v) !== -1) return false;
      const nextAnc = anc.concat([v]);
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) {
          if (!(i in v)) return false;
          if (!isValidDataValue(v[i], nextAnc)) return false;
        }
        return true;
      }
      if (!isPlainObject(v)) return false;
      const ks = Object.keys(v);
      for (let i = 0; i < ks.length; i++) {
        const k = ks[i];
        if (FORBID_KEYS.indexOf(k) !== -1) return false;
        if (!isValidDataValue(v[k], nextAnc)) return false;
      }
      return true;
    } catch (e) { return false; }
  };

  /* 参数扩展：含保护红线键整包拒写（不写任何键、不污染 K_DEFAULT）并返回 false */
  const patchConfig = (patchObj) => {
    try {
      if (!isPlainObject(patchObj)) return false;
      const keys = Object.keys(patchObj);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (RED_KEYS.indexOf(k) !== -1 || FORBID_KEYS.indexOf(k) !== -1) return false;
        if (!isValidDataValue(patchObj[k], [])) return false;
      }
      for (let j = 0; j < keys.length; j++) {
        const key = keys[j];
        K[key] = cloneVal(patchObj[key]);
        modConfigOverrides[key] = cloneVal(patchObj[key]);
      }
      return true;
    } catch (e) { return false; }
  };

  /* 命令扩展：复用 OrderRegistry.register，沿用默认拒覆盖契约（内置 19 键与已注册键不可覆盖） */
  const registerOrderType = (type, handler) => {
    try {
      if (typeof type !== "string" || !type || typeof handler !== "function") return false;
      return OrderRegistry.register(type, handler, { builtin: false }) === true;
    } catch (e) { return false; }
  };

  /* 界面动作：拒内建 17 动作名与危险键名、拒同名覆盖 */
  const registerAction = (name, fn) => {
    try {
      if (typeof name !== "string" || !name || typeof fn !== "function") return false;
      if (BUILTIN_ACTS.indexOf(name) !== -1 || FORBID_KEYS.indexOf(name) !== -1) return false;
      if (hasOwn(modActions, name)) return false;
      modActions[name] = fn;
      return true;
    } catch (e) { return false; }
  };

  /* 扩展页签：拒原生三页签与重复 id、要求 render 为函数；label 转义、id 校验字符安全 */
  const registerPanelTab = (tabDef) => {
    try {
      if (!isPlainObject(tabDef)) return false;
      const id = tabDef.id;
      if (typeof id !== "string" || !id) return false;
      if (/["'<>\s]/.test(id) || FORBID_KEYS.indexOf(id) !== -1) return false;
      if (BUILTIN_TABS.indexOf(id) !== -1) return false;
      if (typeof CTAB_NAME !== "undefined" && hasOwn(CTAB_NAME, id)) return false;
      if (hasOwn(modPanelTabIds, id)) return false;
      if (typeof tabDef.render !== "function") return false;
      const labelRaw = tabDef.label || tabDef.title || tabDef.id;
      const labelStr = String(labelRaw);
      modPanelTabIds[id] = true;
      modPanelTabs.push({ id: id, label: labelStr, render: tabDef.render });
      CTAB_NAME[id] = labelStr;
      return true;
    } catch (e) { return false; }
  };

  /* 流程安全钩子：只开 beforeSettle / afterSettle / onInitGame 三个白名单 */
  const on = (hookName, fn) => {
    try {
      if (hookName !== "beforeSettle" && hookName !== "afterSettle" && hookName !== "onInitGame") return false;
      if (typeof fn !== "function") return false;
      hooks[hookName].push(fn);
      return true;
    } catch (e) { return false; }
  };

  /* ===== 以下仅供主线模板内部挂点调用（不占 MOD 插座对象的键） ===== */
  /* initGame 开头：先从 K_DEFAULT 深拷贝重置 K 原地键值，再重放 MOD 已声明参数覆盖 */
  const resetKAndReplay = () => {
    for (const k of Object.keys(K)) {
      if (!hasOwn(K_DEFAULT, k)) delete K[k];
    }
    for (const k of Object.keys(K_DEFAULT)) {
      K[k] = cloneVal(K_DEFAULT[k]);
    }
    for (const k of Object.keys(modConfigOverrides)) {
      K[k] = cloneVal(modConfigOverrides[k]);
    }
  };

  /* 钩子逐个执行并独立隔离异常（不外抛、不写控制台错误，防止污染 pageErrors） */
  const fireHook = (name) => {
    const list = hooks[name];
    if (!list || !list.length) return;
    for (let i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) {}
    }
  };

  /* 面板 data-act 兜底分发：仅命中已注册 MOD 动作才调用，内建动作不会重复触发 */
  const runAction = (a, btn) => {
    if (typeof a !== "string" || !a || !hasOwn(modActions, a)) return false;
    try { modActions[a](btn); } catch (err) {}
    return true;
  };

  /* 零 MOD 时返回空串，保证原生 barHtml 与原版逐字节全等 */
  const extraTabsBarHtml = () => {
    if (!modPanelTabs.length) return "";
    let s = "";
    for (let i = 0; i < modPanelTabs.length; i++) {
      const t = modPanelTabs[i];
      s += '<button class="btn" data-ctab="' + t.id + '">' + escapeHtml(t.label) + '</button>';
    }
    return s;
  };

  const renderTabHtml = (t, cityObj) => {
    try { return String(t.render(cityObj)); } catch (e) { return "MOD 页签渲染异常（已隔离）"; }
  };
  const appendExtraTabPanels = (freshArr, cityObj) => {
    if (!modPanelTabs.length || !Array.isArray(freshArr)) return;
    for (let i = 0; i < modPanelTabs.length; i++) {
      const t = modPanelTabs[i];
      freshArr.push({ html: '<div data-cpanel="' + t.id + '" style="display: none;">' + renderTabHtml(t, cityObj) + '</div>' });
    }
  };

  const api = {
    apiVersion: 1,
    patchConfig,
    registerOrderType,
    registerAction,
    registerPanelTab,
    on
  };

  return { api, resetKAndReplay, fireHook, runAction, extraTabsBarHtml, appendExtraTabPanels };
})();

const HSSG_MOD_IMPL = HSSG_MOD_CORE.api;
window.HSSG_MOD = HSSG_MOD_IMPL;
