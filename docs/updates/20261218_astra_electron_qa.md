# GraphicLLM 真实 Electron 桌面端黑盒实测（`gpt-6.3-astra`）与收尾修复报告（2026-12-18）

相关文档：[20261217_reading_snap_qa.md](20261217_reading_snap_qa.md) · [requirements.zh-CN.md](../requirements.zh-CN.md) · [reading-view.zh-CN.md](../reading-view.zh-CN.md)

## 1. 实测方式与覆盖范围

- **测试执行者**：`gpt-6.3-astra`（`high` 档），工作目录隔离在 `/tmp/astra_qa_run`，严格不读取项目源码。
- **运行载体**：真实打包态 GraphicLLM Electron 桌面端窗口（`1440×968@2x`，独立 `qa-profile`，走 Electron 主进程代理无 CORS 限制），逐帧截屏并通过 `view_image` 肉眼审视真实渲染画面。
- **真实素材**：桌面两份真实 PDF（91 页伴读讲义、25 页参考答案）与真实模型服务 `https://api.caocheng.com.cn/v1`（成功拉取 14 个模型并选用 `route-deepseek-flash`）。
- **进程清理**：Astra 实测结束后发送 `quit` 干净关闭 Electron，无残留孤儿进程。

## 2. 真实桌面端端到端实测结果

| 模块 | 实测结论 | 核心验证项 |
| :--- | :--- | :--- |
| **1. 模型配置与真实 AI 流式多轮对话** | ✅ 核心闭环通过（1 项协议提示） | 拉取 14 个模型并选择 `route-deepseek-flash`、改 `baseUrl` 保留手动 Key、点外保留草稿 / 取消丢弃、真实流式生成 Markdown + KaTeX 分式、第二轮追问正确继承前文（求和 210）。注：该上游端点 `Responses` 协议测试连接成功但实际生成报错，切 `Chat Completions` 正常。 |
| **2. 核心图状思考闭环** | ✅ 联合追问/折叠通过；发现 1 项 P1（已修） | PDF 选区真实回答形成节点 B → 从来源 A 拖箭头指向 B 触发「点击画布放置联合提问」跟随箭头 → 放置联合节点 C → 「查看上下文」正确展示共享背景与分支来源；节点 B 折叠/展开正常。发现 **BUG-01**：通过菜单连续导入两份 PDF 时仍几乎重叠（见 §3 已修复）。 |
| **3. 布局与交互回归** | ✅ 停靠/滚动/阅读全绿；发现 1 项 P1（已修） | 停靠 PDF 缩窄至 ~246px 右侧无裁切且标题栏有「阅读」入口；下滚 160px 时区域绑定节点与联合节点精确移动 `-160px`，整篇引用与自由节点 `0px`，顶/底边界追加滚动零漂移；阅读视图连续两次划词提问回画布卡片分离、双固定悬浮窗滚出视口精确错开 `24×32px` 且点击置顶、切分屏/画布返回保留图钉与配色、`⌘+F` 页内查找、`Esc` 分层退出、`⌘+`/`⌘-`/`⌘0` 缩放、8 行输入底部完整、跨文档 `+1` 徽章全部通过。发现 **BUG-02**：背侧端点连线仍有一段被目标卡片遮挡（见 §3 已修复）。 |
| **4. 桌面端快捷键与归档** | ✅ 快捷键与归档摘要通过；发现 1 项 P2（已修） | `P→Esc` 退回选择、`⌘+`/`⌘-`/`⌘0`（`37%→44%→37%→100%`）、`⌘+A` 全选、`⌘+X` 弹出「已剪切，粘贴后移动」、`?` 打开快捷键面板、`⌘+T`/`⌘+W` 桌面标签操作、归档页展示未回答草稿摘要全部通过。发现 **BUG-03**：`⌘+D` 复制未回答节点时未带出草稿文本（见 §3 已修复）。 |

## 3. 针对 Astra 新发现缺陷的通宵核实与修复

1. **[P1 已修] BUG-01 多 PDF 通过画布菜单导入仍几乎重叠**（`src/app/useSources.ts`）
   - **根因**：点击画布菜单/右键导入时 `openAdd(at)` 传入了固定菜单坐标 `sourcePosition.current`，`positionForNewSource` 命中早退分支直接返回该坐标，绕过了 `vacantPositionNear` 防重叠检查。
   - **修复**：统一先计算 `preferred`（无论来自菜单坐标还是视口左上角），再全部通过 `vacantPositionNear(current, preferred, size)` 避让画布上已有节点。
2. **[P1 已修] BUG-02 连线端点拖至背对侧边仍有一段穿模**（`src/core/geometry.ts`）
   - **根因**：`autoDetourRoute` 此前把绕行点放在两节点中间 `midX` 上方，导致第二段曲线从中间上方斜切向目标节点右侧时擦过目标卡片右上角。
   - **修复**：单端背向时将绕行点水平/垂直对齐到背侧卡片的外侧角（外扩 `44px`），确保两段三次贝塞尔曲线完全沿卡片外侧包络绕行，并同步强化 `tests/unit/edge-anchors.test.ts` 断言。
3. **[P2 已修] BUG-03 `⌘+D` / 复制未回答节点未保留草稿文本**（`src/components/canvas/useCanvasClipboard.ts`）
   - **根因**：草稿文本独立存在 `store.get().draftsByNodeId`，`applyPaste` 创建副本节点时未同步复制草稿。
   - **修复**：在非移动（复制/副本）粘贴完成后，按 `payload.nodes` 与 `result.ids` 映射同步复制原节点的 `draft.text` 与 `imageAssetIds`。
4. **其余观察项（保留记录，按需后续跟进）**：
   - `Responses` 协议在 `api.caocheng.com.cn` 上测试通过但流式生成失败（上游端点兼容差异，`Chat Completions` 正常）；
   - 联合上下文中部分 PDF 折叠展开项为空（与前轮观察到的 PDF 文本层/区域截图一致）；
   - 剪切原件再粘贴回同位置附近可能与已有副本重合。

## 4. 修复后全量回归验证

- `npm run build`：通过
- `npm test`（Vitest）：**22 文件 / 176/176** 全绿
- `npm run test:e2e`（Playwright Chromium）：**99/99** 全绿
- `npm run test:tablet`（Playwright iPad WebKit）：**16/16** 全绿
- `npm run format:check`：通过
