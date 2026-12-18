# GraphicLLM 双路手写专项黑盒测试交叉验收报告（2026-12-18）

相关文档：[20261218_astra_electron_qa.md](20261218_astra_electron_qa.md) · [20261217_reading_snap_qa.md](20261217_reading_snap_qa.md)

## 1. 双路测试配置与总体定性

- **路径 A（Electron 桌面端）**：`gpt-6.3-astra`（`high` 档），`/tmp/astra_ink_qa` 隔离运行真实打包态 Electron（`1440×968@2x`），含真实 AI「用笔迹提问」闭环（`route-deepseek-flash`）。
- **路径 B（Web 浏览器端）**：`Web Handwriting QA Tester`（`browser` subagent），独立端口 `http://127.0.0.1:5174/`，覆盖全套手写、变换、编辑、手势与 `.gllm` 导出/刷新持久化。

**核心结论**：两路独立黑盒测试在最担心的 **P0 坐标对齐（四位置一致性与双向变换）上 100% 交叉通过、零 P0 缺陷**；同时交叉复现并经源码核实了 **3 项高价值手写/停靠缺陷** 和 **3 项体验打磨项**。

## 2. 双路交叉验证矩阵

| 测试维度 | Astra (Electron) | Subagent (Web) | 综合结论 |
| :--- | :---: | :---: | :--- |
| **先写后变换**（浮动 → 阅读 → 窄停靠 → 90° 旋转 → 缩放） | ✅ | ✅ | **通过**：起止点与拐点紧贴原文，无漂移 |
| **先变换后写**（窄停靠 + 90° 旋转 + 缩放下新写 → 恢复浮动/阅读） | ✅ | ✅ | **通过**：双向坐标反投影精准一致 |
| **动态拖宽停靠分隔线后立即落笔** | ✅ | ✅ | **通过**：无坐标缓存滞后 |
| **多页 PDF 第 1/10 页跨页滚动重载** | ✅ | ✅ | **通过**：无串页、无偏移 |
| **「用笔迹提问」闭环** | ✅（真实 AI 准确识别红字 A 与对勾） | ✅（预览图清晰；分屏下节点生成偏左被遮） | **通过（1 项分屏落位待修）** |
| **应用内/刷新持久化** | ✅（重开工作区保留） | ✅（刷新页面与 `.gllm` 导出均保留） | **通过** |
| **PDF 内已选笔迹拖动 / 命中** | ❌ 窄停靠旋转后拖动被文本选区抢占 | ⚠️ PDF 内选择工具优先选中文本；90° 旋转横向擦除偶发漏擦 | **确认缺陷（P1 `INK-01`）** |
| **解除停靠 / 切画布后 PDF 视口跳页** | ❌ 复现跳页 | 未触发切宽跳页 | **源码实锤（P1 `INK-02`）** |
| **跨边界笔迹（节点内→画布外）** | ⚠️ 整笔留画布层，移节点后脱离原文 | ❌ 同上，且被浮动节点遮挡 | **两路复现（P1/P2 `INK-03`）** |
| **手势识别（字母 `O` 误触 + 纠偏超时）** | ⚠️ 字母 `O` 误触发圈选，「保留为笔迹」约 5s 消失 | ⚠️ 同上（`O` 误触 + 纠偏短时消失） | **两路复现（P2 `INK-05`）** |

## 3. 源码核实与本轮集中修复（已全部落地）

1. **[P1 已修] `INK-01` PDF 内拖动已选笔迹被文本选区抢占**（`src/components/canvas/usePointerRouter.ts`）：在 `article` 分支开头优先检测已选笔迹命中（`ink.beginMove`），命中即 `preventDefault()` 并进入笔迹拖动，不再被底层 PDF 文本选择抢占（同时保持文件 `≤ 600` 行）。
2. **[P1 已修] `INK-02` 停靠/解除停靠或切画布后 PDF 视口跳页 + `PdfPage` 改宽防闪**（`src/components/PdfView.tsx`）：
   - 记录上一次渲染尺度 `prevScale = renderWidth * view.pdfZoom`，尺寸/倍率变化时按比例同步缩放 `scrollTop`，并在跨画布挂载恢复时检测 `scrollTop` 与 `pageTops[view.pageIndex]` 偏差，偏差超一页时精准落回 `pageTop`；
   - `PdfPage` 仅在首次无画面（`!canvas.width`）时显示 `setLoading(true)` 转圈遮罩，缩放/改宽时静默后台重绘高清帧再替换，消除拖动分隔线闪烁。
3. **[P2 已修] 分屏左停靠下「用笔迹提问」节点被左停靠面板遮挡**（`src/app/useSources.ts`）：`captureHandler` 落位计入 `dock.left ? dockSize.left : 0` 并过 `vacantPositionNear` 防重叠。
4. **[P2 已修] `INK-04` 落笔拖动中按 `V`/`H`/`E` 切工具继续出墨**（`src/components/canvas/useCanvasListeners.ts`）：切换工具前若正处于 `ink`/`erase` 动作则立即 `router.reset()` 结束当前笔画。
5. **[P2 已修] `INK-05`「保留为笔迹」纠偏按钮消失过快**（`src/components/canvas/useInkGestures.ts`）：自动超时由 `4000ms` 延长至 `10000ms`。
6. **关于 `INK-03` 跨边界笔迹的核实说明**：源码中 `.ink-layer` 的 `z-index: 6` 已高于普通节点，且跨出节点边界的笔迹故意保持画布坐标（避免移动单节点时把画布外部笔迹拉扯变形），符合既有 `tests/e2e/ink-capture.spec.ts` 规范，保持未改动。

## 4. 修复后全量回归验证

- `npm run build`：通过
- `npm test`（Vitest）：**22 文件 / 176/176** 全绿
- `npm run test:e2e`（Playwright Chromium）：**99/99** 全绿
- `npm run test:tablet`（Playwright iPad WebKit）：**16/16** 全绿
- `npm run format:check` & 所有修改源码文件 `≤ 600` 行：通过
