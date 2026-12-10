import {
  defaultCanvasView,
  emptyWorkspace,
  makeNode,
  type GraphNode,
  type Point,
  type Turn,
} from '../../src/core/types';

export const sourceTitle = 'Reading notes';
export const secondTitle = 'Related material';
export const answerTitle = 'Branch reasoning';

export function answeredNode(id: string, at: Point, title = id): GraphNode {
  const node = makeNode('dialog', at, title);
  const turn: Turn = {
    id: `${id}-turn`,
    seq: 0,
    createdAt: node.createdAt,
    status: 'answered',
    question: title,
    answer: 'Evidence includes **Shared background** and separate observations.',
  };
  return { ...node, id, turns: [turn] };
}

export function workspaceFixture() {
  const records = emptyWorkspace();
  const canvasId = records.workspace.activeCanvasId;
  records.canvases[0].title = '阅读与探索';
  const source = {
    ...makeNode('document', { x: 64, y: 100 }, sourceTitle),
    id: 'reading-notes',
    content:
      '# Reading evidence\n\nIndependent branches share background.\n\nA second paragraph stays available to context.\n\n## Details\n\nLocations can change without changing evidence.\n\n' +
      Array.from(
        { length: 12 },
        (_, i) => `Paragraph ${i + 1}: Extended reading notes for scroll verification.`,
      ).join('\n\n'),
  };
  const second = { ...answeredNode('related', { x: 64, y: 575 }, secondTitle), width: 440, height: 300 };
  const answer = {
    ...answeredNode('branch', { x: 665, y: 160 }, answerTitle),
    width: 370,
    height: 385,
    references: [
      {
        id: 'evidence',
        sourceId: source.id,
        selection: { kind: 'text' as const, quote: 'Independent branches' },
      },
    ],
  };
  let seq = 1;
  records.nodes = [source, second, answer].map((node) => {
    const order = seq++;
    return { ...node, canvasId, seq: order, turns: node.turns.map((turn) => ({ ...turn, seq: seq++ })) };
  });
  records.workspace.nextSeq = seq;
  records.viewStates[0] = defaultCanvasView(canvasId);
  return records;
}
