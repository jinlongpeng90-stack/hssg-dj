/* 示例 MOD 02：自定义命令 + 扩展页签 + 动作按钮 + 安全钩子 组合实战
 * 适用版本：v39.65 及以上（官方插座 window.HSSG_MOD，apiVersion 为 1）
 * 包含四件事：
 *   1. registerOrderType("modEx2Patrol", handler)：注册示例命令，handler 返回 true 表示已消费出队。
 *      触发方式：在控制台执行 __MOD_EX2__.issuePatrol()（底层走官方 queueOrder 入队，扣 1 点默认政令（本旬结算政令回复公式为 S.cmd=min(2*S.cmdMax, S.cmd+S.cmdMax)，非简单回满），本旬结算 executeOrders 消费执行）。
 *   2. registerPanelTab({ id: "modEx2Obs", ... })：选中城池后，在「县衙/军营/集市」后出现「示例观测」页签。
 *   3. registerAction("modEx2Hello", fn) 与 "modEx2Boom"：在示例页签内放两个带 data-act 的按钮，
 *      第一个真点击会累加按钮计数，第二个故意抛错演示主线 try/catch 异常隔离（页面不会报错崩溃）。
 *   4. on(...) 安全钩子：监听 onInitGame / beforeSettle / afterSettle 三个白名单钩子并记录触发次数。
 * 观测数据都放在 window.__MOD_EX2__ 上（示例自己的观测对象），不改动 S 内部结构。
 */
(function () {
  function escapeHtmlLocal(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function boot() {
    if (!window.HSSG_MOD || window.HSSG_MOD.apiVersion !== 1) return false;
    var H = window.HSSG_MOD;

    var state = {
      loaded: false,
      orderType: "modEx2Patrol",
      orderRegOk: false,
      tabRegOk: false,
      actRegOk: false,
      actBoomRegOk: false,
      hookInitOk: false,
      hookBeforeOk: false,
      hookAfterOk: false,
      orderCalls: 0,
      lastOrderTag: null,
      btnClicks: 0,
      boomClicks: 0,
      hooks: { onInitGame: 0, beforeSettle: 0, afterSettle: 0 },
      issueResultLog: []
    };
    window.__MOD_EX2__ = state;

    /* ① 自定义命令类型：handler 收到命令对象 order；返回 true 由 executeOrders 消费出队 */
    state.orderRegOk = H.registerOrderType("modEx2Patrol", function (order) {
      state.orderCalls += 1;
      state.lastOrderTag = (order && order.tag != null) ? String(order.tag) : null;
      return true; /* 返回 true：本旬 executeOrders 执行后从队列移除 */
    });

    /* 给作者的触发示例函数：走官方 queueOrder 入队（与内置 19 类命令同一条结算链） */
    state.issuePatrol = function (tagText) {
      var qOk = queueOrder({ type: "modEx2Patrol", tag: tagText || ("示例巡逻" + (state.orderCalls + 1)) });
      state.issueResultLog.push(qOk);
      return qOk;
    };

    /* ② 扩展页签：id 不与原生 xianya/junying/jishi 冲突；render(city) 返回 HTML（城名先做转义示范）。
          时序保护：极早期预注入（刚拦截到 HSSG_MOD 赋值）时，引擎内层 CTAB_NAME 常量可能尚未初始化，
          此时 registerPanelTab 会安全返回 false 且不占用 id；因此在 DOMContentLoaded 再补试一次即可成功。 */
    var tabDef = {
      id: "modEx2Obs",
      label: "示例观测",
      title: "示例观测",
      render: function (city) {
        var cityName = (city && city.n) ? city.n : "未知";
        return '<div style="padding:8px;font-size:12px;line-height:1.8">'
          + '<div>示例页签 · 当前城市：' + escapeHtmlLocal(cityName) + '</div>'
          + '<div>累计执行示例命令：<span id="modEx2OrderTxt">' + state.orderCalls + '</span> 次</div>'
          + '<div style="margin-top:6px">'
          + '<button type="button" class="btn" data-act="modEx2Hello" style="margin-right:6px">示例按钮（已点 <span id="modEx2BtnTxt">' + state.btnClicks + '</span> 次）</button>'
          + '<button type="button" class="btn" data-act="modEx2Boom">测试抛错隔离</button>'
          + '</div></div>';
      }
    };
    state.tryRegisterTab = function () {
      if (state.tabRegOk) return true;
      var ok = H.registerPanelTab(tabDef);
      if (ok) state.tabRegOk = true;
      return ok;
    };
    state.tryRegisterTab();
    if (!state.tabRegOk && typeof document !== "undefined") {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function () { state.tryRegisterTab(); }, { once: true });
      } else {
        setTimeout(function () { state.tryRegisterTab(); }, 0);
      }
    }

    /* ③ 面板动作（放在 #panel 内的示例页签里即可被官方 data-act 委托捕获） */
    state.actRegOk = H.registerAction("modEx2Hello", function (btn) {
      state.btnClicks += 1;
      var n = document.getElementById("modEx2BtnTxt");
      if (n) n.textContent = String(state.btnClicks);
    });
    state.actBoomRegOk = H.registerAction("modEx2Boom", function (btn) {
      state.boomClicks += 1;
      throw new Error("示例 MOD 故意抛出的测试异常（应被官方插座隔离，不外抛）");
    });

    /* ④ 安全钩子：只注册白名单内三个；回调抛错也会被主线隔离 */
    state.hookInitOk = H.on("onInitGame", function () {
      state.hooks.onInitGame += 1;
    });
    state.hookBeforeOk = H.on("beforeSettle", function () {
      state.hooks.beforeSettle += 1;
    });
    state.hookAfterOk = H.on("afterSettle", function () {
      state.hooks.afterSettle += 1;
    });

    state.loaded = true;
    /* 注意：极早期预注入时页签会在 DOMContentLoaded 自动补注册（届时 state.tabRegOk 变为 true） */
    return state.orderRegOk && state.actRegOk && state.actBoomRegOk
        && state.hookInitOk && state.hookBeforeOk && state.hookAfterOk;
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
