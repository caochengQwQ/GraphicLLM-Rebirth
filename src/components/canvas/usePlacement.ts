import { useEffect, useRef } from 'react';
import {
  createQuestion,
  editTurnContext,
  resolveArrow,
  sourceProblem,
  type ArrowResult,
} from '../../core/graph';
import { referenceQuestionPlacement } from '../../core/placement';
import { store } from '../../core/store';
import {
  questionDefaultSize,
  wholeSource,
  type ArrowState,
  type InputSource,
  type EdgePort,
  type Point,
} from '../../core/types';
import { persistSelectionSources } from '../../services/selection';
import { sourceAnchor } from './EdgeLayer';
import { cardArea, type DockingView } from './useDockingView';

export interface InkArrowEdit {
  strokeIds: string[];
  editId: string;
  onRecognized: (editId: string) => void;
}

export function usePlacement(
  view: DockingView,
  focus: (id?: string) => void,
  onToast: (message: string) => void,
) {
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const placementEdit = useRef<string | undefined>(undefined);
  const canvasId = view.canvas.id;
  const arrow = () => store.get().interaction.arrowState;
  const setArrow = (arrowState: ArrowState) => store.interact({ arrowState });
  const cancel = () => {
    request.current++;
    placementEdit.current = undefined;
    if (arrow().kind !== 'idle') setArrow({ kind: 'idle' });
  };

  const questionPlacement = (
    sources: InputSource[],
    baseSize?: { width: number; height: number },
    preferred?: Point,
  ) => {
    const canvas = store.getCanvas(canvasId) ?? view.canvas;
    return referenceQuestionPlacement(
      canvas,
      sources,
      cardArea(view),
      sources.flatMap((source) => sourceAnchor(view, source) ?? []),
      baseSize,
      preferred,
    );
  };

  const isActive = (token: number) => {
    const state = store.get();
    return (
      request.current === token &&
      state.document.workspace.activeCanvasId === canvasId &&
      !state.interaction.readOnly
    );
  };

  const referenceQuestion = (sources: InputSource[], preferred?: Point) => {
    if (store.get().interaction.readOnly) return;
    cancel();
    if (sourceProblem(view.canvas, sources)) return;
    const token = request.current;
    void persistSelectionSources(sources).then(
      (saved) => {
        if (!isActive(token)) return;
        const canvas = store.getCanvas(canvasId);
        if (!canvas || sourceProblem(canvas, saved)) return;
        const { at, viewport, ...size } = questionPlacement(saved, undefined, preferred);
        const node = createQuestion(canvas, saved, at, size);
        store.canvas(canvasId, (current) => ({ ...current, nodes: [...current.nodes, node] }));
        if (viewport !== canvas.view.viewport) view.updateViewport(viewport);
        window.getSelection()?.removeAllRanges();
        focus(node.id);
      },
      (error: Error) => {
        if (isActive(token)) onToast(error.message);
      },
    );
  };

  const editTurn = (id: string, turnId: string) => {
    const node = store.get().document.nodesById[id];
    if (store.get().interaction.readOnly || node?.canvasId !== canvasId || node.archivedAt) return;
    const edit = editTurnContext(node, turnId);
    if (!edit) return;
    const { at, viewport, ...size } = questionPlacement(
      [wholeSource(node, turnId)],
      questionDefaultSize(edit.sources),
    );
    const branch = {
      ...createQuestion(view.canvas, edit.sources, at, size),
      frozenInputs: edit.frozenInputs,
    };
    store.canvas(canvasId, (canvas) => ({ ...canvas, nodes: [...canvas.nodes, branch] }));
    store.draft(branch.id, edit.turn.question, edit.turn.imageAssetIds);
    if (viewport !== view.view().viewport) view.updateViewport(viewport);
    focus(branch.id);
  };

  const applyArrow = (result: ArrowResult, point: Point, previousVia: string[], ink?: InkArrowEdit) => {
    if (result.kind === 'invalid') {
      cancel();
      return;
    }
    const removeInk = new Set(ink?.strokeIds);
    const editId = store.canvas(
      canvasId,
      (canvas) => ({
        ...canvas,
        nodes:
          result.kind === 'placing'
            ? canvas.nodes
            : result.kind === 'created'
              ? [...canvas.nodes, result.node]
              : canvas.nodes.map((node) => (node.id === result.node.id ? result.node : node)),
        ink: removeInk.size ? canvas.ink.filter((stroke) => !removeInk.has(stroke.id)) : canvas.ink,
      }),
      ink ? 'Recognize arrow' : 'Connect sources',
      placementEdit.current,
    );
    if (ink && editId) ink.onRecognized(editId);
    if (result.kind === 'placing') {
      if (ink) placementEdit.current = editId;
      setArrow({ ...result, viaIds: [...previousVia, ...result.viaIds], to: point });
      focus();
      return;
    }
    const fromInk = ink || placementEdit.current;
    cancel();
    focus(fromInk ? undefined : result.node.id);
    if (!fromInk && result.kind === 'created') store.interact({ revealNodeIds: [result.node.id] });
  };

  /** 松手时差几像素没碰到空白对话，也算连到它，否则会新建一张盖住它的卡片。 */
  const emptyDialogNear = (client: Point, sources: InputSource[]) => {
    const { nodesById } = store.get().document;
    let nearest: { id: string; gap: number } | undefined;
    for (const element of view.root.current?.querySelectorAll<HTMLElement>('.node-window') ?? []) {
      const id = element.dataset.nodeId!;
      const node = nodesById[id];
      if (node?.kind !== 'dialog' || node.turns.length || sources.some(({ sourceId }) => sourceId === id))
        continue;
      const rect = element.getBoundingClientRect();
      const gap = Math.hypot(
        Math.max(rect.left - client.x, 0, client.x - rect.right),
        Math.max(rect.top - client.y, 0, client.y - rect.bottom),
      );
      if (gap <= 14 && gap < (nearest?.gap ?? Infinity)) nearest = { id, gap };
    }
    return nearest?.id;
  };

  const finish = (sources: InputSource[], point: Point, ink?: InkArrowEdit, fromAnchor?: EdgePort) => {
    const client = view.toClient(point);
    const targetId =
      view.nodeAt(client)?.dataset.nodeId ?? (ink ? undefined : emptyDialogNear(client, sources));
    const activeArrow = arrow();
    const token = ++request.current;
    void persistSelectionSources(sources).then(
      (saved) => {
        if (
          !isActive(token) ||
          (activeArrow.kind === 'dragging' && arrow() !== activeArrow) ||
          (ink && store.latestEdit(canvasId) !== ink.editId)
        )
          return;
        const canvas = store.getCanvas(canvasId);
        if (!canvas) return;
        const result = resolveArrow(canvas, saved, point, targetId);
        if (fromAnchor && result.kind === 'created' && result.node.references[0])
          result.node.references[0].fromAnchor = fromAnchor;
        applyArrow(result, point, [], ink);
      },
      (error: Error) => {
        if (!isActive(token)) return;
        cancel();
        onToast(error.message);
      },
    );
  };

  const place = (client: Point) => {
    const state = arrow();
    const canvas = store.getCanvas(canvasId);
    if (!canvas || state.kind !== 'placing') return;
    const targetId = view.nodeAt(client)?.dataset.nodeId;
    if (targetId && state.viaIds.includes(targetId)) return;
    const point = view.toWorld(client);
    const resolved = resolveArrow(canvas, state.sources, point, targetId);
    if (resolved.kind !== 'invalid') applyArrow(resolved, point, state.viaIds);
  };

  return { arrow, setArrow, cancel, referenceQuestion, editTurn, finish, place };
}

export type Placement = ReturnType<typeof usePlacement>;
