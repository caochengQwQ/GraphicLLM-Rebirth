import { makeCanvas, type CanvasMeta, type GraphDocument } from './types';

const defaultNumber = (title: string) => {
  const match = /^新画布\s*(\d+)$/.exec(title);
  return match ? Number(match[1]) : undefined;
};
export function availableCanvasTitle(doc: GraphDocument): string {
  const numbers = new Set(doc.workspace.openCanvasIds.map((id) => defaultNumber(doc.canvasesById[id].title)));
  let number = 1;
  while (numbers.has(number)) number++;
  return `新画布 ${number}`;
}

function canvasForOpening(doc: GraphDocument, canvas: CanvasMeta) {
  const number = defaultNumber(canvas.title);
  const collision =
    number !== undefined &&
    doc.workspace.openCanvasIds.some(
      (id) => id !== canvas.id && defaultNumber(doc.canvasesById[id].title) === number,
    );
  return collision ? { ...canvas, title: availableCanvasTitle(doc) } : canvas;
}

export function newTab(doc: GraphDocument): GraphDocument {
  const canvas = makeCanvas(doc.workspace.id, availableCanvasTitle(doc));
  return {
    ...doc,
    canvasesById: { ...doc.canvasesById, [canvas.id]: canvas },
    workspace: {
      ...doc.workspace,
      openCanvasIds: [...doc.workspace.openCanvasIds, canvas.id],
      activeCanvasId: canvas.id,
    },
  };
}
export function openTab(doc: GraphDocument, id: string): GraphDocument {
  const canvas = doc.canvasesById[id];
  if (!canvas || doc.workspace.activeCanvasId === id) return doc;
  const { workspace } = doc;
  const open = workspace.openCanvasIds.includes(id);
  return {
    ...doc,
    canvasesById: open ? doc.canvasesById : { ...doc.canvasesById, [id]: canvasForOpening(doc, canvas) },
    workspace: {
      ...workspace,
      activeCanvasId: id,
      openCanvasIds: open ? workspace.openCanvasIds : [...workspace.openCanvasIds, id],
      closedTabs: workspace.closedTabs.filter((tab) => tab.canvasId !== id),
    },
  };
}
export function closeTab(doc: GraphDocument, id: string): GraphDocument {
  const { workspace } = doc;
  const index = workspace.openCanvasIds.indexOf(id);
  if (index < 0) return doc;
  const openCanvasIds = workspace.openCanvasIds.filter((value) => value !== id);
  const result = {
    ...doc,
    workspace: {
      ...workspace,
      openCanvasIds,
      closedTabs: [...workspace.closedTabs, { canvasId: id, index }],
      activeCanvasId:
        workspace.activeCanvasId === id
          ? (openCanvasIds[Math.min(index, openCanvasIds.length - 1)] ?? id)
          : workspace.activeCanvasId,
    },
  };
  return openCanvasIds.length ? result : newTab(result);
}
export function reopenTab(doc: GraphDocument): GraphDocument {
  const { workspace } = doc;
  const last = workspace.closedTabs.at(-1);
  if (!last) return doc;
  const canvas = canvasForOpening(doc, doc.canvasesById[last.canvasId]);
  const openCanvasIds = [...workspace.openCanvasIds];
  openCanvasIds.splice(Math.min(last.index, openCanvasIds.length), 0, last.canvasId);
  return {
    ...doc,
    canvasesById: { ...doc.canvasesById, [canvas.id]: canvas },
    workspace: {
      ...workspace,
      openCanvasIds,
      closedTabs: workspace.closedTabs.slice(0, -1),
      activeCanvasId: canvas.id,
    },
  };
}

export function deleteTab(doc: GraphDocument, id: string): GraphDocument {
  if (!doc.canvasesById[id]) return doc;
  const { workspace, canvasesById } = closeTab(doc, id);
  const canvases = { ...canvasesById };
  delete canvases[id];
  return {
    ...doc,
    canvasesById: canvases,
    workspace: { ...workspace, closedTabs: workspace.closedTabs.filter((tab) => tab.canvasId !== id) },
  };
}
