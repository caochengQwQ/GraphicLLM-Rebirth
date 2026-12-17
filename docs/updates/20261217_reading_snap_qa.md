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

### 下轮黑盒 QA 新增必测项
1. **黑盒快捷键直觉与绑定合理性测试**：不看源码、不先看快捷键说明，让测试员仅凭界面布局与桌面软件常见习惯去推测并尝试各类快捷键（画布工具切换、缩放/适应、撤销/重做、搜索/查找、复制/粘贴/删除、关闭/取消、阅读视图操作、标签页切换等），重点评估：
   - 符合用户肌肉记忆的常用快捷键是否能正常触发；
   - 实际生效结果是否符合预期、是否存在误触/焦点冲突/绑定不合理。
2. **补完本轮中止的深水区验证**：停靠 PDF 到底/到顶边界继续滚动与画布空白处平移、连线箭头四边端点拖动/保持选中/双击复位与全局视觉巡检。
3. **二阶段「设计意图对齐」黑盒体验验收（黑盒 + 产品设计思路/灵感文档，仍不看源码）**：在完成纯黑盒测试后，提供原始产品设计思路、灵感来源与需求文档（如 `docs/requirements.zh-CN.md`、`docs/reading-view.zh-CN.md` 及维护者提供的设计灵感文档），让测试员带着真实产品愿景深度使用软件，重点评估核心理念是否真正落地、交互流程是否偏离初衷、以及还有哪些未满足的关键场景。
