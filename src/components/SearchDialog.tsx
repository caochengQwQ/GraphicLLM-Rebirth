import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Archive, FileText, LoaderCircle, MessageSquare, Search } from 'lucide-react';
import { searchWorkspace, type PdfPages, type SearchHit, type SearchScope } from '../core/search';
import type { GraphDocument } from '../core/types';
import { readPdfPages } from '../services/pdf';
import { Dialog } from './Dialogs';

const scopes: [SearchScope, string][] = [
  ['all', '全部'],
  ['canvas', '当前画布'],
  ['documents', '文档与 PDF'],
  ['dialogs', '问答对话'],
  ['archived', '已归档'],
];

/** 摘要里去掉 Markdown 标记。命中的文字保持原样。 */
const plainExcerpt = (text: string) =>
  text
    .replace(/^ {0,3}#{1,6} +/gm, '')
    .replace(/\*\*|`+/g, '')
    .replace(/\|/g, ' ');

export function SearchDialog({
  document,
  initialScope,
  readOnly,
  close,
  onLocate,
}: {
  document: GraphDocument;
  initialScope: SearchScope;
  readOnly: boolean;
  close: () => void;
  onLocate: (hit: SearchHit, query: string) => void;
}) {
  const [scope, setScope] = useState(initialScope);
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<PdfPages>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const assetKey = useMemo(
    () =>
      [...new Set(Object.values(document.nodesById).flatMap((node) => node.assetId ?? []))].sort().join(','),
    [document.nodesById],
  );
  const hasQuery = Boolean(query.trim());
  useEffect(() => {
    if (!hasQuery || !assetKey) return;
    let active = true;
    setLoading(true);
    setError('');
    const load = async () => {
      for (const hash of assetKey.split(',')) {
        try {
          const result = await readPdfPages(hash, readOnly);
          if (!active) return;
          setPages((current) => new Map(current).set(hash, result));
        } catch (error) {
          if (!active) return;
          setError((error as Error).message);
        }
      }
      setLoading(false);
    };
    void load();
    return () => {
      active = false;
    };
  }, [assetKey, hasQuery, readOnly]);
  const hits = useMemo(() => searchWorkspace(document, pages, query, scope), [document, pages, query, scope]);
  const selected = Math.min(index, hits.length - 1);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <Dialog title="搜索" close={close} initialFocus={input} wide>
      <label className="search-field workspace-search-field">
        <Search size={18} />
        <input
          ref={input}
          aria-label="搜索"
          placeholder="搜索"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={hits.length > 0}
          aria-activedescendant={selected < 0 ? undefined : `${listId}-${selected}`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || selected < 0) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setIndex((selected + step + hits.length) % hits.length);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              onLocate(hits[selected], query);
            }
          }}
        />
        {loading && hasQuery && <LoaderCircle size={16} className="spin" role="status" aria-label="处理中" />}
      </label>
      <div className="search-scopes" role="group" aria-label="搜索">
        {scopes.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={scope === key}
            onClick={() => {
              setScope(key);
              setIndex(0);
              input.current?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {hasQuery && error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="search-results" id={listId} role="listbox" aria-label="搜索">
        {hits.map((hit, position) => {
          const node = document.nodesById[hit.nodeId];
          const canvas = document.canvasesById[hit.canvasId];
          if (!node || !canvas) return null;
          const pageIndex = 'pageIndex' in hit.location ? hit.location.pageIndex : undefined;
          return (
            <button
              role="option"
              tabIndex={-1}
              aria-selected={selected === position}
              id={`${listId}-${position}`}
              ref={selected === position ? selectedRow : undefined}
              key={`${hit.nodeId}-${JSON.stringify(hit.location)}-${hit.occurrence}`}
              className="search-result"
              onClick={() => onLocate(hit, query)}
            >
              {node.kind === 'document' ? <FileText size={17} /> : <MessageSquare size={17} />}
              <span className="search-result-text">
                <strong>{node.title}</strong>
                <span>
                  {plainExcerpt(hit.excerpt.slice(0, hit.start))}
                  <mark>{hit.excerpt.slice(hit.start, hit.end)}</mark>
                  {plainExcerpt(hit.excerpt.slice(hit.end))}
                </span>
              </span>
              <span className="search-result-meta">
                {node.archivedAt && <Archive size={13} aria-label="已归档" />}
                <span>{canvas.title}</span>
                {pageIndex !== undefined && <span>p.{pageIndex + 1}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
