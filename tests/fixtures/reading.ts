import { makeCanvas, makeNode, type GraphNode, type Reference, type Workspace } from '../../src/core/types';

export function readingWorkspace(): Workspace {
  const canvas = makeCanvas('Continuous reading');
  canvas.id = 'reading';
  const left = makeNode('document', { x: 40, y: 80 }, 'Left material');
  Object.assign(left, {
    id: 'left',
    dock: 'left',
    dockSize: 240,
    documentFormat: 'text',
    scrollTop: 0,
    scrollLeft: 0,
  });
  left.content =
    'Left selected passage.\n\n' +
    Array.from(
      { length: 70 },
      (_, i) => `Left paragraph ${i + 1}: reading material and independent references.\n\n`,
    ).join('');
  const right = makeNode('document', { x: 900, y: 90 }, 'Right material');
  Object.assign(right, {
    id: 'right',
    dock: 'right',
    dockSize: 240,
    documentFormat: 'text',
    scrollTop: 0,
    scrollLeft: 0,
  });
  right.content =
    'Right selected passage.\n\n' +
    Array.from(
      { length: 100 },
      (_, i) => `Right paragraph ${i + 1}: a second document with a different length.\n\n`,
    ).join('');
  const ref = (id: string, sourceId: string, whole = false): Reference => ({
    id,
    sourceId,
    selection: whole
      ? { kind: 'whole', quote: '' }
      : {
          kind: 'text',
          quote: sourceId === 'left' ? 'Left selected passage.' : 'Right selected passage.',
          startOffset: 0,
          endOffset: sourceId === 'left' ? 22 : 23,
        },
  });
  const question = (id: string, x: number, y: number, references: Reference[]): GraphNode => ({
    ...makeNode('question', { x, y }, id),
    id,
    width: 310,
    height: 210,
    status: 'answered',
    question: id,
    answer: 'A branch with its own context.',
    references,
  });
  const branch = question('left-branch', 310, 130, [ref('left-text', left.id)]);
  const rightBranch = question('right-branch', 690, 160, [ref('right-region', right.id)]);
  rightBranch.references[0].selection = {
    kind: 'rect',
    quote: '',
    rects: [{ x: 0.04, y: 0.005, width: 0.8, height: 0.01 }],
  };
  const child = question('left-child', 310, 400, [ref('left-child-ref', branch.id, true)]);
  const joint = question('joint', 690, 450, [
    ref('joint-left', branch.id, true),
    ref('joint-right', rightBranch.id, true),
  ]);
  const jointChild = question('joint-child', 690, 730, [ref('joint-child-ref', joint.id, true)]);
  const whole = question('whole', 310, 720, [ref('whole-left', left.id, true)]);
  canvas.nodes = [left, right, branch, rightBranch, child, joint, jointChild, whole];
  return {
    version: 1,
    canvases: [canvas],
    activeCanvasId: canvas.id,
    openCanvasIds: [canvas.id],
    closedTabs: [],
    provider: { mode: 'demo', protocol: 'responses', baseUrl: '', model: '' },
  };
}
