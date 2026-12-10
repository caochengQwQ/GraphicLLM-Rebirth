import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CaptureWindow } from './components/CaptureWindow';
import { captureWindow } from './services/capture';
import { initialWorkspace } from './core/seed';
import { store } from './core/store';
import { download, loadWorkspace } from './services/persistence';
import './styles.css';
import { initializeNative } from './services/native';

class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error)
      return (
        <div className="startup-error">
          <h1>画布暂时遇到问题</h1>
          <p>{this.state.error.message}</p>
          <button
            onClick={() =>
              download(
                new Blob([JSON.stringify(store.get())], { type: 'application/json' }),
                'GraphicLLM-recovery.json',
              ).catch((error) => window.alert(`保存失败：${error.message}`))
            }
          >
            保存恢复数据
          </button>
          <button onClick={() => location.reload()}>重新加载</button>
        </div>
      );
    return this.props.children;
  }
}
const root = createRoot(document.getElementById('root')!);
if (captureWindow()) {
  root.render(<CaptureWindow />);
  void initializeNative();
} else
  loadWorkspace()
    .then((workspace) => {
      store.initialize(workspace ?? initialWorkspace());
      root.render(
        <ErrorBoundary>
          <App />
        </ErrorBoundary>,
      );
      void initializeNative().catch((error) =>
        window.dispatchEvent(
          new CustomEvent('graphicllm:native-error', { detail: error.message || '无法初始化 iPad 功能。' }),
        ),
      );
    })
    .catch((error) => {
      root.render(
        <div className="startup-error">
          <h1>无法读取本地工作区</h1>
          <p>{error.message}</p>
          <p>现有数据没有被覆盖。请检查浏览器存储权限后重试。</p>
          <button onClick={() => location.reload()}>重试</button>
        </div>,
      );
    });
