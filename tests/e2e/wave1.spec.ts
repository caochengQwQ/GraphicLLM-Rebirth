import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { loadReadingWorkspace, confirmImport, readingState } from '../helpers/reading';
import { configureModel, sseAnswer } from '../helpers/model';
import { readingWorkspace } from '../fixtures/reading';
import { workspaceFixture } from '../fixtures/workspace';
import { embeddedPng } from '../fixtures/markdown';
import { samplePdf } from '../fixtures/pdf';

async function drag(page: Page, source: Locator, to?: { x: number; y: number }) {
  const box = (await source.boundingBox())!;
  const from = { x: box.x + Math.min(box.width / 2, 70), y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to?.x ?? from.x + 64, to?.y ?? from.y + 24, { steps: 8 });
  await page.mouse.up();
}

async function addDialog(page: Page) {
  const frame = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.click(frame.x + 565, frame.y + 460, { button: 'right' });
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).click();
  const node = page.locator('[data-kind=dialog][data-status=draft]');
  await expect(node).toHaveCount(1);
  const id = await node.getAttribute('data-node-id');
  return page.locator(`[data-node-id="${id}"]`);
}

test('undo during streaming and after completion preserves the answer and its node', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  await configureModel(page, 'https://wave1.test/v1');
  let respond = () => {};
  const wait = new Promise<void>((resolve) => {
    respond = resolve;
  });
  await page.route('https://wave1.test/v1/responses', async (route) => {
    await wait;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: sseAnswer('The complete answer survives undo.'),
    });
  });
  const dialog = await addDialog(page);
  const source = page.locator('[data-node-id=reading-notes]');
  const initial = (await source.boundingBox())!;
  await dialog.getByRole('textbox').fill('Keep this response');
  await dialog.getByRole('button', { name: '发送', exact: true }).click();
  await expect(dialog).toHaveAttribute('data-status', 'streaming');
  const undo = page.getByRole('button', { name: '撤销', exact: true });
  await expect(undo).toBeDisabled();
  await drag(page, source.locator('.node-header'));
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect.poll(async () => (await source.boundingBox())!.x).toBe(initial.x);
  await expect(dialog).toHaveAttribute('data-status', 'streaming');
  respond();
  await expect(dialog).toContainText('The complete answer survives undo.');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await undo.click();
  await expect(dialog).toHaveAttribute('data-status', 'answered');
  await expect(dialog).toContainText('The complete answer survives undo.');
  await expect
    .poll(async () => (await readingState(page)).canvases[0].nodes.at(-1)?.turns[0].answer)
    .toBe('The complete answer survives undo.');
});

test('title clicks keep redo and toolbar redo clears pending placement safely', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  const source = page.locator('[data-node-id=reading-notes]');
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await drag(page, source.locator('.node-header'));
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(redo).toBeEnabled();
  await source.locator('.node-header strong').click();
  await expect(redo).toBeEnabled();
  const position = (await page.locator('[data-node-id=branch]').boundingBox())!;
  await drag(page, source.locator('.output-port'), { x: position.x + 40, y: position.y + 150 });
  await expect(page.locator('.placement-banner')).toBeVisible();
  await redo.click();
  await expect(page.locator('.placement-banner')).toHaveCount(0);
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('text undo stays in the composer and drafts persist separately from nodes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  const node = await addDialog(page);
  const input = node.getByRole('textbox');
  await input.focus();
  await page.keyboard.insertText('A local draft');
  await expect(input).toHaveValue('A local draft');
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await input.press(`${modifier}+z`);
  await input.press(`${modifier}+z`);
  await expect(input).toHaveValue('');
  await expect(node).toHaveCount(1);
  await input.pressSequentially('Persisted draft');
  await input.blur();
  await expect.poll(async () => (await readingState(page)).drafts[0]?.text).toBe('Persisted draft');
  expect((await readingState(page)).canvases[0].nodes[0].turns).toEqual([]);
  await page.reload();
  await expect(node.getByRole('textbox')).toHaveValue('Persisted draft');
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
});

test('a canvas crash exports a standard portable workspace with its original asset', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'recovery.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf(),
  });
  await expect(page.locator('.pdf-text-layer').first()).toContainText('Independent branches');
  await expect.poll(async () => (await readingState(page)).canvases[0].nodes.length).toBe(1);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fail-canvas-resize')) return;
    sessionStorage.removeItem('fail-canvas-resize');
    const observe = ResizeObserver.prototype.observe;
    ResizeObserver.prototype.observe = function (element, options) {
      if (element.classList.contains('canvas')) throw new Error('Canvas observation failed');
      return observe.call(this, element, options);
    };
  });
  await page.evaluate(() => sessionStorage.setItem('fail-canvas-resize', '1'));
  await page.reload();
  await expect(page.getByRole('heading', { name: '画布暂时遇到问题' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '保存恢复数据', exact: true }).click();
  const path = (await (await download).path())!;
  const entries = unzipSync(await readFile(path));
  const manifest = JSON.parse(strFromU8(entries['workspace.json']));
  expect(manifest.version).toBe(2);
  expect(manifest.assets).toHaveLength(1);
  expect(entries[manifest.assets[0].file]).toBeDefined();
  await page.getByRole('button', { name: '重新加载', exact: true }).click();
  await page.locator('input[accept=".gllm,.json"]').setInputFiles(path);
  await confirmImport(page);
  await expect(page.locator('.pdf-text-layer').first()).toContainText('Independent branches');
  await expect(page.locator('[data-kind=document]')).toContainText('recovery');
  const backups = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('graphicllm-v2');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return new Promise<any[]>((resolve, reject) => {
      const request = database.transaction('backups').objectStore('backups').getAll();
      request.onsuccess = () => {
        database.close();
        resolve(request.result);
      };
      request.onerror = () => {
        database.close();
        reject(request.error);
      };
    });
  });
  expect(backups).toHaveLength(1);
  expect(backups[0].records.nodes[0].assetId).toBe(manifest.assets[0].hash);
  expect(backups[0].records).not.toHaveProperty('assets');
});

test('startup recovery preserves invalid records and opens a separate empty workspace', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  const original = (await readingState(page)).id;
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('graphicllm-v2');
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('nodes', 'readwrite');
      tx.oncomplete = () => resolve();
      const read = tx.objectStore('nodes').get('reading-notes');
      read.onsuccess = () => tx.objectStore('nodes').put({ ...read.result, width: 'invalid' });
    });
    db.close();
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: '无法读取本地工作区' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出原始数据' }).click();
  const raw = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(raw['graphicllm-v2'].nodes.find(({ id }: { id: string }) => id === 'reading-notes').width).toBe(
    'invalid',
  );
  await page.getByRole('button', { name: '以空工作区启动' }).click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect((await readingState(page)).id).not.toBe(original);
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
});

test('a second tab browses without writing over the first tab', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  const dialog = await addDialog(page);
  await dialog.getByRole('textbox').fill('Saved by the writer');
  await expect.poll(async () => (await readingState(page)).drafts[0]?.text).toBe('Saved by the writer');
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('已在其他窗口打开', { exact: true })).toBeVisible();
  await expect(other.getByRole('button', { name: 'New canvas', exact: true })).toBeDisabled();
  await expect(other.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  const readonlyInput = other.locator('[data-kind=dialog] textarea');
  await expect(readonlyInput).toHaveJSProperty('readOnly', true);
  const viewBefore = (await readingState(page)).canvases[0].view;
  await other.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(other.locator('.zoom-controls')).toContainText('120%');
  await other.keyboard.press('Control+t');
  await expect(other.locator('[data-canvas-tab]')).toHaveCount(1);
  await dialog.getByRole('textbox').fill('The writer continues');
  await expect.poll(async () => (await readingState(page)).drafts[0]?.text).toBe('The writer continues');
  await other.close();
  expect((await readingState(page)).canvases[0].view).toEqual(viewBefore);
});

test('panning and dock scrolling only write view_state in IndexedDB', async ({ page }) => {
  await loadReadingWorkspace(page, readingWorkspace());
  await page.evaluate(() => {
    const writes: string[] = [];
    Object.defineProperty(window, 'observedWrites', { value: writes });
    for (const method of ['put', 'add', 'delete', 'clear'] as const) {
      const original = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest;
      Object.defineProperty(IDBObjectStore.prototype, method, {
        value: function (this: IDBObjectStore, ...args: unknown[]) {
          writes.push(this.name);
          return original.apply(this, args);
        },
      });
    }
  });
  const before = (await readingState(page)).canvases[0];
  const frame = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.move(frame.x + frame.width / 2, frame.y + 80);
  await page.mouse.wheel(0, 100);
  await page.locator('.docked-left .node-scroll').evaluate((element) => {
    element.scrollTop += 200;
  });
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.nodes.left?.scrollTop)
    .toBeGreaterThan(100);
  const after = (await readingState(page)).canvases[0];
  expect(after.view.viewport.y).toBe(-100);
  expect(after.nodes).toEqual(before.nodes);
  const writes = await page.evaluate(() => Reflect.get(window, 'observedWrites') as string[]);
  expect(writes).toContain('view_state');
  expect(writes).not.toContain('nodes');
  expect(writes).not.toContain('canvases');
});

test('discarding an invalid capture still imports and acknowledges later captures', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.evaluate(async (image) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('graphicllm-captures', 2);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('items', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.objectStore('items').put({ id: 'a-invalid', image: 'invalid' });
      tx.objectStore('items').put({ id: 'b-valid', image, mode: 'image', question: '' });
    });
    db.close();
    window.dispatchEvent(new Event('focus'));
  }, embeddedPng);
  await expect(page.locator('[data-kind=document] img')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
          const request = indexedDB.open('graphicllm-captures', 2);
          request.onsuccess = () => resolve(request.result);
        });
        return new Promise<number>((resolve) => {
          const request = db.transaction('items').objectStore('items').count();
          request.onsuccess = () => {
            db.close();
            resolve(request.result);
          };
        });
      }),
    )
    .toBe(0);
  expect((await readingState(page)).canvases[0].nodes[0].captureId).toBe('b-valid');
});

test('startup migrates a v1 IndexedDB workspace and leaves its original records intact', async ({ page }) => {
  await page.goto('/?capture=1');
  await expect(page.locator('.capture-window')).toBeVisible();
  await page.evaluate(
    async (bytes) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('graphicllm', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('workspace');
          request.result.createObjectStore('assets', { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const node = {
        title: 'Legacy PDF',
        id: 'legacy-pdf',
        kind: 'document',
        assetId: 'legacy-asset',
        x: 150,
        y: 90,
        width: 360,
        height: 340,
        pageCount: 2,
        status: 'draft',
        collapsed: false,
        content: 'Legacy PDF extraction',
        question: '',
        answer: '',
        pageIndex: 0,
        pdfZoom: 1,
        rotation: 0,
        createdAt: '2026-10-01',
        references: [],
      };
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(['workspace', 'assets'], 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.objectStore('workspace').put(
          {
            version: 1,
            activeCanvasId: 'legacy-canvas',
            canvases: [
              {
                id: 'legacy-canvas',
                title: 'Legacy canvas',
                nodes: [node],
                ink: [],
                viewport: { x: 0, y: 0, zoom: 1 },
              },
            ],
            provider: { mode: 'demo', protocol: 'responses', baseUrl: '', model: '' },
          },
          'current',
        );
        tx.objectStore('assets').put({
          id: 'legacy-asset',
          name: 'legacy.pdf',
          data: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
        });
      });
      database.close();
    },
    [...samplePdf()],
  );
  await page.goto('/');
  await expect(page.locator('.pdf-text-layer').first()).toContainText('Independent branches');
  const newState = await readingState(page);
  expect(newState.version).toBe(2);
  expect(newState.canvases[0].nodes[0]).toMatchObject({ kind: 'document', content: '' });
  expect(newState.canvases[0].nodes[0].assetId).toMatch(/^[a-f0-9]{64}$/);
  const original = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('graphicllm', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise((resolve, reject) => {
      const request = database.transaction('workspace').objectStore('workspace').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    return result;
  });
  expect(original).toMatchObject({
    version: 1,
    provider: { mode: 'demo' },
    canvases: [{ nodes: [{ assetId: 'legacy-asset', content: 'Legacy PDF extraction' }] }],
  });
});
