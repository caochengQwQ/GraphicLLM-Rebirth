import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CaptureWindow } from './components/CaptureWindow';
import { captureWindow } from './services/capture';
import { initializeStore, store, WorkspaceStore } from './core/store';
import {
  createPersistence,
  exportRawData,
  loadWorkspace,
  startEmptyWorkspace,
  type WorkspaceSession,
} from './services/persistence';
import { exportWorkspace } from './services/workspaceFile';
import './styles.css';
import { initializeNative } from './services/native';

class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch() {
    store.abortAll();
  }
  render() {
    if (this.state.error)
      return (
        <div className="startup-error">
          <h1>画布暂时遇到问题</h1>
          <p>{this.state.error.message}</p>
          <button onClick={() => void exportWorkspace(store.records()).catch(showError)}>保存恢复数据</button>
          <button onClick={() => location.reload()}>重新加载</button>
        </div>
      );
    return this.props.children;
  }
}

const showError = (error: Error) => window.alert(error.message);
const target = document.getElementById('root');
if (!target) throw new Error('Application root is missing.');
const root = createRoot(target);
const reportError = (error?: Error) => {
  if (error) window.dispatchEvent(new CustomEvent('graphicllm:native-error', { detail: error.message }));
};
let appKey = 0;
let flushNow: () => Promise<void> = async () => {};
function mountWorkspace(session: WorkspaceSession) {
  const persistence = createPersistence(reportError);
  flushNow = persistence.flushNow;
  window.graphicllmWorkspaceId = session.records.workspace.id;
  initializeStore(new WorkspaceStore(session.records, session.readOnly, persistence.enqueue));
  root.render(
    <ErrorBoundary key={++appKey}>
      <App session={session} onWorkspace={mountWorkspace} flushNow={flushNow} />
    </ErrorBoundary>,
  );
}

if (captureWindow()) {
  root.render(<CaptureWindow />);
  void initializeNative().catch(reportError);
} else {
  const flush = () => {
    void flushNow().catch(reportError);
  };
  window.addEventListener('pagehide', flush);
  window.addEventListener('graphicllm:background', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  void loadWorkspace()
    .then(mountWorkspace)
    .catch((error: Error) =>
      root.render(
        <div className="startup-error">
          <h1>无法读取本地工作区</h1>
          <p>{error.message}</p>
          <button onClick={() => void exportRawData().catch(showError)}>导出原始数据</button>
          <button onClick={() => void startEmptyWorkspace().then(mountWorkspace).catch(showError)}>
            以空工作区启动
          </button>
        </div>,
      ),
    );
  void initializeNative().catch(reportError);
}
