# GraphicLLM 0.5 重构与修复实施规范

日期：2026-12-10　基线版本：0.4.5（git `a9d99b3`）

本规范是 GraphicLLM 本轮重构与修复的**唯一权威实施依据**。所有数据结构、迁移规则、算法公式、视觉 Token、界面文案与波次门禁均已锁死，**实现方不得自由发挥**。

---

## 0. 范围边界与给实现方（GPT）的硬红线

### 0.1 纳入与明确排除

- **保持现有技术栈底座做分层重构**（React 19 + TypeScript + Electron + Capacitor + EmbedPDF/PDFium），不更换开源手写底座，**不新增 npm 依赖**。
- **本轮明确不做（严禁顺手改动）**：
  1. **手写手感底层优化**（`getPredictedEvents()`、Canvas 2D `desynchronized: true` 局部增量重绘、iPad 原生 `PKCanvasView` 瞬时落笔层）——后置到下一阶段。
  2. **iPad 开发签名与证书分发**（P3-2）。
- **必须保留的既有强项（不得退化）**：
  - 图语义：兄弟分支隔离、循环检测边界、联合追问区分共享背景与分支贡献；
  - 安全：Electron `contextIsolation` / `sandbox` / CSP / IPC `allowedSender` / `redirect: 'error'`、iPad 拒绝重定向与带凭据 URL、ZIP 解压上限（单文件 150MB / 总计 500MB / 源文件 250MB）、Markdown 禁外链图片、API Key 绝不写入工作区与 `.gllm` 导出文件。

### 0.2 给实现方（GPT）的硬约束（逐条验收，违者打回）

1. **禁止过度防御与臆测兜底**：
   - 仅允许在外部 I/O 边界写 `try/catch`（IndexedDB、网络请求与 SSE/JSON 解析、文件导入/ZIP 解压、剪贴板、系统钥匙串/IPC、PDFium 调用）。禁止在纯内存图计算与渲染路径里吞错。
   - 严禁新增本规范未列出的兜底分支、静默降级开关、兼容性 shim 或废弃代码保留；标明删除的代码与文件必须彻底删净。
   - 严禁手写多标签实时协同同步（无实体 `rev`、无 `BroadcastChannel` 增量合并、无冲突弹窗）。
2. **禁止堆砌说教文案、禁止英文绕过白名单与多余控件**：
   - 界面中所有用户可见文案（含按钮文字、悬停 `title`/`tooltip`、表单标签、错误提示与 `aria-label`）**必须严格使用第 7.2 节白名单中的确切中文字符串**（`throw new Error` 的既有中文错误消息及行业通用缩写 `API Key` / `Markdown` / `PDF` / `PNG` / `.gllm` / `px` / `tokens` 除外）。严禁新增说明段落、新手提示、免责文案、多余 Toast 或设置开关。
   - **严禁通过改写英文（含英文悬停提示、`aria-label` 或表单标签）来绕过中文白名单**。若实现中发现白名单缺词或认为需要增改文案，**必须停止并向维护者提出异议**，经确认更新第 7.2 节白名单后再改动，严禁自行填入白名单外文案或英文替代词。
   - 所有焦点轮廓严格只写 `:focus-visible`，严禁鼠标点击后残留焦点框。
3. **视觉零漂移**：
   - `src/**/*.{css,ts,tsx}` 与 `electron/*.cjs` 中（排除 `node_modules` 与第三方 CSS）严禁出现第 6 节 Token 表之外的任意硬编码 Hex 颜色、圆角、阴影或 `< 12px` 字号；半透明色只允许 `color-mix(in srgb, var(--token) N%, transparent)`，禁止手写 `rgba()` 绕过限制。
4. **代码与测试纪律**：
   - 不写复述代码含义的注释；不做与当前 Wave 无关的顺手改动；渲染层严禁对按 ID 查找的数组结果使用非空断言 `!`。
   - 纯函数逻辑（迁移、图语义、序列化、几何）在 `vitest` 中测；IndexedDB 与 UI 交互在 `Playwright` 中测；严禁向生产代码注入测试钩子。
   - 每个 Wave 结束必须通过 `npm run check`（`npm run build && npm test && npm run test:e2e`）。

---

## 1. 状态与数据模型（四域分离 + Schema v2）

彻底废弃 `src/core/store.ts` 的「整份 `Workspace` 快照撤销」与「视图/生成态混入持久化图数据」，拆分为 4 个正交域：

| 状态域 | 内存结构与内容 | 进撤销栈 | 持久化 |
| :--- | :--- | :---: | :--- |
| **1. `GraphDocument`** | 归一化按 ID 存储：`workspace`、`canvasesById`、`nodesById`（含 `turns`、`references`、`frozenInputs`）、`inkById`（无 base64、无滚动/页码/相机） | 是（按 `canvasId` 分栈，实体级逆向补丁） | IndexedDB `graphicllm-v2` 分片增量写入（脏集 debounce `300ms` / maxWait `1500ms`） |
| **2. `GenerationRuntime`** | `runsByNodeId`: `{ runId, turnId, status, streamingAnswer, toolStatus?, abortController, error? }` | **否** | 生成期间 UI 只读 `runtime`；store 内 `Turn.answer` 仅在 `1000ms` 节流点与结束时更新并落盘 |
| **3. `CanvasViewState`** | `viewStateByCanvasId`: 相机 `viewport`、节点阅读位置与 `pageIndex`、停靠与视图偏移 `dockOffsets` / `dockBaselines`、`referenceOpacity` | **否**（停靠亦不进撤销栈） | `view_state` 表（按 `canvasId` 存小 JSON，debounce `800ms` + `pagehide`/`visibilitychange` flush） |
| **4. `InteractionState`** | `selectedNodeIds`、`selectedInkIds`、`activeSelection`、`arrowState`、`cutState`、`contextMenu`、`focusScope`、`readOnly` | **否** | 纯内存，不持久化 |

### 1.1 完整 TypeScript 类型定义（`src/core/types.ts`）

合并旧版 `question` 与 `conversation` 为单一 `dialog` 节点；全系统只有 `document`（PDF / Markdown / 纯文本 / 图片）和 `dialog` 两类节点：

```ts
export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export type NodeKind = 'document' | 'dialog';
export type NodeSizePreset = 'S' | 'M' | 'L';
export type SelectionKind = 'whole' | 'text' | 'rect' | 'lasso';

export const NODE_SIZES: Record<NodeSizePreset, { width: number; height: number }> = {
  S: { width: 360, height: 260 },
  M: { width: 520, height: 480 },
  L: { width: 680, height: 760 },
};
export const NODE_MIN_SIZE = { width: 300, height: 200 };

export interface TextInkAnchor {
  kind: 'text';
  sourceId: string;
  turnId?: string;
  blockIndex: number;
  charStart: number;
  charEnd: number;
  offsetPx: Point;
}

export interface PageInkAnchor {
  kind: 'page';
  sourceId: string;
  pageIndex: number;
  point: Point; // 未旋转页内归一化坐标 [0, 1]
}

export type InkAnchor = TextInkAnchor | PageInkAnchor;

export interface InkPoint extends Point {
  pressure: number;
}

export interface InkStroke {
  id: string;
  canvasId: string;
  /** 无锚点时为世界坐标；有锚点时为相对锚点原点在 zoom=1 下的 CSS px 偏移 */
  points: InkPoint[];
  anchor?: InkAnchor;
  color: string;
  width: number;
}

export interface SourceSelection {
  kind: SelectionKind;
  quote: string;
  /** sourceId 指向 dialog 节点时必填：整篇引用取创建时最后一个 answered turnId；选区取所在 turnId */
  turnId?: string;
  pageIndex?: number;
  rects?: Rect[];
  polygon?: Point[];
  startOffset?: number;
  endOffset?: number;
  imageAssetId?: string; // 指向 assets 表 SHA-256 键
}

export interface Reference {
  id: string;
  sourceId: string;
  selection: SourceSelection;
  route?: Point;
}

export type InputSource = Omit<Reference, 'id' | 'route'>;

/** 跨画布复制/剪切时越过选区边界的上游只读冻结块；id 与 seq 必须沿用原 nodeId/turnId 及其原 seq */
export interface FrozenContextBlock {
  id: string;
  seq: number;
  parentIds: string[];
  sourceTitle: string;
  kind: 'document' | 'turn' | 'image';
  text: string;
  assetId?: string;      // PDF 保留本地资产引用，页数与 embeddedText 从 document_manifests[assetId] 读
  imageAssetId?: string;
  selection?: SourceSelection;
}

export interface Turn {
  id: string;
  seq: number;
  question: string;
  answer: string;
  status: 'streaming' | 'answered' | 'error';
  error?: string;
  imageAssetIds?: string[]; // 问题框粘贴的附图或摘录附图
  createdAt: string;
}

export interface GraphNode extends Rect {
  id: string;
  canvasId: string;
  seq: number;
  kind: NodeKind;
  title: string;
  content: string;          // 仅 Markdown/纯文本资料节点存正文；PDF 节点为空串（页文本存 document_pages）
  documentFormat?: 'markdown' | 'text';
  imageAssetId?: string;    // 图片资料节点
  assetId?: string;         // PDF 资料节点（SHA-256）
  pageCount?: number;
  turns: Turn[];            // 仅 dialog 使用；已 answered 轮次不可变
  references: Reference[];  // 节点初始上游引用（仅 dialog 使用）
  frozenInputs?: FrozenContextBlock[]; // 跨画布复制/剪切带来的越界上游，统一作为 turn 1 父节点
  collapsed: boolean;
  archivedAt?: string;
  createdAt: string;
  captureId?: string;
}

export interface CanvasMeta {
  id: string;
  workspaceId: string;
  title: string;
  createdAt: string;
}

export interface ProviderSettings {
  preset?: 'openai' | 'deepseek' | 'anthropic' | 'openrouter' | 'ollama' | 'custom';
  protocol: 'responses' | 'chat';
  baseUrl: string;
  model: string;
  contextWindow?: number;   // 默认 128000
}

export interface WorkspaceMeta {
  id: string;
  version: 2;
  name: string;
  activeCanvasId: string;
  openCanvasIds: string[];
  closedTabs: { canvasId: string; index: number }[];
  provider: ProviderSettings;
  nextSeq: number;
  updatedAt: string;
}

export interface NodeViewState {
  scrollTop: number;
  scrollLeft: number;
  pageIndex: number;
  pdfZoom: number;
  rotation: 0 | 90 | 180 | 270;
}

export interface CanvasViewState {
  canvasId: string;
  viewport: { x: number; y: number; zoom: number };
  nodes: Record<string, NodeViewState>;
  dock: { left?: string; right?: string };
  dockSize: { left: number; right: number };
  dockFollowPaused: { left: boolean; right: boolean };
  dockOffsets: { left: number; right: number };
  dockBaselines: Record<string, number>; // nodeId -> 绑定时的 F₀
  referenceOpacity: number;
}

export interface Draft {
  nodeId: string;
  text: string;
  imageAssetIds: string[];
  updatedAt: string;
}

export interface CaptureResult {
  id: string;
  question: string;
  answer: string;
  status: 'streaming' | 'answered' | 'error';
  error?: string;
}

export type ArrowState =
  | { kind: 'idle' }
  | { kind: 'dragging'; sources: InputSource[]; from: Point; to: Point }
  | { kind: 'placing'; sources: InputSource[]; viaIds: string[]; to: Point };

export type PatchTable = 'nodes' | 'ink';
export type PatchOp =
  | { op: 'put'; table: PatchTable; id: string; value: GraphNode | InkStroke }
  | { op: 'patch'; table: PatchTable; id: string; fields: Record<string, unknown> }
  | { op: 'delete'; table: PatchTable; id: string };

export interface HistoryEntry {
  id: string;
  canvasId: string;
  label: string;
  forward: PatchOp[];
  inverse: PatchOp[];
}
```

### 1.2 v1 → v2 确定性迁移（新库 `graphicllm-v2`，不在 IDB `upgrade` 内做异步 hash）

- v2 使用独立数据库名称 **`graphicllm-v2`**。启动时若 `graphicllm-v2` 为空且旧库 `graphicllm`（v1）存在，用普通只读事务读取 v1 工作区与资产 → 内存执行纯函数 `migrateV1ToV2()`（可直接在 `vitest` 单测）→ 写入 `graphicllm-v2`；**保留旧库 `graphicllm` 不删**作为天然迁移前备份。
- **v1 → v2 逐条写死规则**：
  1. **全部资产重算 SHA-256**：v1 `assets` 表中以 uid 为键的 PDF，以及节点/选区中的 base64 图片（`node.image`、`selection.image`），一律重算内容 SHA-256 写入 v2 `assets` 表并回写 `assetId` / `imageAssetId`。
  2. **旧 `question` → `dialog`**：
     - `status === 'answered'` 且 `answerMode !== 'demo'`：生成 1 条 `Turn(status: 'answered')`（原 `question.image` 写入该 `Turn.imageAssetIds`）；
     - `answerMode === 'demo'` 或 `status === 'draft'`：不生成 `Turn`，原 `question` 与 `imageAssetId` 写入 `drafts[nodeId]`；
     - `status === 'generating'`：生成 1 条 `Turn(status: 'error', error: '上次生成已中断，可以重试。')`；
     - `status === 'error'`：若 `answer` 非空生成 `Turn(status: 'error', error)`，否则将 `question` 与 `imageAssetId` 写入 `drafts[nodeId]`。
  3. **旧 `conversation` → `dialog`**：
     - 若存在 `messages`：按相邻 `(user, assistant)` 成对转为 `Turn[]`，末尾多余的未配对单条丢弃；
     - 若无 `messages` 但有 `content`（如导入的 JSON/粘贴对话）：按 `**我：**` / `**AI：**` 段落拆分转为 `Turn[]`；若无法拆分则保留为 `kind: 'document', documentFormat: 'text'` 节点，不丢内容；
     - `selection.conversationSnapshot`：按其包含的完整轮数映射到对应 `turnId`（取最后一个完整轮次）。
  4. **尺寸与笔迹**：节点宽高夹紧至 `width >= 300, height >= 200`；不带 `pageIndex` 的旧文本墨迹锚点冻结为当前世界坐标并移除 `anchor`。
  5. **视图态抽离**：抽离 `viewport`、`scrollTop`/`scrollLeft`/`pageIndex`/`pdfZoom`/`rotation`/`dock`（丢弃 `top`/`bottom`）/`dockSize`/`referenceOpacity` 至 `view_state`。
  6. **模型配置与加载复位**：删掉 `provider.mode` 与 `answerMode`（其余 `baseUrl`/`model` 原样保留）；分配连续递增 `seq`。加载 v2 时，任何残留 `Turn.status === 'streaming'` 一律复位为 `status: 'error', error: '上次生成已中断，可以重试。'`。

---

## 2. 撤销历史、持久化、多工作区与并发控制

### 2.1 实体级逆向补丁历史（`src/core/history.ts`）

- 按 `canvasId` 独立维护 `past`（上限 100）与 `future`；**画布级操作（新建/重命名/删除画布）、跨画布移动、停靠切换均不进撤销栈**。
- **5 条硬规则**：
  1. **禁止 `pointerDown` 压栈**：拖动节点、缩放节点、调路由点在 `pointerDown` 只记内存起始值；`pointerUp` 仅当位移或尺寸变化 `> 3px` 才提交 1 条 `HistoryEntry`，否则放弃。
  2. **AI 回答永不被意外撤销**：提问提交与流式完成不进撤销栈。**关键护栏**：每次 `beginRun`（含首轮、续问与重试）立即从当前画布的 `past`/`future` 中剔除所有修改该节点存在性（创建/删除）或 `references` 的条目，防止按撤销/重做把已有或新生成的回答节点抹掉。
  3. **删除/归档正在生成的节点**：先 `abort()` 终止该节点的运行，再执行删除/归档。
  4. **统一命令入口**：工具栏、快捷键、Electron 菜单、iPad 快捷键一律调用同一个 `executeHistoryCommand('undo' | 'redo')`。
  5. **状态自洽**：每次 `undo` / `redo` / `delete` 结束后同步执行 `reconcileInteractionState()`，任一失效的 `arrowState`（`sources`/`viaIds`）立即复位为 `{ kind: 'idle' }`，同步清理失效选中 ID。

### 2.2 IndexedDB `graphicllm-v2` 分片存储、单写者锁与 `.gllm` v2

| Object Store | Key / Index | 内容 |
| :--- | :--- | :--- |
| `workspaces` | `id` | `WorkspaceMeta` 列表 |
| `canvases` | `id`（idx: `by_workspace`） | `CanvasMeta` |
| `nodes` | `id`（idx: `by_canvas`） | `GraphNode` |
| `ink` | `id`（idx: `by_canvas`） | `InkStroke` |
| `drafts` | `nodeId` | `Draft { nodeId, text, imageAssetIds, updatedAt }` |
| `view_state` | `canvasId` | `CanvasViewState`（读时忽略不存在的 `nodeId`，下次写入自然清理） |
| `assets` | `hash`（SHA-256） | `{ hash, mimeType, name, data: ArrayBuffer }` |
| `document_manifests` | `hash` | 确定性本地 PDF 概述、目录与页统计 |
| `document_pages` | `[hash, pageIndex]` | PDF 逐页纯文本 |
| `compressions` | `unitHash` | 纯文本上游线性段压缩摘要缓存（LRU 上限 500） |
| `backups` | `id` | 导入前的自动备份（仅存工作区记录与 `view_state`，**不重复存资产字节**；保留最近 5 份） |

- **单写者并发控制**：
  - Electron：`app.requestSingleInstanceLock()`，第二次启动直接聚焦已有主窗口。
  - iPad：保持主画布唯一写者；摘录落盘后必须调用 `flushNow()` 再 ack；`pendingCaptures` 逐条校验，坏条目直接 ack 丢弃。
  - 浏览器：按工作区 `id` 持有会话级独占 `navigator.locks.request('graphicllm-ws-' + workspaceId)`；未抢到锁的标签页进入**只读模式**（顶栏提示「已在其他窗口打开」，禁用全部写命令含发送、草稿和 `view_state`，仅允许浏览和导出）。
- **资产回收（GC）**：**仅在应用启动时**执行一次，前提是 `navigator.locks.query()` 显示无其他 `graphicllm-ws-*` 锁；标记范围 = 所有 `workspaces` + `backups` 引用的全部资产 hash，清理无引用的 `assets` / `document_manifests` / `document_pages`。
- **崩溃页与启动自救（P0-3）**：
  - 崩溃页「保存恢复数据」导出标准 `.gllm` 包（不发明缺资产退化格式）。
  - 启动加载失败页仅提供两个按钮：**「导出原始数据」**（直接导出原始记录）与**「以空工作区启动」**（新建空工作区，原数据原封保留不覆盖）。
- **`.gllm` v2 打包与导入规范**：
  - ZIP 结构：`workspace.json`（含 `format: 'graphicllm'`, `version: 2`, `workspace`, `canvases`, `nodes`, `ink`, `viewStates`, `assets` 清单；**不含** `drafts`/`document_pages`/`document_manifests`）+ `assets/<sha256>.<pdf|png|jpeg|webp>`。
  - 导出时收集全部资产引用：`node.assetId`、`node.imageAssetId`、`turn.imageAssetIds`、`ref.selection.imageAssetId`、`frozenInputs` 中的 `assetId`/`imageAssetId`。
  - 导入时校验每个资产文件的实际 SHA-256 必须与文件名和清单一致，不一致即拒绝；若导入包为 `version === 1` 则先走 `migrateV1ToV2()`。全平台导入前先写 1 份 `backups`；导入弹窗默认**「作为新工作区打开」**，另提供**「合并为新画布」**（全部 ID 重新生成，所有 `seq += workspace.nextSeq`）和**「替换当前工作区」**。

---

## 3. 上下文工程、提示词缓存与文件工具调用

### 3.1 逐字节稳定前缀的不可变材料块序列化（`src/core/context.ts`）

- **5 层结构**（Responses API 与 Chat Completions 同构）：
  1. **Layer 0 — 固定 `tools` 数组**：服务端支持工具时，始终发同一份字段顺序冻结的 2 工具 Schema（Wave 2 启用）。
  2. **Layer 1 — 常量 `system` / `instructions`**：单一静态版本化指令，无时间戳/画布名/演示提示，说明 `parents` 表达 DAG 依赖、选区表示当前焦点、禁止编造未读页面。
  3. **Layer 2 — 确定性拓扑序上游与本节点前序材料块**：
     - 覆盖集合 = 当前节点 `references` + `frozenInputs` 的可达上游子图 + **当前节点已完成的第 `1..k` 轮**（续问时本节点历史同样以 turn 块进入 Layer 2，严禁展平为 `user/assistant` 交替流；`error` 轮次不进入上下文）。
     - `parents` 规则：节点 `Turn 1` 的 `parents` 为该节点所有初始引用对应的块 ID + 所有顶层冻结块 ID；`Turn k (k >= 2)` 的 `parents` 为 `[Turn(k-1).id]`。
     - **确定性排序**：父先子后拓扑序；平局按不可变 `seq` 升序，再按 `id` 字典序。绝不因拉线顺序、路径长短或共同祖先变化重排已有块。
     - 块格式（严禁包含可变 `title`、坐标、`conversationSnapshot`）：
       - 文本资料：`[BLOCK id=<id> type=text]\n<content>`
       - 图片资料：`[BLOCK id=<id> type=image]\n<content>`
       - PDF 资料：`[BLOCK id=<id> type=file pages=<N> embeddedText=<true|false>]\n<localOverview>`
       - 问答轮次：`[BLOCK id=<id> type=turn parents=<p1,p2>]\nQ: <question>\nA: <answer>`
  4. **Layer 3 — 上游附图**：按所属块在 Layer 2 的顺序排列，编码自 `assets` 表（最长边 `≤ 1280px`）。
  5. **Layer 4 — 动态尾部（最后一条 `user` 消息）**：
     - 标题映射：`[TITLES]\n<id>: <当前最新 title>`；
     - 本次引用焦点（**仅在 `Turn 1` 列出**，续问轮不重复列节点初始焦点）：含 `sourceId`、`turnId?`、`kind`、`pageIndex?`、`quote`；文本选区附选区前后各 `300` 字紧邻上下文，PDF 选区附所在页文本（或裁剪图）；
     - 本轮选区截图与本轮输入框粘贴的附图；
     - 用户本次问题。
- **`prompt_cache_key`**：仅对 OpenAI 端点发送 `sha256(workspaceId + ':' + Layer2第一个块的id).slice(0, 32)`。解析 `usage` 的 `cached_tokens` / `prompt_cache_hit_tokens`。

### 3.2 纯文本上游预算与智能压缩（`src/core/compression.ts`，Wave 2）

- 预算：`M` 默认 `128,000`，`reserveOutput = min(16_000, floor(M * 0.15))`，`reserveFixed = 2_500`，`reserveFiles = 12_000`，`U_max = min(64_000, M - reserveOutput - reserveFixed - reserveFiles)`；触发高水位 `0.65 × U_max`，压缩目标低水位 `0.45 × U_max`。
- 本地估算：ASCII `chars / 3.8` + CJK `chars * 1.45` + 每块 `8`，乘 `1.12`。
- 压缩策略：保护最近 `2` 轮与本次文本选区命中块；在当前上游子图内找出连续无内部分叉线性段（段内块入度 `=1`、子图内出度 `=1`、token `≥ 3,000`），按「**越早、越长**」顺序压缩直至低于低水位。摘要按 `unitHash = sha256(有序块内容哈希列表)` 存 `compressions` 表，固定结构（`[背景与定义]`、`[已确立结论]`、`[关键数据/公式]`、`[未决问题]`，`temperature: 0`）；后续上游**完整覆盖**该段确切范围时直接逐字节复用，中途分叉只发实际继承前缀。压缩失败静默退化为本地头尾截断（每轮首尾 400 字，标注 `[已截断]`，不写缓存）。

### 3.3 文件来源：纯本地概述 + 2 工具 + 20 轮熔断（`src/services/pdfTools.ts`、`src/services/ai.ts`，Wave 2）

- **纯确定性本地概述（零 LLM 摘要调用、无辅助模型配置）**：导入或首次打开 PDF 时，若 `document_manifests[assetHash]` 缺失，通过 PDFium 提取目录、总页数与逐页纯文本写入 `document_pages` 和 `document_manifests`（`localOverview` = 页数 + 是否含内嵌文本 + 带页码目录树 + 首页前 600 字）。PDF `≤ 3` 页且含文本且在预算内可直接附全文；整篇引用只发概述，片段引用另在尾部附选区与所在页/裁剪图。
- **固定 2 工具（仅允许访问当前问题实际继承的 `source_id`）**：
  1. `search_source({ source_id, query, max_results?: 1..15 })`：本地 BM25 + 子串检索 `document_pages`。
  2. `read_pages({ source_id, start_page, end_page, mode?: 'text' | 'image', region?: { x, y, width, height } })`：`text` 最多跨 5 页（硬截断 `≤ 20,000` 字符）；`image` 单次限 1 页，经 PDFium 渲染最长边 `≤ 1280px`。
- **双协议工具循环与看门狗**：
  - **Chat Completions**：按 `index` 拼 `delta.tool_calls`；所有 `role: 'tool'` 消息全部追加完毕后，若本轮有 `mode='image'` 结果，**在所有 `tool` 消息之后**统一追加 1 条 `role: 'user'` 消息合并附图（绝不插在多条 `tool` 消息中间）。
  - **Responses API（`store: false`）**：带 `include: ['reasoning.encrypted_content']`（遇 400 不支持时去掉重试）；从 `output_item.done` / `response.completed.response.output` 收集完整输出项原样回传后接 `function_call_output`。
  - **熔断与超时**：单轮最多 4 个并行调用，**总熔断上限 20 轮**；触及第 20 轮仍请求工具时发最后一次带 `tool_choice: 'none'` 的请求收尾作答（无暂停/续查中间态）。系统指令要求调用工具前不输出过渡语，同时代码层丢弃触发工具调用的中间轮过渡文本，仅保留最终非工具轮正文写入 `turn.answer`。**超时规则**：每轮在收到首个 SSE 分块之前受 `900s` 首块等待超时限制（不误杀长思考推理模型）；收到首个分块后立即清除 `900s` 计时器，仅保留 `90s` 空闲看门狗（每收到分块重置）。Electron `electron/main.cjs` 不加固定总时长超时，由渲染端 `AbortController` 与窗口关闭统一取消。
  - **无工具服务降级**：遇 400/422 且错误含 `tool`/`function`/`unsupported` 时缓存该 `(baseUrl, model)` 无工具并透明重试：Layer 2 发 `localOverview`，Layer 4 按 `reserveFiles` 预算依次填「选区 + 选区所在页及前后各 1 页 + 本地 BM25 Top-6 段落」。

### 3.4 模型配置与已配置判定

- 彻底删除 `mode: 'demo'`、`answerMode`、假回复与 `seed.ts` 三张宣传卡片（**Wave 1 即删**，同步将 E2E 改为 Playwright `page.route` 模拟 SSE）。
- **已配置模型唯一判定条件**：`Boolean(baseUrl.trim() && model.trim() && (isLocalhost(baseUrl) || apiKey.trim()))`。
- Wave 2 补齐服务商预设（`OpenAI` / `DeepSeek` / `Anthropic（兼容接口）` / `OpenRouter` / `Ollama（本机）` / `自定义兼容服务`）、`测试连接`、Electron `safeStorage`（新增 `allowedSender` 校验的 `secret:get/set/delete` IPC）与 iOS Keychain 持久化。

---

## 4. 停靠视图层跟随、交互规则与 4 条几何硬约束

### 4.1 停靠文档视图层跟随（核心数学模型）

- 保留 `scrollBindings` 归属规则（单侧选区衍生分支跟随；整篇引用与双侧汇合不跟随），**默认开启跟随**，停靠面板顶栏只放 1 个「跟随中 / 已暂停」按钮。
- `dockLayout` / `scrollBindings` / `vacantQuestionPosition` / `autoLayout` 统一改读 `CanvasViewState.dock`。
- **增量世界坐标偏移公式（绝不修改 `GraphNode.y` 与 `ref.route.y`）**：
  - `F ← F + (-Δs - p) / viewport.zoom`（`Δs` 为该侧实际钳制滚动增量 CSS px，`p` 为同次联动相机纵向平移 CSS px，单滚侧栏时 `p = 0`）；
  - `offset(node) = (唯一绑定该侧 ? F - F₀ : 0)`，`displayY(node) = node.y + offset(node)`，`screenY(node) = viewport.y + viewport.zoom × displayY(node)`；
  - 纯缩放不重算历史 `F`；拖动绑定节点时按 `node.y = (targetScreenTop - viewport.y) / viewport.zoom - offset(node)` 反算并于松手提交 1 次布局补丁；暂停冻结 `F`，恢复从当下读数续算；取消停靠丢弃视图偏移回到规范坐标。
  - 节点、命中检测、连线端点、目标节点手动路由点、笔迹、框选和创建避让**全部共享同一 `displayRect(node)`**。删除 `recoverHistory` 滚动补偿。

### 4.2 交互状态与多轮/error 语义

1. **统一选择工具**：删去 `SelectionOptions.tsx` 的 `框选节点`/`框选笔迹` 开关。正文文字拖动 = 原生文本选区；PDF 无字区或 `Alt`+内容区拖动 = 节点内矩形选区（仅保留 1 个「自由套索」子切换）；点击标题栏/6px 外边框 = 选节点；空白画布拖动 = 框选节点与画布笔迹。
2. **箭头落点 3 情况与合法祖先联合**：
   - 空白处 → 建默认 **M 号（`520×480`）** `dialog` 节点并聚焦（单击端口/「引出提问」只平移视口，**禁止缩小 `viewport.zoom`**）。
   - 未发送草稿 `T` → 仅此时查环（`T` 不可是来源祖先），通过则追加引用并保留草稿。
   - 含已回答轮次的 `dialog` 节点 `B` → **允许 `B` 是新来源 `A` 的已回答祖先**（`A → C ← B` 无环；仅禁自指或指向未完成节点），进入 `ArrowState.placing`（`viaIds: string[]`）：顶部**唯一**单行状态条「点击画布放置联合提问」（无底部 Toast），对称虚线汇聚到鼠标处半透明幽灵轮廓；点空白处创建 `C`、点另一已回答节点 `D` 追加 `viaIds`、点草稿 `T` 合并进 `T`、`Esc`/右键/切页/撤销重做静默取消。
3. **多轮与 `error` 轮次写死语义**：
   - 已 `answered` 轮次**不可变**；悬停轮次提供「从此轮引出分支」（强制记录 `turnId`，上下文 = `上游 + 1..k`，无「仅第 k 轮」开关）、「修改并另起分支」（以该轮前文在旁建新分支）和「复制」。
   - **`error` 轮次**：点「重试」**原地覆盖**该 error 轮次（不可变规则的唯一例外）；`error` 轮次不进上下文、不可引出分支；存在 `error` 轮次时禁用底部续问框，只显示「重试」。
4. **手绘手势**：支持两笔画箭头（600ms 内补 V 形尖）与闭合圈停顿 220ms 圈选；误识别 4 秒原地浮钮「保留为笔迹」，`Cmd/Ctrl+Z` 先退回墨迹再删笔迹。
5. **归档、剪切与跨画布复制**：
   - 上游归档后，下游节点左侧保留短虚线 + 「已归档来源」胶囊（点击跳归档页）。
   - 剪切保持半透明虚框待移动态，粘贴一步移动，`Esc` 取消。
   - 跨画布复制/剪切：仅复制选中节点及内部边，删去越界 `references`，改由 `frozenInputs`（沿用原 `id`/`seq`）承载，绝不往目标画布写隐藏归档节点。
6. **固定三档尺寸**：**S `360×260`、M `520×480`、L `680×760`**（最小拉伸 `300×200`）；新对话/联合默认 **M**，导入 PDF 默认 **L**，**S** 仅手动切换；**禁止**流式输出期间自动拉高卡片外框。

### 4.3 作用域矩阵（`resolveFocusScope()`）

| 焦点域 | `Cmd/Ctrl+Z` / `⇧⌘Z` | `Cmd/Ctrl+C` / `X` | `Cmd/Ctrl+V` | `Backspace` / `Delete` |
| :--- | :--- | :--- | :--- | :--- |
| **输入框内** | 仅原生文字撤销，到初态停止，绝不穿透画布 | 原生复制/剪切 | 纯文本插入；问题框粘图片存 `assets` 入 `Draft.imageAssetIds` | 原生删字 |
| **只读选区** | 清选区后画布撤销 | `C` 复制纯文本；`X` 无操作 | 清选区后向画布粘贴 | **无操作** |
| **选中节点/笔迹** | 画布补丁撤销/重做 | 写 `application/x-graphicllm-nodes`（仅 `assetId`）+ 降级 `text/plain`；剪切标待移动态 | 内部节点偏移 `(32, 32)` 粘贴；外部按 MIME 建节点 | **均生效**删除选中对象（有已回答下游时二次确认） |
| **画布空白** | 画布补丁撤销/重做 | 无操作 | 优先级：内部节点 → 文件 → 图片 → 纯文本 | 无操作 |

### 4.4 4 条几何渲染硬约束

1. **选区浮条不遮字**：由真实 `Range.getBoundingClientRect()` 定位在首行**上方 `8px`**（顶部空间不足时翻至末行**下方 `8px`**）。
2. **文本笔迹锚定（P1-3）**：可重排文本/对话笔迹使用 `TextInkAnchor`，落笔取最近字符，渲染由字符 `Range` 反算坐标（误差 `≤ 4px`）。
3. **连线锚点实时贴齐高亮且钳制正文区**：从高亮/PDF 页框真实屏幕纵坐标投影至节点左/右外沿 `2px` 处；滚出可视区时严格钳制在**滚动正文容器上下沿**（绝不爬进标题栏/页码栏）并转淡化虚线。
4. **悬浮工具栏避让停靠区**：按扣除左右停靠面板后的剩余画布宽度居中：`left = insets.left + (stageWidth - insets.left - insets.right) / 2`。

---

## 5. 画布模块化拆分与 P2-7 10 项细节修复

- 拆分 `CanvasView.tsx` 为单文件 `≤ 600` 行：`canvas/usePointerRouter.ts`、`canvas/useSelection.ts`、`canvas/useInkGestures.ts`、`canvas/useDockingView.ts`、`canvas/usePlacement.ts`、`canvas/EdgeLayer.tsx`。主监听 effect 仅挂载一次（经 `ref` 读最新状态）；`NodeWindow` 用 `React.memo` 并经 `useNode(nodeId)` 选择性订阅；拖动与流式按 rAF 合并；多选拖动用 `Map`；`InkLayer` 按 `(sourceId, pageIndex)` 失效几何。
- **P2-7 10 项全量修复**：#1 坏摘录逐条校验直接 ack 丢弃；#2 独立截图写盘失败不中断、不重发请求；#3 截图立即提问显式传 `canvasId`/`nodeId`；#4 PDF 框选四边独立钳制 `[0,1]` 再算宽高；#5 笔迹边界循环求最值禁展开；#6 笔迹按顶层 `z-index` 命中窗口；#7 跨窗口复制笔迹未迁锚点先冻结世界坐标；#8 iPad HTTP 204 用 `null` body；#9 PDF 缩放防抖取消旧渲染；#10 长 PDF 缓存页框顶边二分查找页码。

---

## 6. 视觉设计规范：暖纸低眩光工作台（全量锁死）

### 6.1 配色与透明度 Token

| Token | Hex | 用途 |
| :--- | :--- | :--- |
| `--bg-canvas` / `--bg-canvas-dot` | `#F5F4F0` / `#D8D6CE` | 画布暖纸底 / 24px 点阵（`zoom < 0.45` 淡出） |
| `--bg-surface` / `--bg-subtle` | `#FFFFFF` / `#F9F8F5` | 卡片与浮层表面 / 顶栏、左侧轨、PDF 顶内栏、代码块 |
| `--bg-muted` / `--bg-active` | `#EFECE6` / `#E6E2D9` | 悬停底、分段槽底 / 按下底 |
| `--border-subtle` / `--border-default` / `--border-strong` | `#E7E4DC` / `#D7D3C9` / `#B8B3A6` | 内分割线 / 默认 1px 框 / 悬停框与滚动条 |
| `--text-primary` / `-secondary` / `-tertiary` / `-disabled` | `#1C1F22` / `#525860` / `#6F767E` / `#A0A5AC` | 正文 / 次级 / 占位与页码 / 禁用 |
| `--accent-primary` / `-hover` / `-active` / `-soft` / `-border` | `#0F766E` / `#115E59` / `#134E4A` / `#E6F4F1` / `#5EEAD4` | 强调、选中、焦点环、预览箭头 |
| `--semantic-success` / `-bg` | `#15803D` / `#ECFDF3` | 成功 |
| `--semantic-warning` / `-bg` | `#B45309` / `#FEF3C7` | 警告 |
| `--semantic-danger` / `-bg` / `-border` | `#B91C1C` / `#FEF2F2` / `#FECACA` | 删除、报错 |
| `--semantic-info` | `#1D4ED8` | 笔迹选中、搜索命中 |
| `--ref-1`..`--ref-6`（按节点 `references` 下标 `mod 6` 分配） | `#0D9488` / `#C27803` / `#2563EB` / `#9333EA` / `#BE185D` / `#4D7C0F` | 芯片底：`#EAF7F5`/`#FEF6E7`/`#EDF3FE`/`#F5EEFE`/`#FCECF3`/`#F1F7E8`；选区填充用 `color-mix(in srgb, var(--ref-i) 20%, transparent)` |
| 墨迹 6 色 | `#1C1F22` / `#0F766E` / `#DC2626` / `#2563EB` / `#D97706` / `#7C3AED` | 默认 `#1C1F22` |

- **透明色派生规则**（仅用 `color-mix`，禁手写 `rgba()`）：
  - 模态遮罩：`color-mix(in srgb, var(--text-primary) 32%, transparent)`；
  - 幽灵节点底：`color-mix(in srgb, var(--accent-primary) 6%, transparent)`；
  - 选中外环：`0 0 0 3px color-mix(in srgb, var(--accent-primary) 16%, transparent)`；
  - 焦点环：`outline: 2px solid var(--accent-primary); outline-offset: 2px;`（危险按钮用 `--semantic-danger`）；
  - Toast 底色：`var(--bg-surface)` + `1px solid var(--border-default)` + `var(--shadow-floating)`；
  - 折叠药丸底色：`var(--bg-subtle)` + `1px solid var(--border-default)` + `border-radius: var(--radius-full)`。

### 6.2 排版、间距、圆角、阴影与控件尺寸

- **字体（系统字体回退，不打包外部字体）**：`-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`；等宽 `"SF Mono", ui-monospace, Menlo, Consolas, monospace`；数字统一 `tabular-nums`。
- **最小字号红线 `12px`**（iPad 输入框锁 `16px`）：`12 / 13 / 14 / 15(行高1.75) / 16 / 18 / 22px`。
- **间距阶梯**：`4 / 8 / 12 / 16 / 24px`。
- **圆角 4 档**：`6px / 10px / 12px / 9999px`。
- **阴影 4 档**：`--shadow-node` / `--shadow-node-hover` / `--shadow-floating` / `--shadow-dialog`（基于 `color-mix(in srgb, var(--text-primary) ...)` 暖灰海拔）。
- **硬尺寸**：顶栏 `48px`（iPad `52pt + safe-area-top`）、左侧图标轨 `56px`、**删除底部状态栏**、悬浮工具栏 `40px`（iPad `52pt`）、节点标题栏 `44px`（对话节点顶 `2px` 细青带，底沿溢出 `24px` 白渐变遮罩）、右键/节点菜单 `208px`（单行 3 格分段停靠控件 + 删除前 `1px` 分割线）、连线 `1.75px`（悬停 `2.5px`）+ 实心箭头 `M 0 0 L 9 4.5 L 0 9 L 2.2 4.5 Z`、路由点默认 `opacity: 0`。iPad（`pointer: coarse`）热区 `≥ 44×44pt`、相邻中心距 `≥ 48pt`，`:hover` 仅在 `(hover: hover) and (pointer: fine)` 生效。Electron `mainWindow.backgroundColor` 改为 `#F5F4F0`。

---

## 7. 界面清理清单与严格文案白名单

### 7.1 必须彻底删除的 16 项

1. 顶栏 `RE:THINK` 徽标
2. 左侧栏底部圆形头像 `G`
3. 画布左上角面包屑 `工作空间 / ... 个窗口`
4. 整条底部全局状态栏
5. 所有节点标题栏眉标（`阅读材料`/`PDF 文档`/`Markdown 文档`/`AI 对话基底`/`问题分支`）
6. 文档节点底栏整行（`选中文字，或拖出整篇引用`/`文档来源`）
7. 问题节点底栏提示 `选中片段，继续探索`
8. 问题卡片正文顶部重复标题与 `✦ AI 回答`/`✦ 离线演示`
9. 联合节点标题栏 `↔` 徽标
10. 节点菜单 `收起菜单` 项
11. 选区浮条 `文字片段 / X 字`、`区域选区 / 图像` 标签
12. 画布左下角常驻手写说明书
13. 联合追问底部重复 Toast（**Wave 3 删**）
14. 归档页 5 处文艺/说教文案（`WORKSPACE / ARCHIVE`、`留一点空间给当前的思考`、`暂时放下的线索…`、`这里为暂时放下的思路留着位置`、底部重复说明条；**保留**归档页的搜索框、画布筛选、恢复/定位/删除按钮）
15. `SelectionOptions.tsx` 的 `框选节点`/`框选笔迹` 开关（**Wave 3 删**）与画布右键菜单中的 `引用高亮透明度` 滑块（移入设置）
16. 节点右下角常驻 9 点灰簇缩放手柄与连线默认可见路由圆圈

### 7.2 严格界面文案白名单（另允许原样显示 `throw new Error` 的既有中文消息）

- **顶栏/侧栏**：`搜索`、`配置模型`、`画布`、`画布目录`、`已打开画布`、`已关闭画布`、`新建画布`、`关闭画布`、`工作区`、`归档`、`摘录窗口`、`导出`、`设置`、`已在其他窗口打开`、`处理中`
- **空画布**：`尚未连接 AI 模型`、`去配置`、`导入文档`、`新建对话`、`打开工作区`、`载入示例画布`
- **画布/添加菜单**：`新建对话`、`导入文档`、`粘贴内容`、`自动布局`
- **工具栏与画布控制（含纯图标悬停提示与无障碍标签）**：`画布菜单`、`选择`、`选择 (V)`、`选区方式`、`自由套索`、`平移`、`平移 (H / Space)`、`画笔`、`画笔 (P)`、`触控绘图`、`橡皮擦`、`橡皮擦 (E)`、`画笔设置`、`墨水颜色`、`手势识别`、`撤销`、`重做`、`剪切`、`复制笔迹`、`围绕笔迹提问`、`缩小`、`放大`、`适应画布`、`适应画布 (F)`、`旋转页面`、`页码`、`正在加载 PDF`、`调整连线`
- **节点与菜单**：`浮动`、`贴左`、`贴右`、`停靠`、`查看上下文`、`折叠`、`归档`、`归档分支`、`删除`、`节点菜单`、`引用`、`调整大小`、`移除引用`、`附件`、`第 {p} 页`
- **选区浮条**：`引出提问`、`复制`、`高亮`
- **对话节点与生成**：`输入问题…`、`继续追问…`、`继续追问`、`发送`、`停止`、`重试`、`从此轮引出分支`、`修改并另起分支`、`复制`、`{N} 处引用`、`需要配置模型服务后才能发送`、`上次生成已中断，可以重试。`、`正在检索《{title}》…`、`正在查阅《{title}》第 {p} 页…`
- **待放置/停靠/归档**：`点击画布放置联合提问`、`Esc 取消`、`已归档来源`、`跟随中`、`已暂停`、`归档`、`暂无归档`、`没有匹配的归档`、`恢复`、`定位`、`已折叠 {N} 个节点`
- **崩溃/启动自救/导入/删除确认**：`画布暂时遇到问题`、`保存恢复数据`、`重新加载`、`无法读取本地工作区`、`导出原始数据`、`以空工作区启动`、`作为新工作区打开`、`合并为新画布`、`替换当前工作区`、`打开`、`确认删除`、`此操作将断开下游引用，可改用归档以保留上下文。`、`取消`、`关闭`
- **模型设置与表单**：`模型设置`、`服务商`、`接口协议`、`服务地址`、`模型`、`上下文窗口`、`API Key`、`OpenAI`、`DeepSeek`、`Anthropic（兼容接口）`、`OpenRouter`、`Ollama（本机）`、`自定义兼容服务`、`OpenAI Responses`、`Chat Completions`、`测试连接`、`连接成功`、`保存`、`恢复备份`、`引用高亮透明度`、`选择文件`、`类型`、`格式`、`Markdown`、`纯文本`、`标题`、`内容`、`编辑`、`预览`
- **工作区/搜索/导出/弹窗/摘录/快捷键**：`工作区`、`新建工作区`、`打开 .gllm`、`重命名`、`复制副本`、`上下文`、`约 {N} tokens`、`缓存 {cached} / {prompt}`、`共享背景`、`分支来源`、`引用截图`、`快捷键`、`全局搜索`、`节点内搜索`、`上一个`、`下一个`、`导出`、`当前画布`、`选中节点`、`整个工作区`、`全部`、`文档与 PDF`、`问答对话`、`已归档`、`工程文件 (.gllm)`、`Markdown (.md)`、`打印 / 导出 PDF`、`画布图像 (.png)`、`背景`、`暖纸`、`纯白`、`同步到画布`、`截取屏幕`、`选择图片`、`重新编辑`、`摘录预览`、`摘录图片`、`粘贴`、`保存 / 导出`、`恢复关闭的画布`
- **Toast（仅限下列极简短语 + 既有 Error 消息）**：`已归档 {N} 个节点`、`已删除 {N} 个节点`、`撤销`、`已保存`、`已添加图片`、`已粘贴 {N} 个节点`；误识别纠偏浮钮 `保留为笔迹`
- **错误提示（2026-12-23 经维护者确认新增）**：`不是有效的 JSON 文件，请检查内容是否完整。`、`这个文件不是有效的 GraphicLLM 工作区，或内容不完整。`、`无法读取剪贴板，请在画布上使用 ⌘/Ctrl+V。`
- **错误提示（2026-12-24 经维护者确认新增）**：`“{文件名}”未导入：{原因}`、`无法连接模型服务，请检查网络和服务地址。`、`连接已断开，回答不完整，可以重试。`
- **错误提示（2026-12-24 维护者授权拟定）**：`PDF 已损坏或不完整，无法打开。`、`PDF 已加密，请先解除密码保护再导入。`、`无法读取这张图片，文件可能已损坏，或格式不受支持。`、`无法识别这个文件的文字编码，请另存为 UTF-8 后再导入。`
- **导出内容（2026-12-24 维护者授权拟定）**：`（回答未完成）`

---

## 8. 多工作区、全局搜索与统一导出（P1-7，Wave 5）

1. **多工作区**：左侧栏「工作区」抽屉宽 `280px`（`新建工作区`、`打开 .gllm`、重命名、复制副本、导出、删除二次确认、从 `backups` 恢复）。Electron 绑定路径支持原地 `Cmd/Ctrl+S`；顶栏 `∨` 列出当前工作区已打开与已关闭画布。
2. **全局搜索**：`Cmd/Ctrl+F` 节点/PDF 内 `320px` 查找条或当前画布查找；`Cmd/Ctrl+K` 宽 `640px` 弹窗（筛选 `全部`/`当前画布`/`文档与 PDF`/`问答对话`/`已归档`，搜标题/正文/`document_pages`/多轮/引用，回车切画布定位并 `1200ms` 脉冲高亮）。
3. **统一导出弹窗（宽 `540px`，零中文字体包膨胀）**：
   - 范围：`当前画布` / `选中节点` / `整个工作区`（仅 `.gllm`）；
   - 格式：`.gllm` 工程包、Markdown（`.md` 或含图 `.zip`，按拓扑序输出多轮与引用）、**打印 / 导出 PDF**（专用 `@media print` 排版样式：Electron 调 `webContents.printToPDF`，其他平台调 `window.print()`，天然自带可检索矢量文本与完美 KaTeX 渲染）、画布图像 PNG（`2x`，暖纸/纯白背景）。

---

## 9. 分波次实施计划与客观验收门禁

每个 Wave 结束主代理核对 `git diff`（检查是否违反 §0.2 红线）并跑通 `npm run check`，通过后再进入下一 Wave：

| 波次 | 实施范围 | 客观验收门禁 |
| :--- | :--- | :--- |
| **Wave 1** | 完整 Schema v2 类型 + 归一化内存 Store + 新库 `graphicllm-v2` 与纯函数 `migrateV1ToV2()`（含全部 7 项边界）+ 实体级逆向补丁历史（含首次生成剔除存在性/引用撤销项）+ 统一命令总线 + 分片增量 IDB + 二进制 `assets` + 启动单锁 GC + 崩溃恢复标准 `.gllm` + 启动 2 项自救 + 自动备份 + 单写者锁；停靠视图层增量偏移 `F` + `pageIndex` 入视图态 + 删 `recoverHistory` 补偿；删除 `mode:'demo'` / `answerMode` / `seed.ts` 假回复 + E2E 改 `page.route` SSE；`context.ts` Layer 1/2/4 块序列化（含本节点前序轮次）；最小 `dialog` 渲染（轮次列表 + 底部续问 + `error` 原地重试）+ `Draft` v2 / FocusScope 隔离 + `CaptureResult` v2（先 `flushNow()` 再 ack）+ 剪切待移动与跨画布 `frozenInputs`；P2-7 #1–#5、#8–#10。（**UI 仅做类型适配与最小渲染，样式与复杂交互留给 Wave 3/4**） | vitest 测 `migrateV1ToV2` 全部边界、补丁撤销与 `context.ts` 确定性序；E2E 测：撤销不清空/截断回答、单击标题 `canRedo` 不变、待放置点工具栏重做不崩溃、崩溃 `.gllm` 可导回、双标签页后开只读不覆盖、平移与停靠滚动后 IDB `nodes`/`canvases` 记录零写入；`npm run check` 全绿 |
| **Wave 2** | PDF 首次打开提取 `document_manifests` 与 `document_pages` + 纯本地概述；2 工具（`search_source`、`read_pages` 含 text/image）+ 双协议流式工具循环（Chat 附图在所有 `tool` 之后；Responses `store:false` 回传完整输出项）+ 20 轮熔断（`tool_choice:'none'` 收尾）+ 首块前 900s / 首块后 90s 空闲看门狗 + 无工具 BM25 降级；纯文本线性无分叉段压缩与 `compressions` 缓存；OpenAI `prompt_cache_key`；服务商预设、`测试连接`、Electron `safeStorage` 与 iOS Keychain 持久化 | vitest 测双协议工具循环、20 轮熔断、无工具降级、压缩复用与 `prompt_cache_key`；E2E（`page.route` 模拟）测 300 页 PDF 选段不发全书且触发工具调用、重命名节点前缀字节一致；`npm run check` 全绿 |
| **Wave 3** | 拆分 `CanvasView.tsx`（单文件 `≤ 600` 行）+ `NodeWindow` `memo` 与 `useNode(nodeId)` 选择性订阅；完整 `dialog` 交互（轮次悬停分支、修改并另起分支、固定 S/M/L 尺寸、禁流式增高）；统一选择分流（删 `SelectionOptions` 开关）；联合追问幽灵预览（删重复 Toast）+ 合法祖先联合不判环；上游归档虚线胶囊；两笔箭头与停顿圈选；文本笔迹 `TextInkAnchor`（P1-3）+ P2-7 #6/#7；4 条几何硬约束（浮条不遮字、锚点贴齐高亮且钳制正文区、悬浮工具栏避让停靠区） | 代码核查每拆分文件 `≤ 600` 行且 `NodeWindow` 使用 `memo`+`useNode`；E2E 测多轮不建新节点、归档上游见虚线胶囊、文本加轮/改宽笔迹误差 `≤ 4px`、浮条与文本矩形不重叠、停靠锚点不爬进标题栏；`npm run check` 全绿 |
| **Wave 4** | 暖纸低眩光工作台全量视觉重写（`styles.css` + SVG/Canvas/Electron 背景色）；删除旧位图 `pdfExport.tsx`（暂留 `.gllm` 导出）；删除 §7.1 剩余全部装饰/说教文案并 100% 对齐 §7.2 白名单；新版空画布启动引导与 208px 菜单（3 格分段停靠控件）；iPad `44pt` 触控规范 | 正则扫描 `src/**/*.{css,ts,tsx}` 与 `electron/*.cjs` 无表外硬编码 Hex、无 `rgba()` 绕过、无 `< 12px` 字号、无点击残留焦点框、§7.1 清单 16 项清零；`npm run check` 与 `npm run test:tablet` 全绿 |
| **Wave 5** | 多工作区抽屉与文件管理（含备份恢复与 Electron 路径绑定）、`Cmd+K` 全局搜索与 `Cmd+F` 节点/PDF 查找、统一导出弹窗（`.gllm` / Markdown / 打印矢量 PDF / PNG）；补齐 P0/P1/P2 全量自动化回归测试 | E2E 测多工作区切换互不影响、全局搜索定位未归档与 PDF 页码、Markdown 保留引用关系、打印 PDF 视图含可选文本层；全量 `npm run check` 全绿 |
