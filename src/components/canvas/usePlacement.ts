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
import type { DockingView } from './useDockingView';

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
    const { insets } = view.dock;
    const middle = view.size.width - insets.left - insets.right;
    const margin = Math.min(16, middle * 0.04);
    // 快捷条在主工具栏下方 8px，高度比主栏多 2px。选中新卡片时两行都要留出。
    const actionsTop = insets.top + 24 + view.toolbarHeight + 8;
    const actionsHeight = view.toolbarHeight + 2;
    const top = actionsTop + actionsHeight + 16;
    const area = {
      x: insets.left + margin,
      y: top,
      width: middle - margin * 2,
      height: Math.max(
        1,
        view.size.height -
          top -
          (view.root.current?.querySelector<HTMLElement>('.zoom-controls')?.offsetHeight || 40) -
          26,
      ),
    };
    const canvas = store.getCanvas(canvasId) ?? view.canvas;
    return referenceQuestionPlacement(
      canvas,
      sources,
      area,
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
  };

  const finish = (sources: InputSource[], point: Point, ink?: InkArrowEdit, fromAnchor?: EdgePort) => {
    const targetId = view.nodeAt(view.toClient(point))?.dataset.nodeId;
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
