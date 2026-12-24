import { useEffect, useState } from 'react';
import { store } from '../core/store';
import { nodeText, type GraphDocument } from '../core/types';
import type { CanvasNavigation } from './useCanvasNavigation';

export function useArchive({ nodesById, canvasesById }: GraphDocument, navigation: CanvasNavigation) {
  const { page, setPage, setContextId, setFindRequest, setSearchTarget } = navigation;
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveCanvas, setArchiveCanvas] = useState('all');
  const [archiveTarget, setArchiveTarget] = useState<string>();
  const archives = Object.values(nodesById).flatMap((node) =>
    node.archivedAt && canvasesById[node.canvasId]
      ? [{ node, canvas: canvasesById[node.canvasId], date: node.archivedAt }]
      : [],
  );
  const filteredArchives =
    page === 'archive'
      ? archives
          .filter(
            ({ node, canvas }) =>
              (archiveCanvas === 'all' || canvas.id === archiveCanvas) &&
              (!archiveSearch ||
                `${node.title} ${nodeText(node)}`.toLowerCase().includes(archiveSearch.toLowerCase())),
          )
          .sort((a, b) => b.date.localeCompare(a.date))
      : [];
  const openArchive = (id?: string) => {
    store.interact({ arrowState: { kind: 'idle' } });
    window.getSelection()?.removeAllRanges();
    setArchiveTarget(id);
    if (id) {
      setArchiveSearch('');
      setArchiveCanvas(nodesById[id].canvasId);
    }
    setContextId(undefined);
    setFindRequest(undefined);
    setSearchTarget(undefined);
    setPage('archive');
  };
  useEffect(() => {
    if (page !== 'archive' || !archiveTarget) return;
    const row = document.querySelector<HTMLElement>(`[data-archive-id="${CSS.escape(archiveTarget)}"]`);
    row?.scrollIntoView({ block: 'center' });
    row?.focus({ preventScroll: true });
  }, [page, archiveTarget]);
  return {
    openArchive,
    archiveSearch,
    setArchiveSearch,
    archiveCanvas,
    setArchiveCanvas,
    filteredArchives,
    hasArchives: archives.length > 0,
  };
}
