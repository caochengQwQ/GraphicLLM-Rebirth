import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CaptureWindow } from './components/CaptureWindow';
import { StartupError } from './components/StartupError';
import { captureWindow } from './services/capture';
import { initializeStore, store, WorkspaceStore } from './core/store';
import { createPersistence, loadWorkspace, type WorkspaceSession } from './services/persistence';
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
    .catch((error: Error) => root.render(<StartupError error={error} onWorkspace={mountWorkspace} />));
  void initializeNative().catch(reportError);
}
