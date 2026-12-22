import { expect, test } from '@playwright/test';
import { emptyWorkspace, makeNode, type Turn, type WorkspaceRecords } from '../../src/core/types';
import { loadReadingWorkspace } from '../helpers/reading';

function turn(id: string, seq: number, question: string, answer: string): Turn {
  return {
    id,
    seq,
    question,
    answer,
    status: 'answered',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function forkWorkspace(extraTurns = false): WorkspaceRecords {
  const records = emptyWorkspace();
  const canvas = records.canvases[0];
  const parent = {
    ...makeNode('dialog', { x: 80, y: 120 }, '主线讨论'),
    id: 'node-a',
    canvasId: canvas.id,
    seq: 1,
    width: 420,
    height: 360,
    turns: [
      turn(
        'turn-1',
        2,
        '先梳理核心结论',
        Array.from({ length: 10 }, (_, i) => `第一轮回答段落 ${i + 1}：说明上下文快照规则。`).join('\n\n'),
      ),
      ...(extraTurns
        ? [
            turn(
              'turn-2',
              3,
              '继续追问实验细节',
              Array.from({ length: 14 }, (_, i) => `第二轮回答段落 ${i + 1}：补充更多后续讨论内容。`).join(
                '\n\n',
              ),
            ),
          ]
        : []),
    ],
  };
  const child = {
    ...makeNode('dialog', { x: 600, y: 160 }, '旁支验证'),
    id: 'node-b',
    canvasId: canvas.id,
    seq: 4,
    width: 360,
    height: 320,
    references: [
      {
        id: 'ref-a-t1',
        sourceId: 'node-a',
        selection: { kind: 'whole' as const, quote: '', turnId: 'turn-1' },
      },
    ],
    turns: [turn('turn-b1', 5, '验证第一轮里的公式', '这里只继承第一轮上下文。')],
  };
  records.workspace.nextSeq = 6;
  records.nodes = [parent, child];
  return records;
}

test('最新轮次已有未归档分支时，聚焦追问框显示弱提示且芯片不标记此前', async ({ page }) => {
  await loadReadingWorkspace(page, forkWorkspace(false));
  const nodeA = page.locator('[data-node-id="node-a"]');
  const nodeB = page.locator('[data-node-id="node-b"]');

  await expect(nodeB.locator('.reference-earlier')).toHaveCount(0);
  await expect(nodeA.locator('.fork-continue-hint')).toHaveCount(0);

  await nodeA.locator('.chat-composer textarea').focus();
  await expect(nodeA.locator('.fork-continue-hint')).toHaveText('此处续聊不会同步到已有分支');
});

test('A 续聊后出现轮间分叉线、芯片显示此前、箭头对齐分叉线且点击芯片一键跳转', async ({ page }) => {
  await loadReadingWorkspace(page, forkWorkspace(true));
  const nodeA = page.locator('[data-node-id="node-a"]');
  const nodeB = page.locator('[data-node-id="node-b"]');
  const forkSection = nodeA.locator('.dialog-turn[data-fork-after="turn-1"]');

  // A 已经续聊到 turn-2，turn-2 没有新分支，所以聚焦追问框不再提示
  await nodeA.locator('.chat-composer textarea').focus();
  await expect(nodeA.locator('.fork-continue-hint')).toHaveCount(0);

  // 分叉线存在，且 B 的引用芯片显示「· 此前」及悬停提示
  await expect(forkSection).toBeVisible();
  await expect(nodeB.locator('.reference-earlier')).toHaveText(' · 此前');
  await expect(nodeB.locator('.reference-chip button')).toHaveAttribute(
    'title',
    /先梳理核心结论.*不含后续新对话/,
  );

  // 把 A 滚到分叉线在可视区内，验证 A -> B 连线起点 Y 坐标与分叉线顶部对齐
  await nodeA.locator('.node-scroll').evaluate((el) => {
    const fork = el.querySelector<HTMLElement>('.dialog-turn[data-fork-after="turn-1"]')!;
    el.scrollTop = Math.max(0, fork.offsetTop - el.clientHeight * 0.45);
  });

  await expect
    .poll(async () => {
      const forkTop = (await forkSection.boundingBox())!.y;
      const startY = await page.locator('.reference-edge > .edge-line').evaluate((el) => {
        const line = el as SVGPathElement;
        return line.getPointAtLength(0).matrixTransform(line.getScreenCTM()!).y;
      });
      return Math.abs(startY - forkTop);
    })
    .toBeLessThan(2);

  // 把 A 滚到底部让分叉线离开可视区，连线起点应自动夹紧并切换为虚线
  await nodeA.locator('.node-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(page.locator('.reference-edge > .edge-line')).toHaveClass(/edge-clipped/);

  // 点击 B 的引用芯片，应一键将 A 滚动回分叉线并高亮激活
  await nodeB.locator('.reference-chip button').click();
  await expect(forkSection).toHaveAttribute('data-fork-active', 'true');
  await expect
    .poll(async () => {
      const body = (await nodeA.locator('.node-scroll').boundingBox())!;
      const forkTop = (await forkSection.boundingBox())!.y;
      return forkTop >= body.y + 16 && forkTop <= body.y + body.height - 16;
    })
    .toBe(true);
});
