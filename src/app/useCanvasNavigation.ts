import { leaveReading } from '../components/reading/readingActions';
import { useRef, useState } from 'react';
import { store } from '../core/store';
import { newTab, closeTab, reopenTab, openTab } from '../core/tabs';
import type { Canvas, GraphDocument, InputSource, InteractionState } from '../core/types';
import type { SearchHit, SearchScope, SearchTarget } from '../core/search';
import type { PendingDelete } from './DeleteDialog';

export function useCanvasNavigation({
  canvas,
  canvasesById,
  readOnly,
  busy,
  setPendingDelete,
}: {
  canvas: Canvas;
  canvasesById: GraphDocument['canvasesById'];
  readOnly: boolean;
  busy: boolean;
  setPendingDelete: (request: PendingDelete) => void;
}) {
  const [page, setPage] = useState<'canvas' | 'archive'>('canvas');
  const [searchScope, setSearchScope] = useState<SearchScope>();
  const [searchTarget, setSearchTarget] = useState<SearchTarget>();
  const [findRequest, setFindRequest] = useState<{ nodeId: string; nonce: number }>();
  const [contextId, setContextId] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const [locate, setLocate] = useState<InputSource & { nonce: number }>();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  const nonce = useRef(0);

  const clearCanvasTarget = () => {
    setFindRequest(undefined);
    setSearchTarget(undefined);
    setLocate(undefined);
  };
  const switchCanvas = (id: string) => {
    if (readOnly) store.browseCanvas(id);
    else store.updateWorkspace((doc) => openTab(doc, id));
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
    clearCanvasTarget();
  };
  const addCanvas = () => {
    if (readOnly) return;
    store.updateWorkspace(newTab);
    setPage('canvas');
    setFocusId(undefined);
    clearCanvasTarget();
  };
  const closeCanvas = (id: string) => {
    if (readOnly) return;
    store.updateWorkspace((doc) => closeTab(doc, id));
    setFocusId(undefined);
    setContextId(undefined);
    clearCanvasTarget();
    setRenaming(undefined);
    setPage('canvas');
  };
  const reopenCanvas = () => {
    if (readOnly) return;
    store.updateWorkspace(reopenTab);
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
    clearCanvasTarget();
  };
  const removeCanvas = (id: string) => {
    if (readOnly || busy) return;
    setPendingDelete({
      title: canvasesById[id]?.title,
      execute: () => {
        store.deleteCanvas(id);
        if (id === canvas.id) {
          setFocusId(undefined);
          setContextId(undefined);
          setPage('canvas');
          clearCanvasTarget();
        }
      },
    });
  };
  const commitRename = () => {
    if (renaming && name.trim()) {
      const title = name.trim();
      store.updateWorkspace((doc) => {
        const canvas = doc.canvasesById[renaming];
        return canvas
          ? { ...doc, canvasesById: { ...doc.canvasesById, [renaming]: { ...canvas, title } } }
          : doc;
      });
    }
    setRenaming(undefined);
  };
  const locateSource = (source: InputSource) => {
    setContextId(undefined);
    setPage('canvas');
    setLocate({ ...source, nonce: ++nonce.current });
  };
  const locateSearchHit = (hit: SearchHit, query: string) => {
    const node = store.get().document.nodesById[hit.nodeId];
    setSearchScope(undefined);
    if (!node) return;
    switchCanvas(node.canvasId);
    leaveReading(node.canvasId);
    if (!readOnly && (node.collapsed || node.archivedAt))
      store.node(node.canvasId, node.id, { collapsed: false, archivedAt: undefined });
    store.interact({ arrowState: { kind: 'idle' }, activeSelection: undefined });
    window.getSelection()?.removeAllRanges();
    setSearchTarget({ ...hit, query, nonce: ++nonce.current });
  };

  const search = () => {
    setFindRequest(undefined);
    setSearchScope('all');
  };
  const find = (interaction: InteractionState) => {
    const focus = document.activeElement?.closest<HTMLElement>('.node-window');
    const anchor = window.getSelection()?.anchorNode;
    const textNode = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest<HTMLElement>(
      '.node-window',
    );
    const id =
      focus?.dataset.nodeId ??
      textNode?.dataset.nodeId ??
      interaction.activeSelection?.sourceId ??
      (interaction.selectedNodeIds.length === 1 ? interaction.selectedNodeIds[0] : undefined);
    if (page === 'canvas' && canvas.view.reading) {
      store.interact({ arrowState: { kind: 'idle' }, activeSelection: undefined });
      window.getSelection()?.removeAllRanges();
      setSearchTarget(undefined);
      setFindRequest({ nodeId: canvas.view.reading.nodeId, nonce: ++nonce.current });
      return;
    }
    if (page === 'canvas' && id && document.querySelector(`.node-window[data-node-id="${CSS.escape(id)}"]`)) {
      store.interact({ arrowState: { kind: 'idle' }, activeSelection: undefined });
      window.getSelection()?.removeAllRanges();
      setSearchTarget(undefined);
      setFindRequest({ nodeId: id, nonce: ++nonce.current });
    } else {
      setFindRequest(undefined);
      setSearchScope('canvas');
    }
  };
  const locateArchivedNode = (canvasId: string, nodeId: string) => {
    store.node(canvasId, nodeId, { archivedAt: undefined, collapsed: false });
    switchCanvas(canvasId);
    leaveReading(canvasId);
    setLocate({ sourceId: nodeId, selection: { kind: 'whole', quote: '' }, nonce: ++nonce.current });
  };
  return {
    page,
    setPage,
    focusId,
    setFocusId,
    contextId,
    setContextId,
    locate,
    setLocate,
    locateSource,
    locateArchivedNode,
    searchScope,
    setSearchScope,
    searchTarget,
    setSearchTarget,
    findRequest,
    setFindRequest,
    locateSearchHit,
    search,
    find,
    tabs: {
      renaming,
      setRenaming,
      name,
      setName,
      commitRename,
      switchCanvas,
      addCanvas,
      closeCanvas,
      removeCanvas,
      reopenCanvas,
    },
  };
}

export type CanvasNavigation = ReturnType<typeof useCanvasNavigation>;
