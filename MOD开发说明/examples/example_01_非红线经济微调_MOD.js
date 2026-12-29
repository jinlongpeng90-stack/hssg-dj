/* 示例 MOD 01：非红线经济微调（patchConfig 实战）
 * 适用版本：v39.65 及以上（官方插座 window.HSSG_MOD，apiVersion 为 1）
 * 预期现象：
 *   1. 非红线经济键 gateTaxGold（关隘商税基数，默认值 18）被覆盖为 36；开局 initGame 后仍保持 36（官方重放机制）。
 *   2. 只读默认快照 K_DEFAULT 完全不变（K_DEFAULT.gateTaxGold 仍为 18，且整棵对象深冻结）。
 *   3. 安全示范：本示例故意试改一次红线键 siegeNeed，官方插座会整包拒写返回 false，K.siegeNeed 仍为 2.2，不污染游戏。
 * 运行方式：可直接粘贴到游戏浏览器控制台运行；也可在页面加载前（initGame 首次执行前）注入运行。
 */
(function () {
  function boot() {
    if (!window.HSSG_MOD || window.HSSG_MOD.apiVersion !== 1) return false;

    /* 只读引用运行时 K 与默认快照 K_DEFAULT（只看不改它们的内部结构） */
    var K_REF = null;
    var KD_REF = null;
    try { K_REF = (typeof K !== "undefined") ? K : null; } catch (e) { K_REF = null; }
    try { KD_REF = (typeof K_DEFAULT !== "undefined") ? K_DEFAULT : null; } catch (e) { KD_REF = null; }

    var beforeVal = K_REF ? K_REF.gateTaxGold : null;
    var defaultVal = KD_REF ? KD_REF.gateTaxGold : null;

    /* ① 正式功能：用官方 patchConfig 修改一个非红线键（合法数字值） */
    var patchOk = window.HSSG_MOD.patchConfig({ gateTaxGold: 36 });

    /* ② 安全示范（含红线拒写保护演示）：故意试改受保护红线键 siegeNeed。
          预期返回 false（整包原子拒写，不写入任何键），K.siegeNeed 保持红线原值 2.2。 */
    var redRejectDemoResult = window.HSSG_MOD.patchConfig({ siegeNeed: 1 });
    var siegeNeedAfter = K_REF ? K_REF.siegeNeed : null;

    /* ③ 观测快照只写在示例自己的全局观测对象上，方便作者核对，不改游戏账本 S */
    window.__MOD_EX1__ = {
      loaded: true,
      beforeValue: beforeVal,
      defaultValue: defaultVal,
      patchResult: patchOk,
      valueAfterPatch: K_REF ? K_REF.gateTaxGold : null,
      kDefaultValueAfterPatch: KD_REF ? KD_REF.gateTaxGold : null,
      kDefaultFrozenTop: KD_REF ? Object.isFrozen(KD_REF) : false,
      redTryInput: { siegeNeed: 1 },
      redTryReturn: redRejectDemoResult,
      siegeNeedAfterRedTry: siegeNeedNowValue(K_REF, siegeNeedAfter)
    };
    return patchOk === true && redRejectDemoResult === false;
  }

  function siegeNeedNowValue(kObj, fallbackVal) {
    try {
      if (kObj && typeof kObj.siegeNeed === "number") return kObj.siegeNeed;
    } catch (e) {}
    return fallbackVal;
  }

  /* 插座就绪自启动器（多 MOD 共存安全版：共享同一个启动队列，互不覆盖 defineProperty 拦截器）：
     - 页面脚本前预注入：所有 MOD 把启动函数放进同一个队列，插座赋值瞬间依次执行，赶在首次 initGame 前；
     - 游戏已打开后控制台粘贴：window.HSSG_MOD 已存在，立即直接执行。 */
  function whenHssgModReady(cb) {
    if (window.HSSG_MOD && window.HSSG_MOD.apiVersion === 1) { cb(); return; }
    var q = window.__HSSG_MOD_PENDING_BOOTS__;
    if (!q) {
      q = [];
      Object.defineProperty(window, "__HSSG_MOD_PENDING_BOOTS__", { value: q, configurable: true, writable: true, enumerable: false });
      Object.defineProperty(window, "HSSG_MOD", {
        configurable: true,
        enumerable: true,
        get: function () { return undefined; },
        set: function (v) {
          Object.defineProperty(window, "HSSG_MOD", { value: v, writable: true, configurable: true, enumerable: true });
          var list = q.splice(0, q.length);
          for (var i = 0; i < list.length; i++) { try { list[i](); } catch (e) {} }
        }
      });
    }
    q.push(cb);
  }

  whenHssgModReady(function () { boot(); });
})();
