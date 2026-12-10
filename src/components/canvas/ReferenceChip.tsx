import type { CSSProperties } from 'react';
import { referenceBackground, referenceColor, referenceColorSlot } from '../../core/references';
import { useWorkspaceSelector } from '../../core/store';
import type { GraphNode } from '../../core/types';
import type { NodeActions } from '../NodeWindow';

export function ReferenceChip({
  reference,
  index,
  actions,
  removable,
  onRemove,
}: {
  reference: GraphNode['references'][number];
  index: number;
  actions: NodeActions;
  removable: boolean;
  onRemove: () => void;
}) {
  const sourceTitle = useWorkspaceSelector(({ document }) => document.nodesById[reference.sourceId]?.title);
  const archived = useWorkspaceSelector(
    ({ document }) => !!document.nodesById[reference.sourceId]?.archivedAt,
  );
  const { selection } = reference;
  const slot = referenceColorSlot(index);
  return (
    <div
      className="reference-chip"
      data-citation-id={reference.id}
      style={
        {
          '--reference-color': referenceColor(slot),
          '--reference-background': referenceBackground(slot),
        } as CSSProperties
      }
    >
      <button
        title={selection.quote || sourceTitle}
        onClick={() =>
          archived ? actions.onArchivedSource(reference.sourceId) : actions.onLocate(reference)
        }
      >
        <span className="ref-dot" />
        <span>
          {sourceTitle}
          {selection.pageIndex !== undefined ? ` · p.${selection.pageIndex + 1}` : ''}
          {selection.quote && <small>{selection.quote}</small>}
        </span>
      </button>
      {removable && (
        <button aria-label="Remove reference" className="remove-ref" onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}
