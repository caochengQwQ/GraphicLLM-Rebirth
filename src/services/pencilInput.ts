// iPad 原生输入按一次接触分配编号，不依赖 WebKit 是否给出配对的抬笔事件。
export type PencilContact = {
  id: number;
  phase: 'down' | 'move' | 'up' | 'cancel';
  width: number;
  samples: [number, number, number][];
};

const forwarded = new WeakSet<PointerEvent>();
export function capturePointer(element: Element, event: { pointerId: number; nativeEvent: PointerEvent }) {
  if (forwarded.has(event.nativeEvent)) return;
  try {
    element.setPointerCapture(event.pointerId);
  } catch (error) {
    // 极短的一笔可能在主线程处理落笔前已经抬起。
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
}

function writingSurface(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const paper = target.closest('.reading-paper');
  if (paper) return paper;
  if (
    target.closest(
      'button, input, textarea, a, [data-controls], .node-menu, .collapsed-marker, .route-handle',
    )
  )
    return null;
  return target.closest('.canvas.tool-pen, .canvas.tool-eraser');
}

export function installPencilInput() {
  let contact: { id: number; target: Element; surface: Element } | undefined;
  // 控件、选区和手指导航仍交给 WebKit。书写时只使用原生采样，防止一笔写两次。
  const suppress = (event: PointerEvent) => {
    if (event.pointerType !== 'pen' || forwarded.has(event)) return;
    if (event.type === 'pointerdown' && writingSurface(event.target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener('pointerdown', suppress, true);
  const preventScroll = (event: TouchEvent) => {
    if (!writingSurface(event.target)) return;
    if ([...event.changedTouches].some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus'))
      event.preventDefault();
  };
  for (const name of ['touchstart', 'touchmove'] as const)
    window.addEventListener(name, preventScroll, { passive: false, capture: true });
  return ({ id, phase, width, samples }: PencilContact) => {
    if (!samples.length || !(width > 0)) return;
    const scale = window.innerWidth / width;
    if (phase === 'down') {
      contact = undefined;
      const [x, y] = samples[0];
      const target = document.elementFromPoint(x * scale, y * scale);
      const surface = writingSurface(target);
      if (!target || !surface) return;
      contact = { id, target, surface };
    }
    if (!contact || contact.id !== id) return;
    const { target, surface } = contact;
    if (phase === 'up' || phase === 'cancel') contact = undefined;
    if (!surface.isConnected) return;
    const type = 'pointer' + phase;
    const points = samples.map(([x, y, pressure]) => ({ clientX: x * scale, clientY: y * scale, pressure }));
    const event = new PointerEvent(type, {
      ...points.at(-1),
      pointerId: 0x40000000 + id,
      pointerType: 'pen',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      button: phase === 'move' ? -1 : 0,
      buttons: phase === 'down' || phase === 'move' ? 1 : 0,
    });
    if (points.length > 1) Object.defineProperty(event, 'getCoalescedEvents', { value: () => points });
    forwarded.add(event);
    (phase === 'down' ? target : surface).dispatchEvent(event);
  };
}
