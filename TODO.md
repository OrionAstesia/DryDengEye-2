# DryDengEye-2 改进 TODO

> 基于对 `index.html` 与 `README.md` 的评审整理。按「先正确性、再状态与存储、再交互与可访问性、最后工程化」排序。每条只说明改什么、为什么、用什么技术。

---

## 零、总体判断

功能闭环已经完整（设置 → 回合提交 → 撤销 → 持久化 → 胜利结算），但存在几处**真实缺陷**（一处是输入校验漏洞，一处是笔误导致按钮状态失效），另外数据层有「双份真相」、交互层有大量手工 DOM 操作，这些是后续加功能的主要阻力。技术选型上，**建议继续零依赖、继续 file:// 双击可运行**；只有测试与类型检查引入 dev-only 工具链。

---

## 一、必须优先修的正确性缺陷（P0）

| 状态 | 位置 | 问题 | 怎么改 / 技术 |
|---|---|---|---|
| - [ ] | `index.html:940` | 姓名通过字符串拼进 `value="..."`，而 `escapeHtml`（`index.html:1273-1277`）走的是 `textContent → innerHTML`，**不转义引号**。名字里输入 `" onfocus="...` 就能逃出属性，形成自 XSS；该名字还会存进 localStorage，刷新/重开设置页时再次触发（存储型） | 不要拼字符串：`createElement` 后直接 `input.value = name`（属性赋值天然转义）；或写一个转义 `& < > " '` 的专用 `escapeAttr`。属性上下文与文本上下文必须分开处理 |
| - [ ] | `index.html:1187` | `game.rounds.lengthplayersGrid === 0` 是笔误残留，求值为 `undefined === 0` → false，**撤销按钮永远不置灰** | 改成基于真实条件（如 `rounds.length === 0`）判断。更重要的是引入类型检查，这类错误 `tsc` 会直接报 `Property 'lengthplayersGrid' does not exist on type number` |
| - [ ] | `index.html:893`、`1144`、`1250` | 用**姓名字符串**标识胜者。重名时 `indexOf` 取错人、`winner === name` 让所有同名玩家同时变绿并戴皇冠 | 玩家改为对象 `{ id, name }`，`id` 用 `crypto.randomUUID()`；状态里存 `winnerId`（或 `winners: id[]`）。姓名从此只是显示字段，允许重名也不影响逻辑 |
| - [ ] | `index.html:1010-1018` | 只取**下标最小的达标者**，多人同回合达标只记一人，并列无法表达 | 抽出纯函数 `deriveWinners(scores, target, mode)` 返回数组；结算弹窗列出并列名单 |
| - [ ] | `index.html:1070-1076` | 撤销后只判断「原胜者是否掉出目标」；若还有别人也达标，状态不会被修正 | 撤销后不要做局部修补，直接**从 rounds 重放**得到 scores 与 winners（见第二节「派生分数」） |
| - [ ] | `index.html:1519-1534` | 全局拦截 Ctrl+Z 并无条件 `preventDefault()`，导致在姓名输入框里也无法使用系统文本撤销；误按会直接撤掉一回合 | 仅在游戏面板激活、且 `e.target` 不是 `INPUT/TEXTAREA` 时接管；同时加 `Ctrl+Shift+Z` 重做 |
| - [ ] | `index.html:958-980`、`972` | 删除玩家可以删到只剩 1 行，且 `playerCountInput.value` 与 DOM 行数会脱节；随后开始游戏按 2 人截断、凭空补一个「玩家2」 | 删除后统一做一次 `syncPlayers()` 再重渲染；下限 2 人时禁用删除并给提示。根治办法是把「玩家列表」纳入状态、由状态驱动渲染，而不是 `row.remove()` 手改 DOM |
| - [ ] | `index.html:1028-1032`、`1172-1173` | `min/max=-999/999` 只是 UI 提示，手动输入可提交 `1e9` 或小数，`parseInt` 还会静默截断 | 提交时统一 `Number.isFinite` 校验并 `clamp(-999, 999)`；输入框加 `step=1`、`inputmode="numeric"`，`blur` 时规范化显示 |
| - [ ] | `index.html:1449-1455` | 恢复存档时直接信任 `saved.scores` 与 `saved.rounds`，两者不一致时卡片总分与表格累计分互相矛盾；`winner` 若是脏数据，`1250-1252` 会出现「undefined 分」 | 以 rounds 重放结果为准；载入时做结构校验（人数、长度、类型、target>0），失败则降级为「新游戏」并提示存档损坏 |
| - [ ] | `index.html:864-868` | 保存失败只 `console.warn`，隐私模式/配额满时用户完全无感，以为「自动保存」生效 | 保存函数返回布尔，失败时用轻提示告警；启动时调 `navigator.storage.persist()` 申请持久化存储 |

另外两处：

- [ ] 胜利弹窗被关掉后，任何一次重渲染（如撤销）都会再次弹出（`index.html:1249-1254`）。把「已展示」放进 UI 状态、只在 winner 由无到有时触发一次。
- [ ] 进度环 `ratio = scores[i]/target`（`index.html:1211-1213`）未做下界裁剪，负分时会出现反向圆弧，应 `clamp(0,1)`。

---

## 二、状态与持久化重构（P1，收益最大）

这一层做对了，后面所有功能都会便宜很多。

- [ ] **单一真相：分数改为派生值。** 现在 `scores` 和 `rounds` 是两份数据（`index.html:888-894`），任何一处修改都可能漂移。改为只存 `players` + `rounds`，`scores = rounds.reduce(...)`，用 `useMemo` 式缓存即可。
- [ ] **版本化 schema + 迁移链。** 存档结构加 `version`，写 `migrate[v1→v2]` 之类的链式函数；现在的 `history` 兼容判断（`index.html:1439-1447`）是内联特判，越加越乱。旧格式迁移时明确提示「旧存档按单人回合拆分为多回合」。
- [ ] **撤销/重做用命令栈或快照栈。** 现在「撤销=pop 最后一个 round」，只对回合有效。改成 `past[]/future[]` 存 action（或 `structuredClone` 的快照，数据量极小），就能顺带支持撤销改名、撤销删除回合，并为重做铺路。数据结构不要用 `HTMLInputElement` 之类不可序列化的东西。
- [ ] **草稿自动保存。** 当前只在提交/撤销时调用 `persistGame()`（`index.html:1098-1106`），用户填了一半刷新就全丢。用 300ms debounce 把「本轮未提交输入」存成 `draft`，并在 `visibilitychange`/`pagehide` 时强制 flush。
- [ ] **多存档槽 + 导入导出。** 单键 `scorekeeper_game_state`（`index.html:860`）只能存一局。改成 `scorekeeper.games.v1` 存最近 N 局（带时间戳、可命名），提供 JSON 导入导出（`Blob` + `URL.createObjectURL` 下载、`<input type=file>` + `file.text()` 读入）和 CSV 导出（加 BOM 以便 Excel 正确识别中文）。
- [ ] **多标签页一致性。** 监听 `window` 的 `storage` 事件 + 存档内递增 `rev`，检测到另一标签页已更新时提示「已在其他标签页修改，请刷新」，避免后写覆盖。若要同机实时同步，可用 `BroadcastChannel`。
- [ ] **设置与战绩分离。** 现在「上次用的玩家数/目标分」只活在 `goToSetup()`（`index.html:1462-1477`）的内存里，刷新即丢。单独存 `scorekeeper.settings`。
- [ ] **存储介质**：数据量很小，继续用 `localStorage` 足够；只有在存多局 + 导出大图时才考虑 IndexedDB（`idb-keyval` 级别的封装即可，或手写 30 行）。

---

## 三、交互与视觉（P1/P2）

- [ ] **用原生 `<dialog>` 替换三套自建遮罩**（`index.html:439-580`）。`showModal()` 自带焦点陷阱、Esc 关闭、`::backdrop`，能删掉一百多行 CSS 和一堆 `active` 类切换。技术：HTMLDialogElement。
- [ ] **允许「零回合」。** `index.html:1034-1035` 规定全 0 不提交，但很多桌游存在「本回合无人得分」，此时回合数无法推进、历史表编号与真实局数错位。建议加「记 0 / 跳过本回合」的次要按钮，或做成设置项。
- [ ] **负分入口。** 骰子只有 +1~+5（`index.html:1160-1167`），扣分只能手输。可用长按/`Shift`+点击切换为负值，或加一行 −1~−5；长按用 `pointerdown` + `setTimeout` 实现，注意与 `click` 去抖。
- [ ] **撤销前确认。** 撤销会把上一回合回填输入框；如果用户此时已经手输了新的分，再点撤销会静默覆盖（`index.html:1356-1366`）。检测到「存在未提交修改」时弹确认。
- [ ] **动效改用 Web Animations API。** 现在靠 `void offsetWidth` 强制回流重触发（`index.html:1263-1271`），换成 `el.animate([...], {duration})` 更干净；同时加 `@media (prefers-reduced-motion: reduce)` 关掉 `.winner` 的无限脉动（`index.html:262-271`）。
- [ ] **响应式从媒体查询换成容器查询。** `.app` 固定 `max-width:720px`（`index.html:45-51`），但断点用的是视口宽度（`index.html:244-249`）；用 `@container` + `grid-template-columns: repeat(auto-fit, minmax(180px, 1fr))` 让卡片按自身容器宽度自适应。
- [ ] **回合表体验。** 固定 `max-height: 300px`（`index.html:674-681`）在桌面端偏矮，改 `clamp(240px, 40dvh, 480px)`；横向滚动时首列需要 `position: sticky; left: 0`；表头已 sticky（`index.html:700-704`）可保留。玩家到 10 人时表格会很挤，可考虑窄屏下切换为「按回合的时间线卡片」视图。
- [ ] **主题。** CSS 变量已经齐备（`index.html:10-28`），加一组暗色变量 + `color-scheme: light dark`、或用 `light-dark()`（现代浏览器）即可，无需重写样式。
- [ ] **触控与反馈。** 归零按钮 36px、删除标号 28px（`index.html:162-176`、`623-636`）都低于 44px 热区建议；加 `touch-action: manipulation` 消除双击缩放延迟；用 `navigator.vibrate(10)`（Android）和可关闭的 Web Audio 短音做加分反馈。
- [ ] **细节**：`body { user-select: none }`（`index.html:40`）会让人无法复制战绩表，应只对按钮/卡片禁用；`.player-card.locked { pointer-events:none }`（`index.html:267`）会让胜者卡片文字无法选中；数字用 `font-variant-numeric: tabular-nums` 防止跳动；加 `@media print` 输出一页纸成绩单。

---

## 四、可访问性（A11y）

- [ ] 三个弹窗缺 `role="dialog"`/`aria-modal`/焦点回收与 Esc 关闭 —— 换 `<dialog>` 一次解决。
- [ ] 删除玩家用的 `<span class="index">`（`index.html:939`）不可聚焦、无 role；改成 `<button type="button" aria-label="删除 玩家3">`，两次点击的「待删除态」用 `aria-pressed` 表达。
- [ ] 骰子按钮只有 `title`，读屏读不到；改为 `aria-label="+3 分"`，内部点数 `aria-hidden="true"`。
- [ ] 加一个 `aria-live="polite"` 区域播报「第 5 回合已提交：张三 +3，李四 −1」「游戏结束，张三获胜」。
- [ ] 键盘：数字键 1–5 快捷加分、方向键切换玩家、Tab 顺序检查；`input:focus { outline:none }`（`index.html:149-153`）需补可见的焦点样式（可用 `:focus-visible`）。
- [ ] 正负分目前**只靠颜色**区分（`index.html:708-718`），对色盲不友好，建议同时用 +/− 和箭头图标。
- [ ] 12px 的 `--text-secondary` 在浅灰底上对比度偏低，可用 WebAIM 工具核对后调深。

---

## 五、工程化与测试（可行、且不破坏「零依赖」）

- [ ] **类型检查不加构建**：文件头加 `// @ts-check` + JSDoc `@typedef`，用 `tsc --noEmit` 在开发期跑。像 `lengthplayersGrid` 这类笔误、`saved.scores` 可能为 `undefined` 这类隐患都能在编辑器里暴露。
- [ ] **可测试性**：把纯逻辑（`deriveScores`、`deriveWinners`、`migrate`、`validateState`、`undo/redo`）抽到独立 `logic.js`，用 UMD 风格（`if (typeof module !== 'undefined') module.exports = ...`）同时被浏览器和 Node 加载 —— 这是关键：**不要用 ES module 拆分**，`file://` 下会被 CORS 拦掉，「双击即用」就没了。测试用 Node 内置 `node:test`，零依赖。
- [ ] **E2E**：Playwright 支持直接打开 `file://` 路径，可覆盖「开新局 → 加分 → 提交 → 撤销 → 刷新恢复 → 胜利」主流程。
- [ ] **Lint**：ESLint 的 `no-undef` 抓不到属性名笔误（`no-undef` 只管网 undefined 变量），所以类型检查比 lint 更值得先上。
- [ ] **如果未来想拆文件**：`index.html + app.js + style.css` 用普通 `<script>`/`<link>` 引用仍然双击可用；只有 ES module 与 Service Worker 会对 `file://` 不友好。若要「源码分模块、产物仍是单文件」，用 esbuild 把模块 bundle 后内联回 HTML 即可。
- [ ] **README 同步**：数据模型一栏（`README.md:44-46`）以及「删除玩家」这种隐藏交互需要随改动更新；另外 `index.html:795` 目标分默认 50，而 `index.html:892` 状态默认 100，顺手统一。

---

## 六、可选扩展（按「收益/成本」排序）

1. [ ] **编辑历史回合**（点表格单元格改历史分，后续累计自动重算）—— 需要第二节的派生分数打底，成本低、价值高。
2. [ ] **规则模式**：先达目标 / 定轮数最高分 / 必须精确命中 / 扣分制（起点分、扣到 0 结束）。用一个纯函数 `isGameOver(state, rule)` 收口，别把 if 散在 UI 里。
3. [ ] **统计与趋势图**：每人场均、最高单回合、领先易主次数，用内联 SVG 折线（零依赖）即可，不必上 Chart.js。
4. [ ] **分享战绩**：`navigator.share()` 分享文字摘要；或 `<canvas>` 画一张战绩图 `toBlob()` 下载。
5. [ ] **PWA 离线**：需要额外的 `sw.js` 与 `manifest.webmanifest`，会破坏单文件形态；如果只是「加到主屏」，iOS/Android 不装 SW 也能加，收益有限，优先级放后。
6. [ ] **多人实时同步**（每部手机自己记分）：`BroadcastChannel` 只能同浏览器多标签；跨设备必须引入后端（WebSocket 小服务、Supabase Realtime 或 WebRTC + PeerJS）。这属于产品方向变化，需先确认是否要做。

---

## 七、建议的落地顺序

- [ ] **M0（半天）**：第一节的 P0 全修 + 加 `@ts-check`。这一步不改架构，但能立刻消除 XSS、按钮状态、重名、删人下限这几类「用户真会遇到」的问题。
- [ ] **M1（1–2 天）**：状态层重构 —— 派生分数、版本化存档 + 校验迁移、命令式撤销/重做、草稿保存、设置与多存档。这是所有后续功能的地基。
- [ ] **M2（1–2 天）**：`<dialog>` 化 + A11y + 暗色主题 + 表格/容器查询 + 降级动效。
- [ ] **M3**：功能扩展（零回合、负分入口、历史编辑、规则模式、导出分享）。

如果只做三件事：**修属性转义与撤销逻辑**、**把 `scores` 改成派生并给存档加版本**、**换 `<dialog>` 并补齐键盘/读屏支持**。
