import { useEffect, useRef, useState } from 'react';
import { store } from '../core/store';
import type { ProviderSettings, WorkspaceMeta } from '../core/types';
import { generate, modelConfigured, type RequestStats } from '../services/ai';
import { modelContext } from '../services/modelContext';
import { readModelKey, saveModelKey, secretAddress } from '../services/secrets';

export function useGeneration(workspace: WorkspaceMeta, setToast: (message: string) => void) {
  const [credential, setCredential] = useState<{ address: string; key: string }>();
  const [keyLoaded, setKeyLoaded] = useState(!workspace.provider.baseUrl.trim());
  const [requestStats, setRequestStats] = useState<Record<string, RequestStats>>({});
  const sendHandler = useRef<(canvasId: string, id: string) => void>(() => {});
  const address = secretAddress(workspace.provider.baseUrl);
  const apiKey = credential?.address === address ? credential.key : '';
  const configured = modelConfigured(workspace.provider, apiKey);
  useEffect(() => {
    if (!address) return;
    let active = true;
    void readModelKey(workspace.id, address).then(
      (key) => {
        if (!active) return;
        setCredential((current) => (current?.address === address ? current : { address, key }));
        setKeyLoaded(true);
      },
      (error: Error) => {
        if (!active) return;
        setToast(error.message);
        setKeyLoaded(true);
      },
    );
    return () => {
      active = false;
    };
  }, [workspace.id, address]);
  const send = async (canvasId: string, id: string, retryId?: string) => {
    const { document, draftsByNodeId, interaction, runtime } = store.get();
    const node = document.nodesById[id];
    if (
      interaction.readOnly ||
      node?.canvasId !== canvasId ||
      node.kind !== 'dialog' ||
      node.archivedAt ||
      runtime.runsByNodeId[id] ||
      !modelConfigured(workspace.provider, apiKey)
    )
      return;
    // 地址与密钥取自同一次渲染，避免切换工作区时把密钥发给别的服务。
    const settings = workspace.provider;
    const retry = node.turns.find((turn) => turn.id === retryId && turn.status === 'error');
    if (!retry && node.turns.some((turn) => turn.status === 'error')) return;
    const draft = draftsByNodeId[id];
    const question = (retry?.question ?? draft?.text ?? '').trim();
    if (!question) return;
    const images = retry?.imageAssetIds ?? draft?.imageAssetIds ?? [];
    const run = store.beginRun(canvasId, id, question, images, retry);
    if (!run) return;
    const controller = run.abortController;
    try {
      const context = await modelContext(document.nodesById, node, question, images, {
        workspaceId: document.workspace.id,
        settings,
        apiKey,
        signal: controller.signal,
        retry,
      });
      controller.signal.throwIfAborted();
      await generate(
        settings,
        apiKey,
        context,
        controller.signal,
        (delta) => store.appendDelta(id, run.runId, delta),
        {
          onToolStatus: (status) => store.setToolStatus(id, run.runId, status),
          onResetAnswer: () => store.resetStreamingAnswer(id, run.runId),
          onStats: (stats) => {
            if (!controller.signal.aborted) setRequestStats((current) => ({ ...current, [id]: stats }));
          },
        },
      );
      store.finishRun(id, run.runId);
    } catch (error) {
      const message = (error as Error).message;
      const secret = apiKey.trim();
      store.finishRun(id, run.runId, secret ? message.replaceAll(secret, '[redacted]') : message);
    }
  };
  sendHandler.current = (canvasId, id) => {
    void send(canvasId, id);
  };

  const saveSettings = async (provider: ProviderSettings, key: string) => {
    const nextAddress = secretAddress(provider.baseUrl);
    if (nextAddress !== address || key !== apiKey) await saveModelKey(workspace.id, nextAddress, key);
    setCredential({ address: nextAddress, key });
    store.updateWorkspace((doc) => ({ ...doc, workspace: { ...doc.workspace, provider } }));
    setToast('已保存');
  };
  return {
    apiKey,
    provider: workspace.provider,
    keyLoaded,
    configured,
    send,
    sendHandler,
    requestStats,
    saveSettings,
  };
}
