# 《话说三国》MOD 开发说明

> 适用版本：v39.65 及后续沿用 `window.HSSG_MOD`（`apiVersion: 1`）的主线版本（v39.65 已于 2026-12-26 16:40:59 上线，release `7723529846861008160`）。
> 换行约定：本说明与 `examples/` 下示例 MOD 源文件统一使用 **CRLF（\r\n）换行，裸 LF = 0**，UTF-8 编码。
> 读者对象：想做 MOD 的玩家和作者（不需要懂引擎底层源码，照着本文的接口和例子做就能跑）。
> 验证状态：正式公开定稿。由豆姐在批5D-A1 验收中独立核验并隔离复跑通过（接口六键、`K_DEFAULT` 深冻结、19 种注册命令、17 个内建动作、事件 8＋3、示例单注/双注/红线拒写、文档—源码清单与签名单元逐项自动比对全过）；定稿落位于仓库根公开目录 `MOD开发说明/`，与测试夹具 `iso/mod_qa/` 和草稿目录 `main/mod_docs/` 分开。

---

## 一、什么是 MOD，为什么要用官方插座

大白话说，**MOD 就是你自己写的一小段 JavaScript 代码**，用来调整游戏里的参数、加自己的命令类型、加面板按钮或页签，或者在一些固定时机（开局、每旬结算前后）跑一点自己的小逻辑。

游戏从 `v39.64` 起提供了一个官方统一插座：**`window.HSSG_MOD`**（源码位于 `网页原型/src/mod/hssg_mod.js`）。用官方插座的好处是：

1. **不用改主程序源码**：主程序该怎么更新还怎么更新，你的 MOD 作为独立脚本在页面里运行即可。
2. **改配置不碰坏默认底稿**：游戏有一份只读的默认配置底稿 `K_DEFAULT`（深冻结，永远改不动）。你的改动写进当前生效配置 `K`，官方会自动记住你声明过的覆盖项，每次重新开局 `initGame` 时自动重置 `K` 再重放你的覆盖项。
3. **出错了不会把游戏搞崩**：`on` 钩子和 `registerAction` 回调外面都包了主线的 `try { ... } catch (e) {}` 隔离保护，你的回调里万一写错抛异常，游戏本局结算和原生按钮照常工作。

### 最重要的时序常识：`initGame` 前注入挂载

游戏打开网页时，引擎会自动执行第一次 `initGame()`（正式开局建账）。因此 MOD 代码的挂载时机决定了钩子能不能赶上第一局：

- **时机 A：在首次 `initGame()` 之前注入（推荐，适合扩展预注入 / Puppeteer `evaluateOnNewDocument`）**
  在网页脚本还没跑的时候先把你的脚本塞进去。但这一刻 `window.HSSG_MOD` 还没被引擎创建出来，所以你的 MOD 要先“等插座出现”（示例 MOD 顶部已经写好了一个十几行的“插座就绪自启动器”：一旦发现 `window.HSSG_MOD` 被赋值，当场同步执行你的注册代码）。这样能保证：
  - `on("onInitGame", fn)` 在**第一局开局末尾**就能触发；
  - 你调 `patchConfig` 声明的覆盖项会被记入 `modConfigOverrides`，第一局 `initGame` 重置 `K` 后自动重放生效；
  - `registerOrderType`、`registerAction` 在这一刻同步注册也会成功；只有 `registerPanelTab` 因为内部要读引擎后面才声明的 `CTAB_NAME` 常量，极早期同步调用会安全返回 `false`，按 **2.5 节末尾**的方法放到 `DOMContentLoaded` 自动补注册即可（不影响后续任何一局显示）。
- **时机 B：游戏已经打开后，在浏览器控制台粘贴或点书签脚本运行**
  此时 `window.HSSG_MOD` 已经存在，`whenHssgModReady` 自启动器会立刻执行你的代码：
  - `patchConfig(...)` **立即写进当前正在用的 `K`**，马上生效；
  - `registerOrderType` / `registerAction` / `registerPanelTab` **立即注册成功**（如果当前面板正开着城池详情，切一下别的页签或重新点一下城池就能看到新页签按钮）；
  - **`on("onInitGame", fn)` 不会因为你在开局后才注册就补跑第一局！** 它会在下一次执行 `initGame()`（重新开局）时才触发。需要首局触发的话，请改用时机 A 注入。

---

## 二、`window.HSSG_MOD` 六个键逐一讲清楚

先看六键总览（这就是 `window.HSSG_MOD` 上全部公开键，一个不多一个不少）：

<!-- CONTRACT_LIST:apiKeys -->
```text
apiVersion
patchConfig
registerOrderType
registerAction
registerPanelTab
on
<!-- /CONTRACT_LIST -->
```

### 2.1 `apiVersion`（只读版本号）

- 值：`1`（数字）。
- 作用：让你的 MOD 先判断插座版本对不对：`if (!window.HSSG_MOD || window.HSSG_MOD.apiVersion !== 1) return;`。

### 2.2 `patchConfig(patchObj)` —— 改配置参数

<!-- CONTRACT_SIG:patchConfig -->
```js
window.HSSG_MOD.patchConfig(patchObj)  // 返回 true（全部写入成功） 或 false（整包拒绝，一个字都没写）
```

- **参数要求**：`patchObj` 必须是一个**普通纯对象**（用 `{}` 字面量创建，或原型为 `null` 的对象；**不能是数组、Date、Map、类实例、DOM 元素**）。空对象 `{}` 合法，返回 `true`。
- **值允许什么类型**（递归检查对象和数组里的每一个值）：
  - 有限数字 `number`（**拒绝 `NaN`、`Infinity`、`-Infinity`**）；
  - 字符串 `string`、布尔 `boolean`；
  - 非稀疏数组（不能有空洞 `[1, , 3]`）；
  - 嵌套的普通纯对象。
- **值拒绝什么**（只要碰到任意一个，整包返回 `false`）：
  - **`null`** 和 **`undefined`**（注意：当前实现明确拒绝 `null` 和 `undefined`，想表达“没有”请用空字符串 `""` 或约定的数值）；
  - 函数 `function`、循环引用（自己套自己）、DOM 节点、日期 `Date`、正则、`Map`、`Set`、自定义类实例。
- **键名黑名单（防原型链污染）**：任何一层对象里出现下面 3 个键名，整包拒写返回 `false`：

<!-- CONTRACT_LIST:forbidKeys -->
```text
__proto__
constructor
prototype
<!-- /CONTRACT_LIST -->
```

- **7 个红线保护键（绝对不让 MOD 改）**：只要 `patchObj` 顶层键里包含下面 7 个中的任意一个，**整包原子拒写**，返回 `false`：

<!-- CONTRACT_LIST:redKeys -->
```text
siegeNeed
starveNeed
siegeWeaken
siegeCap
junReliefRate
junReliefKeep
retreatLoss
<!-- /CONTRACT_LIST -->
```

  这 7 个键对应老板定死的战争平衡底线（围城门槛 `siegeNeed=2.2`、断粮门槛 `starveNeed=1.3`、攻城削弱 `siegeWeaken=0.10`、削弱上限 `siegeCap=0.40`、郡级救援比例 `junReliefRate=0.25`、郡级救援保留 `junReliefKeep=800`、溃退折损 `retreatLoss=0.10`），改了就会破坏核心玩法底线。

- **混合包原子拒写（很重要）**：
  `patchConfig` 会**先把整包所有键和值全部检查一遍**，只要有一个键踩红线、踩黑名单或值不合法，立刻 `return false`，**前面那些本来合法的键也一个都不会写进 `K`，也不会污染 `K_DEFAULT` 和重放记录**。
  举例：`patchConfig({ gateTaxGold: 30, siegeNeed: 1 })` 返回 `false`，`K.gateTaxGold` 保持原值不变，**不会变成 30**。
- **写入与重放机制**：
  - 全部检查通过后，对每个键执行 `K[key] = 深拷贝(值)`，同时把覆盖项深拷贝记进内部 `modConfigOverrides`（重放清单），返回 `true`。
  - **`K_DEFAULT` 深冻结永不改**：`K` 和 `K_DEFAULT` 不是同一个对象（`K !== K_DEFAULT`），`K_DEFAULT` 本身以及它里面所有嵌套对象、数组都被 `Object.freeze` 冻结了，谁改它都不会生效。
  - **跨 `initGame` 重放（`resetKAndReplay` 精确规则）**：每次执行 `initGame` 开头时，引擎会依次做三件事：① 删掉 `K` 上所有不在 `K_DEFAULT` 里的多余键（**注意：只要某键曾通过 `patchConfig` 声明过，就会记入 `modConfigOverrides` 重放清单，第三步会被重新写回 `K` 保留生效**）；② 把 `K_DEFAULT` 的所有键深拷贝写进 `K`（恢复所有被直接改脏的默认值）；③ 把 `modConfigOverrides` 里所有 MOD 通过 `patchConfig` 声明过的覆盖项**逐键重新写回 `K`**，最后在 `initGame` 末尾触发 `onInitGame` 钩子。
  - 大白话总结：**绕过 `patchConfig` 直接改 `K.xxx = ...` 塞进去的脏键脏值，重开一局会被清零/恢复默认；而通过 `patchConfig` 正式声明的覆盖项（包括 `K_DEFAULT` 原本没有的自定义新键），重开后会作为已声明配置保留重放。**
  - 小提醒：`patchConfig` 本身不检查“这个键名是不是 `K_DEFAULT` 里已有的键”。如果你拼错键名（比如把 `gateTaxGold` 拼成 `gateTaxGld`），它会当新键写进 `K` 但不产生你想要的效果。所以**只改 `K_DEFAULT` 里本来就有的非红线键**（查阅方法见第五节）。
  - 跨 `initGame` 重放顺序按你调用 `patchConfig` 的先后顺序叠加；如果同一个键先后声明了两次，后声明的值覆盖先声明的。

### 2.3 `registerOrderType(type, handler)` —— 注册自己的命令类型

<!-- CONTRACT_SIG:registerOrderType -->
```js
window.HSSG_MOD.registerOrderType(type, handler)  // 返回 true（注册成功） 或 false（参数不合法/已存在，不覆盖）
```

- `type`：非空字符串（比如 `"myPatrol"`），不能和内置 19 个命令类型重名，也不能和别的 MOD 已注册的 `type` 重名。
- `handler`：函数，签名是 `function handler(order) { ... return true; }`。`order` 就是这条命令入队时的那个对象（比如 `{ type: "myPatrol", tag: "第一队" }`）。
- 底层与内置 19 类命令**共用同一条官方结算链**：
  `queueOrder(o)` 入队（扣政令、推进 `S.orders` 队列） → 每旬 `settle()` 执行到 `executeOrders()` 阶段（在 `supplyPhase` 之后、`retreatPhase` 之前） → 逐条调用 `runOrder(o)` → `OrderRegistry.run(o.type, o)` → 调用你的 `handler(o)`。
- **返回值决定出不出队（`executeOrders` 真实规则）**：
  ```js
  // executeOrders 的真实逻辑等价于：
  S.orders.forEach(o => { const ok = runOrder(o); if (!ok) left.push(o); });
  S.orders = left;
  ```
  - 你的 `handler` **返回 `true`（或任何真值 truthy）**：表示这条命令执行完了，本旬结算后从 `S.orders` **移出（消费出队）**。
  - 你的 `handler` **返回 `false`（或 `undefined` 等假值 falsy）**：表示没执行成，会被放回临时数组 `left` **留在队列里**（不过每旬结算末尾主线还会清空 `S.orders = []`，留在队列里也不会跨旬保留到下一旬）。
  - 如果某个 type 根本没注册，`OrderRegistry.run` 返回 `false`，命令不会被 handler 执行。
- **`queueOrder` 费用与日志真相（MOD 作者必知）**：
  - `queueOrder(o)` 首先看 `S.over`（游戏已结束则返回 `false`），再算政令费用 `orderCost(o)`：主线 `orderCost` 对不认识的自定义 `type` 默认走 `COST[o.type] ?? 1`，也就是**默认扣 1 点政令**（本期插座**没有开放自定义政令费用的接口**）。若 `S.cmd < 1` 会弹“政令不足”并返回 `false` 不入队；政令够就扣政令、推进 `S.orders`、写一条日志并返回 `true`。
  - 日志文字 `orderText(o)` 对自定义 `type` 的 `default` 分支直接 `return o.type`，所以入队日志会显示类似 `myPatrol（入本旬军令）`。
  - **本旬扣政令后 `S.cmd` 的真实结算公式**：`settle()` 先执行 `executeOrders()` 消费命令，随后执行 `S.cmd = Math.min(S.cmdMax * 2, S.cmd + S.cmdMax)`（每旬补回相当于当前政令上限 `S.cmdMax` 的数量，但最多封顶攒到 **`2 * S.cmdMax`**，**不是**直接回满成 `S.cmdMax`！`S.cmd = S.cmdMax` 只发生在 `initGame` 开局初始化时）。所以如果入队前政令已经接近或达到 `2*S.cmdMax` 封顶值，扣掉 1 点政令后在当旬末结算回复时会被封顶补满，`meta.cmd` 在旬末看不出差值；在政令未满的旬里则会真实少 1 点。另外每旬结算末尾主线会执行 `S.orders = []` 清空队列。
  - 想让命令在**当旬结算时就被执行消费**，正确的时机是在**本旬 `settle()` 调用之前**入队（例如在你自己的 `beforeSettle` 钩子里按需 `queueOrder(...)`，或者在两次 `settle` 之间由按钮/控制台调用 `queueOrder`）。

### 2.4 `registerAction(name, fn)` —— 注册面板按钮动作

<!-- CONTRACT_SIG:registerAction -->
```js
window.HSSG_MOD.registerAction(name, fn)  // 返回 true（注册成功） 或 false（重名/内建名/参数不合法）
```

- `name`：非空字符串，不能是下面 **17 个内建动作名**（撞了直接返回 `false`），也不能是 `__proto__` / `constructor` / `prototype`，不能和别人已注册的 MOD 动作重名。
- `fn`：函数，主线调用时会传给你**被点击的那个按钮 DOM 元素**：`fn(btn)`。你可以用 `btn` 修改按钮自己的文字、属性或同页面板里的提示元素。
- **内建 17 个 `data-act` 动作名清单**（不可占用）：

<!-- CONTRACT_LIST:builtinActs -->
```text
tax
relief
suppress
queueOrder
setGuard
openRecruit
conscriptJun
disbandCity
openMarch
openPassMove
pick
gatherAll
gather
talkGen
hireGen
searchHere
campHere
<!-- /CONTRACT_LIST -->
```

- **怎么让你的 `data-act` 按钮能被点到（触发链真相）**：
  主线在**城池面板容器 `#panel`** 上绑了一个点击委托 `onCityPanelDelegateClick`，它只认 `#panel` 内部匹配的 CSS 选择器：
  `button[data-ctab], button[data-act], a[data-act], span[data-act]`
  并且要求：① 按钮确实在 `#panel` 里面（`panel.contains(btn)` 为真）；② 按钮没有 `disabled` 属性。
  所以：
  - **最稳的做法**：把 `<button type="button" class="btn" data-act="你的名字">文字</button>` 放在你自己 `registerPanelTab` 注册的页签 `render()` 返回的 HTML 里（示例 MOD 2 就是这么做的，因为页签内容就渲染在 `#panel` 里面）。
  - 如果你把带 `data-act` 的按钮放到弹窗 `#dlg` 或网页别的角落，它不在 `#panel` 内，**不会触发** `onCityPanelDelegateClick`。
  - 点了按钮以后，主线**不会自动帮你调用 `render()` 刷新面板**（内建动作有些自己内部会 `render()`，MOD 动作只调你的 `fn(btn)`）。想改界面显示，请在 `fn(btn)` 里自己更新相关元素的 `textContent`，或在下一次 `afterSettle` / 切换页签时刷新。
- **异常隔离**：`fn(btn)` 如果抛异常，主线 `HSSG_MOD_CORE.runAction` 内部的 `try { ... } catch (err) {}` 会把它接住吞掉，不会冒泡成浏览器报错（`pageerror` 为空），也不会影响原生按钮。

### 2.5 `registerPanelTab(tabDef)` —— 在城池面板加一个扩展页签

<!-- CONTRACT_SIG:registerPanelTab -->
```js
window.HSSG_MOD.registerPanelTab(tabDef)  // 返回 true（注册成功） 或 false（校验失败/重名）
```

- `tabDef` 必须是一个纯对象，包含：
  - `id`（必填）：非空字符串，**不能含英文双引号 `"`、单引号 `'`、尖括号 `< >` 或任何空白字符**；不能是 `__proto__` / `constructor` / `prototype`；**不能和原生 3 个页签 id 重名，也不能和已注册过的 MOD 页签 `id` 重名**（重名返回 `false`，绝不覆盖别人）。
  - `label` 或 `title`（选填）：页签按钮上显示的中文名字。取值规则是 `tabDef.label || tabDef.title || tabDef.id`，转成字符串后**主线会帮你做 HTML 转义**（防止按钮文字里夹带 `<script>` 等恶意标签），再拼成 `<button class="btn" data-ctab="你的id">转义后的名字</button>`，排在原生「县衙 / 军营 / 集市」三个按钮后面。
  - `render`（必填）：函数 `function render(city) { return "<div>HTML内容</div>"; }`。`city` 参数就是当前正在查看的那座城池对象（城名在 `city.n` 等字段里）。它返回的 HTML 字符串会被放进页签面板 `<div data-cpanel="你的id" style="display: none;">...</div>` 中（初始隐藏，点页签按钮时主线负责切换显示和按钮高亮）。
- 校验条件还有一条：当前环境必须存在 `typeof render === "function"`（正常游戏页面都满足）。
- **原生 3 个页签 id 避名清单**：

<!-- CONTRACT_LIST:builtinTabs -->
```text
xianya
junying
jishi
<!-- /CONTRACT_LIST -->
```

- **两个安全细节**：
  1. `label` 主线已转义，但 **`render(city)` 返回的 HTML 主线是原样插入 DOM 的，不会替你转义！** 如果你把 `city.n`、武将名或玩家输入拼进 HTML，请务必自己先做一次 HTML 转义（把 `& < > " '` 转掉，示例 MOD 2 里有现成的 5 行 `escapeHtmlLocal` 函数直接抄）。
  2. `render(city)` 里如果抛异常，主线会接住并在这个页签里显示固定提示文字 `MOD 页签渲染异常（已隔离）`，不会把整个城池面板搞崩。

- **预注入极早期调用 `registerPanelTab` 的时机提醒（实测发现的源码真相）**：
  主线引擎把 `window.HSSG_MOD` 挂载在代码很靠前的位置（模板 L1157 模块段），而原生页签名映射常量 `const CTAB_NAME = {...}` 在引擎模板 **L5409** 才声明初始化；`registerPanelTab` 内部要用 `typeof CTAB_NAME !== "undefined" && hasOwn(CTAB_NAME, id)` 检查与原生页签撞名。
  在 JavaScript 里，`const` 声明执行之前的 `typeof` 会触发 TDZ（暂时性死区）`ReferenceError`——该错误会被 `registerPanelTab` 外层 `try/catch` 安全接住并**返回 `false`（且此时还没有写 `modPanelTabIds`，不会占用这个 id）**。
  因此：
  - 如果你用「`window.HSSG_MOD` 赋值拦截器」在极早期同步自启，**`patchConfig`、`registerOrderType`、`registerAction`、`on` 在这一刻同步调用都已实测成功**（因为它们依赖的 `K`、`OrderRegistry` 都在插座之前初始化）；**唯独 `registerPanelTab` 建议放到 `DOMContentLoaded`（或游戏已打开的控制台里）再调**，此时 `CTAB_NAME` 早已初始化，必返回 `true`。
  - `registerPanelTab` 失败返回 `false` **不会污染占用 `id`**（所有 `return false` 都在写占用标记之前），所以可以安全延迟重试。随附示例 MOD 2 里已写好现成的幂等补注册函数 `tryRegisterTab()`（先试一次，`false` 则自动在 `DOMContentLoaded` 补试，成功一次后不再重试），可直接照搬。

### 2.6 `on(hookName, fn)` —— 订阅安全钩子

<!-- CONTRACT_SIG:on -->
```js
window.HSSG_MOD.on(hookName, fn)  // 返回 true（注册成功） 或 false（不在白名单/参数不合法）
```

- **钩子名白名单（只有这 3 个，其它名字一律返回 `false`）**：

<!-- CONTRACT_LIST:hookNames -->
```text
beforeSettle
afterSettle
onInitGame
<!-- /CONTRACT_LIST -->
```

- **三个钩子什么时候触发、注意什么（精确源码位置真相）**：
  | 钩子名 | 触发位置 | 触发规律与边界提醒 |
  |---|---|---|
  | `beforeSettle` | `settle()` 函数**最开头第一句**（在 `if (S.over) return;` 判断之前） | 每次调用 `settle()` 都会先触发它，**哪怕本局已经结束 `S.over === true` 也会触发**（触发后 `settle` 才因 `S.over` 直接返回）。适合做结算前的准备（例如按需 `queueOrder` 入队）。 |
  | `afterSettle` | `settle()` **正常跑到末尾、闭合大括号之前**（`executeOrders` 已跑完、`S.cmd = Math.min(S.cmdMax * 2, S.cmd + S.cmdMax)` 政令回复已做完之后） | **只有本旬结算正常跑完才触发**。如果开局就 `S.over === true` 提前 `return` 了，本次 `afterSettle` **不会触发**。适合读取本旬结算后的新结果做统计。 |
  | `onInitGame` | `initGame()` 函数**末尾、`return S` 之前**（`S.cmd` 已回满、武将已初始化、开局日志已写入之后） | 每次 `initGame` 跑完触发一次。**必须在 `initGame` 执行前注册才会触发**；开局后才注册的 MOD 赶不上第一局，要等下次重新开局。 |

- 钩子调用方式：主线用 `fn()` **无参数调用**你的回调（想读游戏状态请在回调里自己读 `S`、 `K`，但遵守军规不要乱改）。
- 每个钩子回调都被主线独立包在自己的 `try { list[i](); } catch (e) {}` 里：**一个 MOD 的钩子抛错不会挡住其它 MOD 的同名钩子，也不会中断游戏结算，更不会污染 `pageErrors` 或 `console.error`**。

---

## 三、最小可跑 MOD 完整代码 + 怎么挂载运行

下面这段是最小可跑 MOD（复制保存为 `my_first_mod.js` 即可直接运行）：开局后把关隘商税基数 `gateTaxGold` 从默认 18 调成 25（非红线键），并统计每旬正常结算次数：

```js
(function () {
  function startMyMod() {
    var H = window.HSSG_MOD;
    if (!H || H.apiVersion !== 1) return false;

    // 1. 改一个非红线配置：K_DEFAULT.gateTaxGold 默认是 18，改成 25
    var ok = H.patchConfig({ gateTaxGold: 25 });

    // 2. 订阅安全钩子（回调里只做计数/只读展示，不改 S 内部结构）
    window.__MY_MOD_COUNT__ = { initCount: 0, settleCount: 0, patchOk: ok };
    H.on("onInitGame", function () { window.__MY_MOD_COUNT__.initCount += 1; });
    H.on("afterSettle", function () { window.__MY_MOD_COUNT__.settleCount += 1; });
    return ok;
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

  whenHssgModReady(function () { startMyMod(); });
})();
```

### 两种运行/挂载方式（大白话步骤）

**方式 1：浏览器控制台或书签脚本（最简单，适合边玩边试）**
1. 正常打开《话说三国》游戏网页，等地图出来。
2. 按键盘 `F12` 打开浏览器开发者工具，切到「控制台（Console）」页签。
3. 把上面整段代码粘贴进去按回车（或把代码包装成 `javascript:(function(){...})()` 存成书签点击运行）。
4. **预期看到**：控制台执行完不报错；立即生效 `K.gateTaxGold` 变成 `25`；之后每点一次「下一句/结算」（或执行一次 `settle()`），`window.__MY_MOD_COUNT__.settleCount` 就加 1。
   - 注意：因为你在游戏已经开局后才粘贴，`window.__MY_MOD_COUNT__.initCount` 此时还是 `0`；等你点「重新开局」（或控制台手动执行 `initGame("ci", 184)`）时，它会变成 `1`，同时 `gateTaxGold` 依然是 `25`（官方自动重放了你的覆盖项），而如果你手动把 `K.gateTaxGold` 改成别的数再 `initGame`，也会被重放纠正回 `25`。

**方式 2：页面加载早期注入（适合自动化测试、浏览器扩展 content script、Puppeteer）**
1. 用工具在页面其它 `<script>` 运行**之前**把上面整段代码注入进去。
   - Puppeteer 写法示例：`await page.evaluateOnNewDocument(code => { (0, eval)(code); }, codeString);`（`codeString` 为 `.js` 文件的完整文本字符串；多个 MOD 就按顺序多次调用 `evaluateOnNewDocument`，它们会按调用顺序进入同一个启动队列）。
2. 引擎加载到 `hssg_mod.js` 给 `window.HSSG_MOD` 赋值的那一瞬间，共享启动队列 `whenHssgModReady` 立即按序同步执行所有排队的 MOD 启动函数（包括你的 `startMyMod()`）。
3. 等引擎走到后面的第一次自动 `initGame()` 时，`onInitGame` 钩子**首局就会触发**，所以页面加载完后（未再手动重开的情况下）`window.__MY_MOD_COUNT__.initCount` 初始就是 `1`，`K.gateTaxGold` 为 `25`，`K_DEFAULT.gateTaxGold` 仍是 `18`。

> **多 MOD 共存防顶坑（双注实测踩出的真实教训）**：如果每个 MOD 都自己写 `Object.defineProperty(window, "HSSG_MOD", { set... })` 去抢属性赋值回调，**后注入的 MOD 会把前一个 MOD 的 setter 直接覆盖掉**，导致先注入的 MOD 永远收不到启动通知（我们的双注测试第一版就这样抓到了示例 1 被顶掉没跑）。上面的 **`whenHssgModReady(cb)` 共享启动队列**写法专治这个问题：第一个 MOD 建立 `window.__HSSG_MOD_PENDING_BOOTS__` 队列并安装唯一一个 setter，后面再注入多少个 MOD 都只把自己的启动函数 `push` 进同一个队列，插座赋值那一刻按入队顺序依次安全执行（各自独立 `try/catch` 隔离），执行完把 `window.HSSG_MOD` 恢复成普通可读写数据属性，干净不留痕。**推荐所有 MOD 统一用这段 `whenHssgModReady` 模板。**

---

## 四、MOD 作者「六条军规」（务必背下来）

1. **军规一：只用官方插座和官方公开入口，不乱改账本 `S` 的内部结构。**
   配置修改走 `window.HSSG_MOD.patchConfig`，自定义命令走 `registerOrderType` + 官方 `queueOrder`，按钮和页签走 `registerAction` / `registerPanelTab`，时机通知走 `on`。不要去改 `S.towns`、`S.armies`、`S.gold` 等核心账本字段（MOD 回调里只读 `S` 做展示没问题，写了 `S` 导致的经济或平衡跑偏主线不负责兜底）。
2. **军规二：绝对不碰 7 个红线键和 3 个防污染键。**
   红线 7 键（`siegeNeed` 等）是老板拍板的平衡底线；`__proto__`、`constructor`、`prototype` 是安全底线。`patchConfig` 会整包原子拒写，不要想着分批绕过去。
3. **军规三：每次调用接口都要检查返回值，`false` 就是没成功。**
   `patchConfig` 返回 `false` 说明包里混进了红线键、黑名单键或非法值（`null`/`undefined`/函数/NaN 都不行），请拆开检查改成纯合法值再试；`registerOrderType` / `registerAction` / `registerPanelTab` 返回 `false` 说明撞名了或参数格式不对，换一个不撞名的 `id` / `type` / `name` 即可。不要对返回值 `false` 视而不见继续往下跑。
4. **军规四：`render()` 返回 HTML 必须自己做转义，不往游戏里塞未过滤的外部输入。**
   页签按钮的 `label` 主线已经帮你转义了，但 `render(city)` 返回的 HTML 是原样插进页面的。只要拼接了城名、武将名或任何外部字符串，先过一遍转义函数（替换 `& < > " '`）。
5. **军规五：钩子和按钮回调要轻、要快，抛错虽然被隔离但会丢当次逻辑。**
   `beforeSettle` / `afterSettle` 每旬结算同步执行，别在里面写死循环、每秒几千次 DOM 重排或超大地图扫描；回调虽然被主线 `try/catch` 包着不会崩游戏，但抛错那一下你后面的代码就跳过了，尽量自己判断空值（例如 `city && city.n`）。
6. **军规六：名字避开内建与原生保留字，不劫持原生按钮。**
   起名前对照第五节的 19 个内置命令 `type`、17 个 `BUILTIN_ACTS`、3 个原生页签 id 避开它们；你的 `data-act` 按钮只写你自己 `registerAction` 注册的名字。主线原生按钮用的是内部 `data-uact`（见第六节），不要给原生按钮乱加 `data-act` 或改它的属性。

---

## 五、内置命令类型清单、避名表与 `K_DEFAULT` 查阅方法

### 5.1 内置 19 个命令 `type` 清单（按 `OrderRegistry.list()` 固定注册顺序）

<!-- CONTRACT_LIST:builtinOrderTypes -->
```text
hire
talk
camp
chase
search
tax
relief
suppress
train
barracks
recruit
gather
conscript
move
attack
grain
hold
fort
granary
<!-- /CONTRACT_LIST -->
```

这 19 个 `type` 已由官方 `OrderRegistry` 注册（`builtin: true` 元数据标记），**MOD 调 `registerOrderType` 用这 19 个名字会返回 `false` 拒绝覆盖**（`OrderRegistry.register` 规定 `regMap.has(type)` 即拒）。你想加新命令，请用不在这 19 个里面的新名字（例如 `modEx2Patrol`）。同时注意 `OrderRegistry` 本身**没有挂到 `window` 上**（`window.OrderRegistry` 是 `undefined`），它是引擎词法作用域内部注册表，MOD 只需要通过 `window.HSSG_MOD.registerOrderType` 注册、通过官方 `queueOrder` 入队即可，不需要也不能直接碰 `OrderRegistry`。

### 5.2 17 个内建 `BUILTIN_ACTS` 与 3 个原生页签 `id`

- 17 个内建动作 `data-act` 名单（不可注册同名 `registerAction`）：见本文 **2.4 节**完整列表（`tax`、`relief`、`suppress`、`queueOrder`、`setGuard`、`openRecruit`、`conscriptJun`、`disbandCity`、`openMarch`、`openPassMove`、`pick`、`gatherAll`、`gather`、`talkGen`、`hireGen`、`searchHere`、`campHere`）。
- 3 个原生页签 `data-ctab` id（不可注册同名 `registerPanelTab`）：`xianya`（县衙）、`junying`（军营）、`jishi`（集市）。

### 5.3 怎么查阅 `K_DEFAULT` 找非红线配置键

`K` 是游戏运行时正在用的配置表，`K_DEFAULT` 是开局默认值底稿（深冻结）。两者结构完全一样，**查有什么键、默认值是多少、是什么类型，看 `K_DEFAULT` 就行**：

1. **在浏览器控制台打印看看**：
   - 输入 `Object.keys(K_DEFAULT)` 回车：能看到所有配置键名列表。
   - 输入 `K_DEFAULT` 回车展开，或用 `JSON.stringify(K_DEFAULT, null, 2)` 格式化打印（注意：`K_DEFAULT` 内部都是纯数据无函数，可以直接 JSON 打印，或者只挑你想看的打印如 `K_DEFAULT.gateTaxGold`）。
2. **确认键不是红线且类型匹配**：
   - 先看键名不在第二节的 7 个 `redKeys` 里；
   - 再看 `typeof K_DEFAULT.键名`：原来是 `number` 就传数字（如 `gateTaxGold` 默认 `18` 改成 `36`）；原来是 `string` 就传字符串；原来是数组就传同结构数组（例如 `K.fortCost` 这类数组键会整体替换该数组，请传长度一致的完整数组，别只传半个）。
3. **小例子（已实测）**：
   `window.HSSG_MOD.patchConfig({ gateTaxGold: 36 })` → 返回 `true`，`K.gateTaxGold` 变为 `36`，而 `K_DEFAULT.gateTaxGold` 依然是 `18`。

---

## 六、主线内部 UI 接线表（`data-uact` / `UI_ACTIONS`）与 MOD 的关系（重要边界）

从 `v39.65`（批5D）起，主线原生按钮上的内联 `onclick="..."` **已经 86 处全部清零**，改成了：

- HTML 属性：`data-uact="动作名"`（动态参数写在 `data-arg` / `data-arg2` / `data-arg3` 里），例如原生「放大」按钮是 `<button ... data-uact="zoomMap" data-arg="1.25">`；
- 内部字典：词法作用域内的常量 `UI_ACTIONS`（`const UI_ACTIONS = Object.freeze({ ... })`，共 53 个内部动作键），由主线统一的文档级点击监听 `onUiActionDelegateClick` 分发执行。

**给 MOD 作者划清三条边界（一句话记住：各走各的道，谁也抢不了谁的按钮）**：

1. **`UI_ACTIONS` 和 `data-uact` 是主线自己的 UI 接线表，不对 MOD 开放注册，也不挂在 `window` 上**：
   在控制台输入 `window.UI_ACTIONS` 得到的是 `undefined`；MOD 没有任何官方接口往 `UI_ACTIONS` 里塞东西，也**不要**给你自己的按钮加 `data-uact` 属性（加了它会去调主线内部动作，比如误触发原生出征、关窗或改视图，主线不保证内部键名以后不变）。
2. **MOD 自己的动作按钮用 `data-act` + `registerAction`**：
   走 `onCityPanelDelegateClick` 末尾的 `HSSG_MOD_CORE.runAction(a, btn)` 分发。两套监听器虽然都会收到页面上的点击事件，但：
   - `onUiActionDelegateClick` 只找 `e.target.closest("[data-uact]")`；你的按钮**只要不带 `data-uact`**，它直接跳过，绝不会触发任何内部动作。
   - `onCityPanelDelegateClick` 末尾对 `data-act` 调 `runAction`：如果 `a` 是 17 个内建动作名，内建分支已经处理并 `return`；如果是你注册的 MOD 动作名（不在 17 内建里），才调你的 MOD 回调。
3. **就算 MOD 注册了和 `UI_ACTIONS` 里某个键一模一样的名字，也劫不走原生按钮**：
   例如 MOD 调 `registerAction("zoomMap", fn)` 是允许成功的（因为 `"zoomMap"` 不在 17 个 `BUILTIN_ACTS` 里），但原生「放大」按钮上只有 `data-uact="zoomMap"`、**没有 `data-act`**：
   - 你点原生「放大」按钮时，只走 `UI_ACTIONS.zoomMap`（地图正常放大），`onCityPanelDelegateClick` 找不到 `data-act` 所以**根本不会调用你的 MOD `fn`**；
   - 只有当你在自己页签里写一个带 `data-act="zoomMap"`（且不带 `data-uact`）的按钮时，才会调用你的 MOD `fn`。
   - 但为了你自己和后来维护的人不糊涂，**强烈建议 MOD 的 `registerAction` 名字统一加自己的前缀**（比如 `mod小明_xxx` 或 `myModXxx`），不要故意起和 `UI_ACTIONS` 同名的名字。

---

## 七、随附可直接运行的示例 MOD（在 `examples/` 目录）

1. **`examples/example_01_非红线经济微调_MOD.js`**
   - 演示：非红线键 `patchConfig({ gateTaxGold: 36 })`（默认 18 → 36）＋ `K_DEFAULT` 只读深冻结对照（`K_DEFAULT.gateTaxGold` 仍为 18）＋ 红线拒写安全示范（故意 `patchConfig({ siegeNeed: 1 })` 返回 `false` 且 `K.siegeNeed` 保持 2.2 不变）。
   - 结算切片预期：声明影响的 `resources` 切片与未装 MOD 基线产生预期差异；未声明的 `meta`、`towns`、`armies`、`generals` 四个切片连续 12 旬逐旬与基线保持一致。
2. **`examples/example_02_自定义命令页签按钮组合_MOD.js`**
   - 演示：`registerOrderType("modEx2Patrol", handler)`（含官方 `queueOrder` 触发函数 `__MOD_EX2__.issuePatrol()`）＋ `registerPanelTab`（id `modEx2Obs`，label `示例观测`，内含转义示范）＋ 两个 `registerAction`（`modEx2Hello` 正常计数按钮、`modEx2Boom` 抛错隔离测试按钮，均放在扩展页签内）＋ `on` 三个白名单钩子（`onInitGame`、`beforeSettle`、`afterSettle`）。
   - 结算切片预期：**分两项实测（结果均写入验收 JSON）**：
     - **纯挂载 12 旬切片隔离**（不主动调 `issuePatrol()` 发令，只让 MOD 的页签、动作、三个钩子挂在环境里，每旬 `settle()`）：示例 handler 和钩子回调都只做自身内存计数、不改 `S` 任何字段，因此五个切片（`meta`、`towns`、`armies`、`generals`、`resources`）连续 12 旬逐旬与未装 MOD 基线 **100% 全部保持一致**（`beforeSettle` 与 `afterSettle` 计数各恰好等于旬数）。
     - **命令触发与消费专项**（在两次结算之间调 `issuePatrol()` 入队）：验证 `queueOrder` 返回 `true`、入队瞬间 `S.cmd` 恰好减少 `1`、`S.orders` 多出一条 `type:"modEx2Patrol"` 且日志出现 `modEx2Patrol`；随后本旬 `settle()` 的 `executeOrders()` 调用 handler 使 `orderCalls` 恰好加 `1`（入队未结算前 `orderCalls` 不变），因 handler 返回 `true` 该条命令被移出队列，本旬结算正常完成后队列中不再残留该命令，`pageErrors` 保持为空。

（以上两个示例的单注、双注 ≥12 旬实测、真鼠标点击验证、异常隔离、混合包原子拒写与文档—实跑清单自动比对结果，均随本批报告附上 JSON 证据。）
