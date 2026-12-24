import { ArrowUpRight, FileText, MessageSquare, RotateCcw, Search, Trash2 } from 'lucide-react';
import { store } from '../core/store';
import type { CanvasMeta } from '../core/types';
import type { useArchive } from './useArchive';

export function ArchivePage({
  archive,
  canvases,
  readOnly,
  removeNodes,
  locateArchivedNode,
}: {
  archive: ReturnType<typeof useArchive>;
  canvases: CanvasMeta[];
  readOnly: boolean;
  removeNodes: (ids: string[], canvasId: string) => void;
  locateArchivedNode: (canvasId: string, nodeId: string) => void;
}) {
  const { archiveSearch, setArchiveSearch, archiveCanvas, setArchiveCanvas, filteredArchives, hasArchives } =
    archive;
  const drafts = store.get().draftsByNodeId;
  return (
    <div className="archive-page">
      <h1>归档</h1>
      <div className="archive-filters">
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="搜索"
            placeholder="搜索"
            value={archiveSearch}
            onChange={(e) => setArchiveSearch(e.target.value)}
          />
        </label>
        <select aria-label="画布" value={archiveCanvas} onChange={(e) => setArchiveCanvas(e.target.value)}>
          <option value="all">全部</option>
          {canvases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </div>
      <div className="archive-list">
        {filteredArchives.map(({ node, canvas: sourceCanvas, date }) => (
          <div className="archive-row" key={node.id} data-archive-id={node.id} tabIndex={-1}>
            <span className={`archive-row-icon ${node.kind}`}>
              {node.kind === 'document' ? <FileText size={21} /> : <MessageSquare size={21} />}
            </span>
            <div className="archive-row-info">
              <strong>{node.title}</strong>
              <p>
                {node.turns[0]?.question ||
                  drafts[node.id]?.text.trim().slice(0, 110) ||
                  node.content.slice(0, 110)}
              </p>
              <span>
                {sourceCanvas.title}
                <i />
                {node.references.length} 处引用
                <i />
                {new Date(date).toLocaleString('zh-CN')}
              </span>
            </div>
            <button
              className="secondary-button"
              disabled={readOnly}
              onClick={() => {
                store.node(sourceCanvas.id, node.id, { archivedAt: undefined, collapsed: false });
              }}
            >
              <RotateCcw size={14} />
              恢复
            </button>
            <button
              className="icon-button danger-action"
              aria-label="删除"
              title="删除"
              disabled={readOnly}
              onClick={() => removeNodes([node.id], sourceCanvas.id)}
            >
              <Trash2 size={18} />
            </button>
            <button
              className="icon-button"
              aria-label="定位"
              title="定位"
              disabled={readOnly}
              onClick={() => locateArchivedNode(sourceCanvas.id, node.id)}
            >
              <ArrowUpRight size={18} />
            </button>
          </div>
        ))}
      </div>
      {!filteredArchives.length && (
        <p className="archive-empty">{hasArchives ? '没有匹配的归档' : '暂无归档'}</p>
      )}
    </div>
  );
}
