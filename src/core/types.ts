export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export type SelectionKind = 'whole' | 'text' | 'rect' | 'lasso';

export interface SourceSelection {
  kind: SelectionKind;
  quote: string;
  pageIndex?: number;
  /** Unrotated page coordinates, normalized to [0, 1]. */
  rects?: Rect[];
  polygon?: Point[];
  /** Text offsets preserve anchors across reflow in ordinary text sources. */
  startOffset?: number;
  endOffset?: number;
  image?: string;
  /** Freeze a conversation base at the moment a branch is created. */
  conversationSnapshot?: string;
}

export interface Reference {
  id: string;
  sourceId: string;
  selection: SourceSelection;
  route?: Point;
}

export type InputSource = Omit<Reference, 'id' | 'route'>;
export type NodeKind = 'document' | 'conversation' | 'question';
export type DocumentFormat = 'markdown' | 'text';
export type QuestionStatus = 'draft' | 'generating' | 'answered' | 'error';
export const QUESTION_SIZE = { width: 370, height: 340 };
export interface GraphNode extends Rect {
  id: string;
  kind: NodeKind;
  title: string;
  content: string;
  documentFormat?: DocumentFormat;
  question: string;
  answer: string;
  status: QuestionStatus;
  references: Reference[];
  collapsed: boolean;
  archivedAt?: string;
  createdAt: string;
  assetId?: string;
  pageCount?: number;
  pageIndex: number;
  pdfZoom: number;
  rotation: number;
  error?: string;
  answerMode?: 'demo' | 'remote';
  dock?: 'left' | 'right';
  dockSize?: number;
  scrollTop?: number;
  scrollLeft?: number;
  messages?: ChatMessage[];
  conversationPrefix?: string;
  image?: string;
  captureId?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: 'demo' | 'remote';
}
export interface InkPoint extends Point {
  pressure: number;
  anchor?: { sourceId: string; pageIndex?: number; point: Point };
}

export interface InkStroke {
  id: string;
  points: InkPoint[];
  /** Anchored ink uses normalized, unrotated page coordinates. */
  sourceId?: string;
  pageIndex?: number;
  color: string;
  width?: number;
}
export interface Canvas {
  id: string;
  title: string;
  nodes: GraphNode[];
  ink: InkStroke[];
  viewport: { x: number; y: number; zoom: number };
  referenceOpacity?: number;
}
export interface ProviderSettings {
  mode: 'demo' | 'remote';
  protocol: 'responses' | 'chat';
  baseUrl: string;
  model: string;
}
export interface Workspace {
  version: 1;
  activeCanvasId: string;
  canvases: Canvas[];
  openCanvasIds: string[];
  closedTabs: { canvasId: string; index: number }[];
  provider: ProviderSettings;
}
export interface Asset {
  id: string;
  name: string;
  data: Blob;
}
export type ArrowState =
  | { kind: 'idle' }
  | { kind: 'dragging'; sources: InputSource[]; from: Point; to: Point }
  | { kind: 'placing'; sources: InputSource[]; viaId: string; to: Point };

export const uid = () => {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
export function makeNode(kind: NodeKind, at: Point, title = ''): GraphNode {
  return {
    id: uid(),
    kind,
    title: title || (kind === 'question' ? '新的问题' : '未命名来源'),
    content: '',
    question: '',
    answer: '',
    status: 'draft',
    references: [],
    x: at.x,
    y: at.y,
    width: kind === 'question' ? QUESTION_SIZE.width : 440,
    height: kind === 'question' ? QUESTION_SIZE.height : 430,
    collapsed: false,
    createdAt: new Date().toISOString(),
    pageIndex: 0,
    pdfZoom: 1,
    rotation: 0,
  };
}
export function makeCanvas(title = '新的画布'): Canvas {
  return { id: uid(), title, nodes: [], ink: [], viewport: { x: 0, y: 0, zoom: 1 } };
}
export function wholeSource(node: GraphNode): InputSource {
  return {
    sourceId: node.id,
    selection: {
      kind: 'whole',
      quote: '',
      ...(node.kind === 'conversation' ? { conversationSnapshot: node.content } : {}),
    },
  };
}
