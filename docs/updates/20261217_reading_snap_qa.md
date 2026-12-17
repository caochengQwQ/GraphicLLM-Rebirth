# GraphicLLM 0.5+ 交互升级与黑盒 Browser QA 验收报告（2026-12-17）

相关规范：[reading-view.zh-CN.md](../reading-view.zh-CN.md) · [implementation.md](../implementation.md)

## 1. 本轮交付总览

| 模块 | Commit | 核心交付 |
| :--- | :--- | :--- |
| **阅读视图（专注文档模式）** | `8437c6e` | 680px 纸面缩放与横向锁定、右边缘对话胶囊、6 色固定与屏幕边缘停靠、`引出提问` 空对话自动清理、共享 `InkStroke` 手写、`ReadingViewState` 持久化与校验、分屏 50% 停靠（上限放宽至 70%）；单测 + 桌面/iPad E2E 全绿 |
| **模型设置 + 滚动解耦 + 贴边/拖出 + 箭头四边端点** | `1f7cf6b` | `GET /models` 全平台拉取模型列表（可滚动下拉）、点旁退出自动保留草稿、修改 `baseUrl` 保留手动输入 Key；停靠滚动彻底解耦（方案 A）；Windows 风格 28px 指针贴边与 `Esc`/双指触控取消、标题栏拖出 >12px 解除停靠；`fromAnchor`/`toAnchor` 归一化四边端点、2D 外法线贝塞尔、双击复位、PNG 导出同步 |
| **黑盒 Browser QA 实测与修复** | 待提交（本轮收尾） | 独立无源码 Browser Subagent 实地操作 `http://127.0.0.1:5173/`（含两份真实桌面 PDF `lecture.pdf` / `answers.pdf`、长 Markdown 与真实接口凭据），经代码核实并修复 5 项真实 UX/Bug 问题 |

## 2. 独立黑盒 Browser QA 发现与核实处理

### 已核实并修复（5 项）
1. **阅读视图悬浮窗状态同步延迟**（`src/components/reading/ReadingPopover.tsx`）：原先读取 `anchor.dialog` 快照而非实时订阅；改为 `useNode(id) ?? anchor.dialog`，确保错误提示与「重试」按钮与画布节点 100% 实时一致。
2. **网络/CORS 失败暴露裸英文 `Failed to fetch`**（`src/services/ai.ts`）：在 `fetchAvailableModels` 与 `testModelConnection` 统一转换为中文提示「无法连接到服务地址，请检查网络、服务地址或跨域（CORS）设置。」（注：实测 `https://api.caocheng.com.cn/v1` 在浏览器下返回 CORS 403，Electron 桌面主进程代理不受 CORS 限制）。
3. **拖动连线端点松手后手柄立即消失**（`src/components/canvas/usePointerRouter.ts`）：`active.kind === 'anchor'` 结束时保持目标节点选中，支持连续微调另一端或直接双击复位。
4. **贴边预览框仅显示「取消」导致认知反转**（`src/components/CanvasView.tsx`、`src/components/canvas/dockSnap.css`）：补充清晰的 `贴左` / `贴右` 意图标签，与下方 `取消` 按钮分层呈现。
5. **下拉菜单展开时 Tooltip 遮挡首项**（`src/components/TooltipButton.tsx`）：当按钮 `aria-expanded` 为真时自动隐藏悬浮提示，消除打开「画布菜单」时遮挡「新建对话」的问题。

### 经核实归类为既定规范/环境因素（未改动）
- 关闭模型设置弹窗（遮罩/`×` 保留草稿 vs `取消` 丢弃）：符合用户本轮明确要求。
- 阅读视图 Markdown 放大出现横向滚动、顶栏「分屏」退出阅读视图：符合 [reading-view.zh-CN.md](../reading-view.zh-CN.md) §1、§2、§4 锁定规范。
- 实测 PDF 隐藏文本层个别字符乱码：源 PDF 自身字体 ToUnicode CMap 映射所致。
- 浏览器访问 `api.caocheng.com.cn` 遇到 CORS 403：服务端未对 `http://127.0.0.1:5173` 放行预检；桌面 Electron 端走主进程代理不受影响。

## 3. 全量验证状态
- `npm run build`：通过
- `npm test`（Vitest）：22 文件 / 175 用例全绿
- `npm run test:e2e`（Playwright Chromium）：99 / 99 全绿
- `npm run test:tablet`（Playwright WebKit iPad）：16 / 16 全绿
- `npm run format:check` & 静态门禁：通过

## 4. 下轮待修与待测清单（2026-12-17 续记）

### `Pro` 黑盒 QA 半程新发现（待修）
1. **多个已固定悬浮窗同时滚出视口互相重叠**：多条固定对话同时打开并滚出视口后，多个悬浮窗同时夹紧在视口边缘同一坐标发生重叠遮挡。
2. **阅读视图多次「引出提问」切回画布后卡片堆叠遮挡**：当前落位 `y = doc.y + relativeY * doc.height` 未做卡片防重叠避让，相邻段落生成的对话卡在画布上大面积重叠。
3. **停靠面板下 PDF 默认缩放右侧裁切**：PDF 贴左/贴右停靠时，窄停靠宽度下默认 `pdfZoom = 1` 导致页面右侧被水平裁切。

### 下轮黑盒 QA 已完成复测与源码核实（2026-12-17 20:40）

由独立 `Pro` 黑盒 Browser QA 测试员（无源码、不先看快捷键面板）完成深水区验证与快捷键直觉盲测（使用 `answers.pdf` 25 页真实文档，全程零 `console error / pageerror`），并经源码逐项核实：

#### 1. 深水区功能实测（任务 A & B）
- **停靠 PDF 滚动解耦、边界防漂移与贴边/拖出（全部通过）**：贴左/贴右预览、`Esc` 取消停靠、区域绑定节点同步滚动、顶部/底部强力 overscroll **0.00px 零漂移**、整篇引用与自由节点纹丝不动、`跟随中 / 已暂停` 切换、画布空白处平移/缩放解耦、标题栏拖出解除停靠均 100% 正常。
- **可移动连线箭头四边端点（基本通过，1 项曲线穿模待优化）**：起点/终点手柄不遮挡原按钮、四边自由拖动、松手保持选中与手柄可见、起/终点各自双击独立复位均通过；**新发现（P1）**：将端点拖至背对另一端的一侧（如目标右侧、源左侧）时，Bezier 曲线从节点卡片背后横穿并在外法线手柄处形成小回环（`src/core/geometry.ts` 未做节点外绕）。

#### 2. 黑盒快捷键直觉与绑定盲测（任务 C，经源码核实）
- **表现良好**：`V`（选择）、`H / Space+拖动`（平移）、`P`（画笔）、`E`（橡皮）、`F`（适应画布）、`⌘+Z / ⌘+Shift+Z / ⌘+Y`（撤销/重做）、`⌘+C/V`（复制/粘贴）、`Delete/Backspace`（删除）、`⌘+S`（保存）、**文本输入框焦点防误触隔离**（零误触画布工具或删节点）均符合直觉且稳定。
- **源码核实确认的真实缺陷（待修）**：
  1. **[P1] 阅读视图快捷键完全断层**：`src/components/reading/` 无任何 `keydown` 监听；打开悬浮对话窗或划词「引出提问」浮层后按 `Esc` 无法关闭，按 `⌘/Ctrl+F` 因 `.node-window` 已卸载（`src/app/useCanvasNavigation.ts:130`）回退为顶部画布搜索弹窗而非页内查找，且 `F`/`P`/缩放键全部失灵。
  2. **[P1] 画笔/橡皮工具态下 `Esc` 无法退回选择工具**（`src/components/canvas/useCanvasListeners.ts:84-93`）。
  3. **[P2] 画布与阅读视图全系缺失缩放快捷键**（`⌘/Ctrl + =/+/-/0`），画布缺失 `⌘/Ctrl+A` 全选、`⌘/Ctrl+D` 副本、`?` 呼出快捷键帮助，以及工具栏「搜索/撤销/重做」Tooltip 未标注快捷键、帮助弹窗漏写 `Delete/Backspace`。
  4. **[P2] 窄窗口/分屏遮挡**：`648px` 窄视口下 680px 默认 PDF 卡片右侧按钮溢出；阅读视图点「分屏」回到画布时半屏停靠会压住后方既有对话节点。
- **源码核实归类为机制设计/平台差异（可按需优化提示）**：
  - `⌘+X` 剪切并非完全失效，而是采用类 Finder 的延迟剪切（`useCanvasClipboard.ts:113` 仅标记 `cutState`，粘贴时才移动原节点），因按下瞬间节点数不变且缺少 toast/强视觉提示，导致黑盒用户误判为失效。
  - Mac 下 `Ctrl+C/V` 不触发是因为监听浏览器原生 `copy`/`cut`/`paste` 事件（macOS 仅 `⌘` 触发）；`⌘/Ctrl+T/W` 在 Electron 桌面端合理，在纯 Web 浏览器会与浏览器标签热键冲突。

### 二阶段「设计意图对齐」黑盒体验验收（2026-12-17 23:27 完成）

独立 `Pro` 体验评审员（严格不看源码）先通读 [requirements.zh-CN.md](../requirements.zh-CN.md) 与 [reading-view.zh-CN.md](../reading-view.zh-CN.md)，再在 `http://127.0.0.1:5173/` 上以内置画布 + 91 页 `lecture.pdf` + 25 页 `answers.pdf` 完整走通 6 条核心产品主线：

#### 1. 6 大核心主线落地度总评
- **最契合初衷的亮点**：
  - 「所指即上下文」拓扑清晰自洽：多分支独立、拖箭头至已有空白/草稿节点直接追加来源不丢草稿、「查看上下文」清晰区分 `共享背景` 与 `分支来源` 并可回跳；
  - 「归档分支」对多源汇合节点保护得当（仅收起单源分支，保留汇合节点并显示 `已归档来源` 虚线胶囊，归档页一键无损恢复）；
  - 三视图共享同一批 `InkStroke` 与对话节点，阅读视图边缘多色胶囊与 `↑`/`↓` 跳回体验轻盈。
- **最偏离初衷的 4 项结构性摩擦**：
  1. **三视图往返丢失固定图钉 + 入口不对称**：源码核实 `enterReading` / `leaveReading`（`src/components/reading/readingActions.ts:6-37`）每次切出 `阅读` 到 `分屏`/`画布` 会直接清空 `view.reading`，导致此前固定的图钉与配色全部丢失；且进入 `分屏` 后顶栏 `阅读 | 分屏 | 画布` 切换条消失。
  2. **多模态/数学 PDF 局部选区与手写直觉断层**：图片/PDF 矩形框选依赖无提示的 `Alt+拖动`，自由套索与手势画圈在图片节点上均不生效；手绘箭头只认单笔成型、不支持两笔画；PDF 区域选区在「查看上下文」中预览区几乎全白，且文本层含控制符（`\x18`/`\x10`）。
  3. **高负载文档空间落位重叠**：91 页 PDF 在阅读视图连续提问切回画布后节点全部堆叠（与上轮缺陷 2 印证）；导入第二份 PDF 时直接叠放在第一份正上方；多选节点时顶部浮条遮挡上方节点标题栏，且多选整节点浮条里的 `引出提问` 按钮处于禁用状态。
  4. **细节信息盲区**：阅读视图悬浮窗不提示该对话同时引用了其他文档；独立归档页中多条未回答草稿同名显示 `新建对话 · 1 处引用` 无问题摘要；阅读浮窗输入两行以上文字时末行底部轻微裁切；搜索对同页多命中会列重复卡片。

### 本轮集中修复与全量验绿（2026-12-18 收尾）

已完成 Batch 1 + Batch 2 核心修复并全部通过全量回归验收：
1. **3 项布局缺陷（经 `gpt-6.3-astra` 只读审阅落地）**：
   - 多固定悬浮窗滚出视口防重叠：`placeReadingPopover` 先夹紧再按同边/同组胶囊级联错位再夹紧，`ReadingDialogs` + `ReadingPopover` 支持点击置顶；
   - 阅读视图多次「引出提问」画布防重叠：`src/core/graph.ts` 新增 `vacantPositionNear` 避开所有画布可见节点并优先保持非负顺延；
   - 停靠面板下 PDF 自适应缩放：`PdfView` 按实际停靠宽度 `width` 派生 `pageView.pdfZoom`，保持工具栏百分比与 `data-ink-scale` 手写笔迹严格对齐。
2. **三视图图钉记忆与新导入文档防重叠**：`readingActions.ts` 在三视图往返时按文档记住 `pins`/`free`/`zoom`/`fit`/`scrollTop`；`useSources.ts` 导入新文档使用 `vacantPositionNear` 自动避让已有窗口。
3. **阅读视图与画布快捷键闭环**：
   - 阅读视图补齐 `Esc`（依次清选区 → 关悬浮窗 → 关画笔）、`⌘/Ctrl+F` 页内查找（`NodeSearch` 兼容 `.reading-view`）、`⌘/Ctrl + =/+/-/0` 缩放、单键 `P`/`F`/`?`；
   - 画布补齐画笔/橡皮态 `Esc` 退回选择、`⌘/Ctrl + =/+/-/0` 缩放、`⌘/Ctrl+A` 全选、`⌘/Ctrl+D` 复制副本、`?` 呼出快捷键帮助、`⌘+X` 延迟剪切明确 toast 反馈、工具栏 Tooltip 与《快捷键》面板清单补全。
4. **连线背对侧边防穿模**：`src/core/geometry.ts` 新增 `autoDetourRoute`，自定义端点指向背离另一端时自动生成卡片外侧平滑绕行点。
5. **体验打磨**：分屏停靠文档标题栏新增快捷 `阅读` 入口；阅读悬浮窗新增跨文档来源 `+N` 徽章与自适应多行输入高度防裁切；归档页草稿节点展示草稿文本摘要。

- **最终全量验证**：`npm run build` PASS · Vitest **22 文件 / 176/176** PASS · Playwright Chromium **99/99** PASS · Playwright iPad WebKit **16/16** PASS · `npm run format:check` & 全修改文件 ≤ 600 行 PASS。
