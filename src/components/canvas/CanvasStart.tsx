import { useState } from 'react';
import { FileText, FolderOpen, MessageSquare } from 'lucide-react';
import { store } from '../../core/store';
import { makeNode, NODE_SIZES, type Point } from '../../core/types';
import { makeAsset, parseDataUrl } from '../../services/assets';
import { putAsset } from '../../services/persistence';
import type { DockingView } from './useDockingView';

function exampleFigure() {
  const image = document.createElement('canvas');
  image.width = 640;
  image.height = 280;
  const context = image.getContext('2d')!;
  context.fillStyle = '#F9F8F5';
  context.fillRect(0, 0, image.width, image.height);
  context.strokeStyle = '#0F766E';
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(320, 80);
  context.lineTo(320, 140);
  context.moveTo(160, 200);
  context.lineTo(160, 140);
  context.lineTo(480, 140);
  context.lineTo(480, 200);
  context.stroke();
  for (const [x, y, color] of [
    [320, 80, '#0F766E'],
    [160, 200, '#0D9488'],
    [480, 200, '#2563EB'],
  ] as const) {
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x - 48, y - 24, 96, 48, 12);
    context.fill();
  }
  return makeAsset(parseDataUrl(image.toDataURL('image/png')), 'Branches.png');
}

export function CanvasStart({
  view,
  configured,
  readOnly,
  onConfigure,
  onAdd,
  onNewQuestion,
  openWorkspaceDisabled,
  onOpenWorkspace,
  onError,
}: {
  view: DockingView;
  configured: boolean;
  readOnly: boolean;
  onConfigure: () => void;
  onAdd: () => void;
  onNewQuestion: (at: Point) => void;
  openWorkspaceDisabled: boolean;
  onOpenWorkspace: () => void;
  onError: (message: string) => void;
}) {
  const [loadingExample, setLoadingExample] = useState(false);
  const { x, y, zoom } = view.canvas.view.viewport;
  const loadExample = async () => {
    const canvasId = view.canvas.id;
    setLoadingExample(true);
    let image;
    try {
      image = await exampleFigure();
      await putAsset(image);
    } catch (error) {
      onError((error as Error).message);
      return;
    } finally {
      setLoadingExample(false);
    }
    const current = store.getCanvas(canvasId);
    if (!current || current.nodes.some((node) => !node.archivedAt) || current.ink.length) return;
    const { width, height } = NODE_SIZES.S;
    const text = makeNode('document', { x: 0, y: 0 }, '阅读笔记');
    const figure = makeNode('document', { x: width + 24, y: 0 }, '分支结构');
    Object.assign(text, NODE_SIZES.S, {
      content: '一棵树由根节点和分支组成。同一个父节点可以连接多个子节点，每条分支都可以独立展开。',
    });
    Object.assign(figure, NODE_SIZES.S, { imageAssetId: image.hash });
    store.canvas(
      canvasId,
      (canvas) => ({ ...canvas, nodes: [...canvas.nodes, text, figure] }),
      'Load example',
    );
    const totalWidth = width * 2 + 24;
    const scale = Math.max(
      0.15,
      Math.min(1, (view.size.width - 48) / totalWidth, (view.size.height - 144) / height),
    );
    store.view(canvasId, (state) => ({
      ...state,
      viewport: { x: (view.size.width - totalWidth * scale) / 2, y: 120, zoom: scale },
    }));
  };

  return (
    <div className="empty-canvas">
      {!configured && (
        <div className="model-notice">
          <span>尚未连接 AI 模型</span>
          <button className="ghost-button" disabled={readOnly} onClick={onConfigure}>
            去配置
          </button>
        </div>
      )}
      <div className="start-cards">
        <button className="secondary-button" disabled={readOnly || loadingExample} onClick={() => onAdd()}>
          <FileText size={24} />
          导入文档
        </button>
        <button
          className="secondary-button"
          disabled={readOnly || loadingExample}
          onClick={() =>
            onNewQuestion({ x: (view.centerX - x) / zoom - NODE_SIZES.M.width / 2, y: (120 - y) / zoom })
          }
        >
          <MessageSquare size={24} />
          新建对话
        </button>
        <button
          className="secondary-button"
          disabled={openWorkspaceDisabled || loadingExample}
          onClick={onOpenWorkspace}
        >
          <FolderOpen size={24} />
          打开工作区
        </button>
      </div>
      <button
        className="ghost-button example-link"
        disabled={readOnly || loadingExample}
        onClick={() => void loadExample()}
      >
        载入示例画布
      </button>
    </div>
  );
}
