import { GitBranch, LayoutGrid, LoaderCircle, Plus, Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { CanvasDirectory } from '../components/CanvasDirectory';
import type { GraphDocument } from '../core/types';
import type { CanvasNavigation } from './useCanvasNavigation';

export function AppHeader({
  graph,
  activeCanvasId,
  navigation,
  readOnly,
  busy,
  configured,
  sessionReadOnly,
  onSearch,
  onConfigure,
}: {
  graph: GraphDocument;
  activeCanvasId: string;
  navigation: CanvasNavigation;
  readOnly: boolean;
  busy: boolean;
  configured: boolean;
  sessionReadOnly: boolean;
  onSearch: () => void;
  onConfigure: () => void;
}) {
  const { workspace, canvasesById } = graph;
  const {
    page,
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
    },
  } = navigation;
  const tabs = useRef<HTMLDivElement>(null);
  const showActiveTab = () =>
    tabs.current
      ?.querySelector(`[data-canvas-tab="${CSS.escape(activeCanvasId)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  useEffect(() => {
    // 切换画布或标签栏变窄后，都要让当前标签留在可见范围。
    const observer = new ResizeObserver(showActiveTab);
    observer.observe(tabs.current!);
    return () => observer.disconnect();
  }, [activeCanvasId]);
  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-mark">
          <GitBranch size={24} />
        </span>
        <strong>
          Graphic<span>LLM</span>
        </strong>
      </div>
      <nav className="canvas-navigation" aria-label="画布">
        <div className="canvas-tabs" ref={tabs}>
          {workspace.openCanvasIds
            .flatMap((id) => (canvasesById[id] ? [canvasesById[id]] : []))
            .map((c) =>
              renaming === c.id ? (
                <input
                  key={c.id}
                  autoFocus
                  aria-label="重命名"
                  value={name}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setRenaming(undefined);
                  }}
                />
              ) : (
                <div
                  data-canvas-tab={c.id}
                  className={`canvas-tab ${activeCanvasId === c.id && page === 'canvas' ? 'active' : ''}`}
                  key={c.id}
                >
                  <button
                    className={activeCanvasId === c.id && page === 'canvas' ? 'active' : ''}
                    onClick={() => switchCanvas(c.id)}
                    onDoubleClick={() => {
                      if (readOnly) return;
                      setRenaming(c.id);
                      setName(c.title);
                    }}
                  >
                    <LayoutGrid size={14} />
                    <span>{c.title}</span>
                  </button>
                  <button
                    className="tab-close"
                    aria-label={`关闭画布：${c.title}`}
                    title="关闭画布"
                    disabled={readOnly}
                    onClick={() => closeCanvas(c.id)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ),
            )}
        </div>
        <button
          className="new-tab"
          title="新建画布"
          aria-label="新建画布"
          disabled={readOnly}
          onClick={addCanvas}
        >
          <Plus size={17} />
        </button>
        <CanvasDirectory
          workspace={workspace}
          canvases={canvasesById}
          disabled={readOnly || busy}
          onOpen={(id) => {
            switchCanvas(id);
            if (id === activeCanvasId) showActiveTab();
          }}
          onDelete={removeCanvas}
        />
      </nav>
      <div className="header-right">
        {busy && <LoaderCircle className="spin" size={16} role="status" aria-label="处理中" />}
        <button
          className="header-search secondary-button"
          title="搜索 (⌘/Ctrl+K)"
          aria-label="搜索"
          onClick={onSearch}
        >
          <Search size={16} />
          <span>搜索</span>
        </button>
        <button
          className="model-pill secondary-button"
          aria-label="配置模型"
          onClick={onConfigure}
          disabled={readOnly}
        >
          <span className={`model-dot ${configured ? 'remote' : ''}`} />
          <span>{configured ? workspace.provider.model : '配置模型'}</span>
        </button>
        {sessionReadOnly && <span className="save-state">已在其他窗口打开</span>}
      </div>
    </header>
  );
}
