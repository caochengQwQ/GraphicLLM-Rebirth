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
  point: Point;
}

export type InkAnchor = TextInkAnchor | PageInkAnchor;

export interface InkPoint extends Point {
  pressure: number;
}

export interface InkStroke {
  id: string;
  canvasId: string;
  points: InkPoint[];
  anchor?: InkAnchor;
  color: string;
  width: number;
}

export interface SourceSelection {
  kind: SelectionKind;
  quote: string;
  turnId?: string;
  pageIndex?: number;
  rects?: Rect[];
  polygon?: Point[];
  startOffset?: number;
  endOffset?: number;
  imageAssetId?: string;
}

export type EdgeSide = 'left' | 'right' | 'top' | 'bottom';

export interface EdgePort {
  side: EdgeSide;
  /** 沿边从左到右或从上到下的比例，范围为 [0, 1]。 */
  offset: number;
}

export interface InkLink {
  strokeId: string;
  at: Point;
  from: Point;
}

export interface EdgeLabelPlacement {
  /** 沿线进度和二维偏移均以整条曲线的弧长为单位。 */
  labelPosition?: { progress: number; offset: Point };
  /** 兼容旧版的贝塞尔参数和 100% 缩放时的偏移。 */
  labelT?: number;
  labelOffset?: Point;
}

export type EdgeWaypoint = Point & EdgeLabelPlacement & { label?: string };
export const MAX_EDGE_WAYPOINTS = 24;
export const MAX_LABEL_OFFSET_RATIO = 0.2;

export interface Reference extends EdgeLabelPlacement {
  inkLink?: InkLink;
  id: string;
  sourceId: string;
  selection: SourceSelection;
  route?: EdgeWaypoint;
  /** 可选多控制点路径（支持自由添加与双击删除控制点）。 */
  routes?: EdgeWaypoint[];
  fromAnchor?: EdgePort;
  toAnchor?: EdgePort;
  /** 可选自定义连线颜色（CSS 色值）。 */
  color?: string;
  /** 可选自定义连线透明度，范围 [0.1, 1]。 */
  opacity?: number;
  /** 可选连线中间文字注释。 */
  label?: string;
}

export type InputSource = Pick<Reference, 'sourceId' | 'selection' | 'inkLink'>;

export function questionDefaultSize(sources: readonly InputSource[]) {
  return sources.length === 1 ? NODE_SIZES.S : NODE_SIZES.M;
}

export interface FrozenContextBlock {
  id: string;
  seq: number;
  parentIds: string[];
  sourceTitle: string;
  kind: 'document' | 'turn' | 'image';
  text: string;
  assetId?: string;
  imageAssetId?: string;
  selection?: SourceSelection;
  // 兼容构建 13 的旧存档，打开后由 restoreNode 转为普通引用。
  inkLink?: InkLink;
}

export interface Turn {
  id: string;
  seq: number;
  question: string;
  answer: string;
  status: 'streaming' | 'answered' | 'error';
  error?: string;
  imageAssetIds?: string[];
  createdAt: string;
}

export interface GraphNode extends Rect {
  id: string;
  canvasId: string;
  seq: number;
  kind: NodeKind;
  title: string;
  content: string;
  documentFormat?: 'markdown' | 'text';
  imageAssetId?: string;
  assetId?: string;
  pageCount?: number;
  turns: Turn[];
  references: Reference[];
  frozenInputs?: FrozenContextBlock[];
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
  contextWindow?: number;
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

export interface ReadingViewState {
  nodeId: string;
  popoverSide?: 'left' | 'right';
  zoom: number;
  fit: boolean;
  scrollTop: number;
  pins: Record<string, number>;
  open: string[];
  free: Record<string, Point>;
}

export interface CanvasViewState {
  canvasId: string;
  viewport: { x: number; y: number; zoom: number };
  nodes: Record<string, NodeViewState>;
  dock: { left?: string; right?: string };
  dockSize: { left: number; right: number };
  dockFollowPaused: { left: boolean; right: boolean };
  dockOffsets: { left: number; right: number };
  dockBaselines: Record<string, number>;
  referenceOpacity: number;
  reading?: ReadingViewState;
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
  /** 旧版本的记录没有图片和时间。 */
  image?: string;
  createdAt?: string;
}

export type ArrowState =
  | { kind: 'idle' }
  | { kind: 'dragging'; sources: InputSource[]; from: Point; fromDir?: -1 | 1; to: Point }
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
  /** 跨画布移动时另一侧的画布。撤销会同时改动两张画布。 */
  linkedCanvasId?: string;
}

export type DocumentFormat = NonNullable<GraphNode['documentFormat']>;
export type Viewport = CanvasViewState['viewport'];
export type DockSide = keyof CanvasViewState['dock'];

export interface GraphDocument {
  workspace: WorkspaceMeta;
  canvasesById: Record<string, CanvasMeta>;
  nodesById: Record<string, GraphNode>;
  inkById: Record<string, InkStroke>;
}

export interface GenerationRun {
  runId: string;
  turnId: string;
  status: Turn['status'];
  streamingAnswer: string;
  /** 重试前已有的部分回答。 */
  previousAnswer?: string;
  toolStatus?: string;
  abortController: AbortController;
  error?: string;
}

export interface GenerationRuntime {
  runsByNodeId: Record<string, GenerationRun>;
}

export type FocusScope = 'input' | 'text' | 'objects' | 'canvas';

export interface InteractionState {
  selectedNodeIds: string[];
  selectedInkIds: string[];
  activeSelection?: InputSource;
  arrowState: ArrowState;
  cutState?: { clipboardId: string; canvasId: string; nodeIds: string[] };
  /** 从工具栏打开时没有明确落点，新建的卡片要避开已有卡片。 */
  contextMenu?: { screen: Point; world: Point; vacant?: boolean };
  /** 刚创建或放大的卡片，画布会移到能看见它们的位置。 */
  revealNodeIds?: string[];
  focusScope: FocusScope;
  readOnly: boolean;
}

export interface Canvas extends CanvasMeta {
  nodes: GraphNode[];
  ink: InkStroke[];
  view: CanvasViewState;
}

export interface WorkspaceRecords {
  workspace: WorkspaceMeta;
  canvases: CanvasMeta[];
  nodes: GraphNode[];
  ink: InkStroke[];
  viewStates: CanvasViewState[];
  drafts: Draft[];
}

export interface Asset {
  hash: string;
  name: string;
  mimeType: string;
  data: ArrayBuffer;
}

export interface WorkspaceData extends WorkspaceRecords {
  assets: Asset[];
}

export interface DocumentManifest {
  hash: string;
  pageCount: number;
  embeddedText: boolean;
  localOverview: string;
  outline: DocumentOutlineItem[];
}

export interface DocumentOutlineItem {
  title: string;
  pageIndex?: number;
  children?: DocumentOutlineItem[];
}

export interface DocumentPage {
  hash: string;
  pageIndex: number;
  text: string;
}
export const uid = () => {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const INTERRUPTED = '上次生成已中断，可以重试。';
export const MODEL_REQUIRED = '需要配置模型服务后才能发送';

export function makeNode(kind: NodeKind, at: Point, title = ''): GraphNode {
  return {
    id: uid(),
    canvasId: '',
    seq: 0,
    kind,
    title: title || (kind === 'dialog' ? '新建对话' : '未命名来源'),
    content: '',
    turns: [],
    references: [],
    x: at.x,
    y: at.y,
    ...(kind === 'dialog' ? NODE_SIZES.M : { width: 440, height: 430 }),
    collapsed: false,
    createdAt: new Date().toISOString(),
  };
}

export function makeCanvas(workspaceId: string, title = '新画布 1'): CanvasMeta {
  return { id: uid(), workspaceId, title, createdAt: new Date().toISOString() };
}

export const defaultNodeView: NodeViewState = {
  scrollTop: 0,
  scrollLeft: 0,
  pageIndex: 0,
  pdfZoom: 1,
  rotation: 0,
};

export function defaultCanvasView(canvasId: string): CanvasViewState {
  return {
    canvasId,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: {},
    dock: {},
    dockSize: { left: 380, right: 380 },
    dockFollowPaused: { left: false, right: false },
    dockOffsets: { left: 0, right: 0 },
    dockBaselines: {},
    referenceOpacity: 0.2,
  };
}

export function emptyWorkspace(): WorkspaceRecords {
  const id = uid();
  const canvas = makeCanvas(id);
  return {
    workspace: {
      id,
      version: 2,
      name: '工作区',
      activeCanvasId: canvas.id,
      openCanvasIds: [canvas.id],
      closedTabs: [],
      provider: { protocol: 'responses', baseUrl: '', model: '' },
      nextSeq: 1,
      updatedAt: canvas.createdAt,
    },
    canvases: [canvas],
    nodes: [],
    ink: [],
    viewStates: [defaultCanvasView(canvas.id)],
    drafts: [],
  };
}

export function lastAnswered(node: GraphNode): Turn | undefined {
  return [...node.turns].reverse().find((turn) => turn.status === 'answered');
}

export function wholeSource(node: GraphNode, turnId = lastAnswered(node)?.id): InputSource {
  return {
    sourceId: node.id,
    selection: { kind: 'whole', quote: '', turnId },
  };
}

export function nodeText(node: GraphNode): string {
  return node.kind === 'document'
    ? node.content
    : node.turns.map((turn) => `**我：** ${turn.question}\n\n**AI：** ${turn.answer}`).join('\n\n');
}
