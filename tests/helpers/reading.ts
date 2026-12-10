import { expect, type Page } from '@playwright/test';
import {
  defaultCanvasView,
  type Canvas,
  type WorkspaceMeta,
  type WorkspaceRecords,
} from '../../src/core/types';

export async function loadReadingWorkspace(page: Page, records: WorkspaceRecords) {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.evaluate(async (records) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('graphicllm-v2');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const { workspace, canvases, nodes, ink, viewStates, drafts } = records;
    const values = { workspaces: [workspace], canvases, nodes, ink, drafts, view_state: viewStates };
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(Object.keys(values), 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      for (const [name, rows] of Object.entries(values))
        for (const row of rows) tx.objectStore(name).put(row);
    });
    database.close();
    localStorage.setItem('graphicllm-active-workspace', workspace.id);
  }, records);
  await page.reload();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.locator('[data-node-id]')).toHaveCount(
    records.nodes.filter(
      (node) => node.canvasId === records.workspace.activeCanvasId && !node.archivedAt && !node.collapsed,
    ).length,
  );
}

export async function readingState(
  page: Page,
): Promise<WorkspaceMeta & { canvases: Canvas[]; drafts: WorkspaceRecords['drafts'] }> {
  const records = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('graphicllm-v2');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = database.transaction(['workspaces', 'canvases', 'nodes', 'ink', 'drafts', 'view_state']);
    const read = <T>(table: string): Promise<T[]> =>
      new Promise((resolve, reject) => {
        const request = tx.objectStore(table).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const [workspaces, canvases, nodes, ink, drafts, viewStates] = await Promise.all([
      read<WorkspaceMeta>('workspaces'),
      read<Canvas>('canvases'),
      read<Canvas['nodes'][number]>('nodes'),
      read<Canvas['ink'][number]>('ink'),
      read<WorkspaceRecords['drafts'][number]>('drafts'),
      read<Canvas['view']>('view_state'),
    ]);
    database.close();
    const id = localStorage.getItem('graphicllm-active-workspace');
    const workspace = workspaces.find((value) => value.id === id);
    if (!workspace) throw new Error('No active workspace');
    return {
      workspace,
      canvases: canvases.filter((canvas) => canvas.workspaceId === id),
      nodes,
      ink,
      drafts,
      viewStates,
    };
  });
  return {
    ...records.workspace,
    drafts: records.drafts,
    canvases: records.canvases
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((canvas) => ({
        ...canvas,
        nodes: records.nodes.filter((node) => node.canvasId === canvas.id).sort((a, b) => a.seq - b.seq),
        ink: records.ink.filter((stroke) => stroke.canvasId === canvas.id),
        view: records.viewStates.find((view) => view.canvasId === canvas.id) ?? defaultCanvasView(canvas.id),
      })),
  };
}

export async function confirmImport(page: Page, mode = '作为新工作区打开') {
  const dialog = page.getByRole('dialog', { name: '打开 .gllm' });
  await dialog.getByRole('radio', { name: mode }).check();
  await dialog.getByRole('button', { name: '打开', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
