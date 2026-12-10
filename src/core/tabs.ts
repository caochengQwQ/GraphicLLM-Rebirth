import { makeCanvas, type Workspace } from './types';

const defaultNumber = (title: string) => {
  const match = /^新画布\s*(\d+)$/.exec(title);
  return match ? Number(match[1]) : undefined;
};
export function availableCanvasTitle(workspace: Workspace): string {
  const numbers = new Set(
    workspace.canvases
      .filter((canvas) => workspace.openCanvasIds.includes(canvas.id))
      .map((canvas) => defaultNumber(canvas.title)),
  );
  let number = 1;
  while (numbers.has(number)) number++;
  return `新画布 ${number}`;
}
function titleForOpening(workspace: Workspace, id: string): Workspace['canvases'] {
  const canvas = workspace.canvases.find((canvas) => canvas.id === id)!;
  const number = defaultNumber(canvas.title);
  const collision =
    number !== undefined &&
    workspace.canvases.some(
      (other) =>
        other.id !== id &&
        workspace.openCanvasIds.includes(other.id) &&
        defaultNumber(other.title) === number,
    );
  return collision
    ? workspace.canvases.map((canvas) =>
        canvas.id === id ? { ...canvas, title: availableCanvasTitle(workspace) } : canvas,
      )
    : workspace.canvases;
}

export function newTab(workspace: Workspace): Workspace {
  const canvas = makeCanvas(availableCanvasTitle(workspace));
  return {
    ...workspace,
    canvases: [...workspace.canvases, canvas],
    openCanvasIds: [...workspace.openCanvasIds, canvas.id],
    activeCanvasId: canvas.id,
  };
}
export function openTab(workspace: Workspace, id: string): Workspace {
  if (!workspace.canvases.some((c) => c.id === id)) return workspace;
  return {
    ...workspace,
    canvases: workspace.openCanvasIds.includes(id) ? workspace.canvases : titleForOpening(workspace, id),
    activeCanvasId: id,
    openCanvasIds: workspace.openCanvasIds.includes(id)
      ? workspace.openCanvasIds
      : [...workspace.openCanvasIds, id],
    closedTabs: workspace.closedTabs.filter((tab) => tab.canvasId !== id),
  };
}
export function closeTab(workspace: Workspace, id: string): Workspace {
  const index = workspace.openCanvasIds.indexOf(id);
  if (index < 0) return workspace;
  const openCanvasIds = workspace.openCanvasIds.filter((value) => value !== id);
  let result = {
    ...workspace,
    openCanvasIds,
    closedTabs: [...workspace.closedTabs.filter((tab) => tab.canvasId !== id), { canvasId: id, index }],
  };
  if (!openCanvasIds.length) result = newTab(result);
  else if (workspace.activeCanvasId === id)
    result.activeCanvasId = openCanvasIds[Math.min(index, openCanvasIds.length - 1)];
  return result;
}
export function reopenTab(workspace: Workspace): Workspace {
  const last = workspace.closedTabs.at(-1);
  if (!last) return workspace;
  const openCanvasIds = [...workspace.openCanvasIds];
  openCanvasIds.splice(Math.min(last.index, openCanvasIds.length), 0, last.canvasId);
  return {
    ...workspace,
    canvases: titleForOpening(workspace, last.canvasId),
    openCanvasIds,
    closedTabs: workspace.closedTabs.slice(0, -1),
    activeCanvasId: last.canvasId,
  };
}
