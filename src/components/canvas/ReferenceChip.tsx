import { createPortal } from 'react-dom';
import { Dialog } from '../Dialogs';
import { useState, type CSSProperties } from 'react';
import { referenceBackground, referenceColor, referenceColorSlot } from '../../core/references';
import { useWorkspaceSelector } from '../../core/store';
import type { GraphNode, SourceSelection } from '../../core/types';
import { AssetImage } from '../AssetImage';
import type { NodeActions } from '../NodeWindow';

export function ReferenceContent({
  title,
  selection,
  earlier,
}: {
  title?: string;
  selection: SourceSelection;
  earlier?: boolean;
}) {
  const { pageIndex, imageAssetId, quote } = selection;
  return (
    <span>
      {title}
      {earlier ? <span className="reference-earlier"> · 此前</span> : ''}
      {pageIndex !== undefined ? ` · 第 ${pageIndex + 1} 页` : ''}
      {imageAssetId ? (
        <AssetImage hash={imageAssetId} alt="引用选区截图" className="reference-chip-image" />
      ) : null}
      {quote && (!imageAssetId || pageIndex === undefined) && <small>{quote}</small>}
    </span>
  );
}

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
  const source = useWorkspaceSelector(({ document }) => document.nodesById[reference.sourceId]);
  const sourceTitle = source?.title;
  const archived = !!source?.archivedAt;
  const { selection } = reference;
  const refTurnIndex =
    source?.kind === 'dialog' && selection.turnId
      ? source.turns.findIndex((turn) => turn.id === selection.turnId)
      : -1;
  const isEarlierTurn =
    refTurnIndex >= 0 && source!.turns.slice(refTurnIndex + 1).some((turn) => turn.status === 'answered');
  const refQuestion = isEarlierTurn ? source!.turns[refTurnIndex]?.question.trim() : undefined;
  const buttonTitle = isEarlierTurn
    ? refQuestion
      ? `引用至「${refQuestion.slice(0, 40)}${refQuestion.length > 40 ? '…' : ''}」（不含后续新对话，点击定位）`
      : `${sourceTitle ?? ''}（不含后续新对话，点击定位）`
    : selection.imageAssetId
      ? sourceTitle
      : selection.quote || sourceTitle;
  if (reference.inkLink)
    return (
      <SelectionPreview
        id={reference.id}
        title="手写选区"
        selection={selection}
        removable={removable}
        onRemove={onRemove}
      />
    );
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
        title={buttonTitle}
        onClick={() =>
          archived ? actions.onArchivedSource(reference.sourceId) : actions.onLocate(reference)
        }
      >
        <span className="ref-dot" />
        <ReferenceContent title={sourceTitle} selection={selection} earlier={isEarlierTurn} />
      </button>
      {removable && (
        <button aria-label="移除引用" className="remove-ref" onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}

export function SelectionPreview({
  id,
  title,
  selection,
  removable,
  onRemove,
}: {
  removable?: boolean;
  onRemove?: () => void;
  id: string;
  title: string;
  selection: SourceSelection;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="reference-chip" data-citation-id={id}>
      <button onClick={() => setOpen(true)} aria-label={'查看引用：' + title}>
        <span className="ref-dot" />
        <ReferenceContent title={title} selection={selection} />
      </button>
      {removable && (
        <button aria-label="移除引用" className="remove-ref" onClick={onRemove}>
          ×
        </button>
      )}
      {open &&
        createPortal(
          <Dialog title={title} close={() => setOpen(false)} className="selection-preview">
            {selection.imageAssetId && (
              <AssetImage hash={selection.imageAssetId} className="selection-preview-image" alt="引用选区" />
            )}
            {selection.quote && <p>{selection.quote}</p>}
          </Dialog>,
          document.body,
        )}
    </div>
  );
}
