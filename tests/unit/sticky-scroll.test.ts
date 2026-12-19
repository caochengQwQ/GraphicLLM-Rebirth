import { expect, it } from 'vitest';
import { createStickyBottomScroll } from '../../src/components/useStickyBottomScroll';

function container(top = 300, height = 500) {
  return {
    clientHeight: 200,
    scrollHeight: height,
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      // 浏览器会把写入的滚动位置限制在可滚动范围内。
      top = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
    },
  };
}

it('空卡片首次溢出、流式增高和异步排版后持续贴底', () => {
  const element = container(0, 200);
  const scroll = createStickyBottomScroll(element, 'preserve');
  element.scrollHeight = 500;
  scroll.update();
  expect(element.scrollTop).toBe(300);

  element.scrollHeight += 400;
  scroll.onScroll();
  scroll.sync();
  expect(element.scrollTop).toBe(700);

  element.clientHeight = 150;
  scroll.sync();
  expect(element.scrollTop).toBe(750);
});

it('向上翻离底部后，同一轮输出、异步增高和回答结束都保留位置', () => {
  const element = container();
  const scroll = createStickyBottomScroll(element, 'preserve');
  scroll.update('a');
  element.scrollTop -= 25;
  scroll.onScroll();
  element.scrollHeight += 100;
  scroll.update('a');
  expect(element.scrollTop).toBe(275);
  element.scrollHeight += 200;
  scroll.sync();
  scroll.update();
  expect(element.scrollTop).toBe(275);
});

it('滚回距底部恰好 24 像素时恢复跟随', () => {
  const element = container(100);
  const scroll = createStickyBottomScroll(element, 'preserve');
  element.scrollTop = 276;
  scroll.onScroll();
  element.scrollHeight += 100;
  scroll.update();
  expect(element.scrollTop).toBe(400);
});

it('流式更新先于滚动事件时也尊重上翻，新提问后重新贴底并跟随', () => {
  const element = container();
  const scroll = createStickyBottomScroll(element, 'preserve');
  scroll.update('a');
  element.scrollTop = 100;
  element.scrollHeight += 100;
  scroll.update('a');
  expect(element.scrollTop).toBe(100);
  scroll.update('b');
  expect(element.scrollTop).toBe(400);
  element.scrollHeight += 100;
  scroll.update('b');
  expect(element.scrollTop).toBe(500);
});

it('卡片保留历史阅读位置，首次打开的浮窗显示最新内容', () => {
  const card = container(120);
  const scroll = createStickyBottomScroll(card, 'preserve');
  scroll.update();
  card.scrollHeight += 200;
  scroll.sync();
  expect(card.scrollTop).toBe(120);

  const popover = container(0);
  createStickyBottomScroll(popover, 'bottom').update();
  expect(popover.scrollTop).toBe(300);
});
