import { inkVector, type InkGeometry } from '../core/ink';
import { SELECTED_INK_COLOR } from '../core/inkColors';
import type { InkStroke } from '../core/types';

const svg = 'http://www.w3.org/2000/svg';
type Entry = { stroke: InkStroke; path: SVGPathElement; width: number };

// 将已落笔的轨迹放进所属滚动容器，随页面一起合成，裁剪和遮挡都由该容器处理。
export class DocumentInk {
  private layers = new Map<HTMLElement, SVGSVGElement>();
  private paths = new Map<string, Entry>();

  clear() {
    for (const layer of this.layers.values()) layer.remove();
    this.layers.clear();
    this.paths.clear();
  }

  sync(strokes: InkStroke[], layout: InkGeometry, zoom: number, selected?: Set<string>) {
    const seen = new Set<string>();
    const frames = new Map<HTMLElement, DOMRect>();
    for (const stroke of strokes) {
      if (!stroke.anchor) continue;
      const placement = layout.projection(stroke.anchor);
      if (!placement) continue;
      const { origin, surface } = placement;
      const host = surface.element.closest<HTMLElement>('.pdf-scroll,.node-scroll,.reading-paper');
      if (!host) continue;
      const scale = host.closest('.docked-node') ? 1 : zoom;
      const box = frames.get(host) ?? host.getBoundingClientRect();
      frames.set(host, box);
      let layer = this.layers.get(host);
      if (!layer || layer.parentElement !== host) {
        layer = document.createElementNS(svg, 'svg');
        layer.classList.add('document-ink');
        layer.setAttribute('aria-hidden', 'true');
        host.append(layer);
        this.layers.set(host, layer);
      }
      const width = (stroke.width * zoom) / surface.unit;
      let entry = this.paths.get(stroke.id);
      if (!entry) {
        const path = document.createElementNS(svg, 'path');
        path.dataset.inkId = stroke.id;
        entry = { stroke, path, width: 0 };
        this.paths.set(stroke.id, entry);
      }
      const { path } = entry;
      if (entry.stroke !== stroke || Math.abs(entry.width - width) > 0.0001) {
        path.setAttribute('d', inkVector(stroke.points, width));
        entry.stroke = stroke;
        entry.width = width;
      }
      const x = (origin.x - box.x) / scale + host.scrollLeft - host.clientLeft;
      const y = (origin.y - box.y) / scale + host.scrollTop - host.clientTop;
      const transform = `translate(${x.toFixed(3)} ${y.toFixed(3)}) rotate(${surface.rotation}) scale(${surface.unit / scale})`;
      const color = selected?.has(stroke.id) ? SELECTED_INK_COLOR : stroke.color;
      if (path.getAttribute('transform') !== transform) path.setAttribute('transform', transform);
      if (path.getAttribute('fill') !== color) path.setAttribute('fill', color);
      if (path.parentNode !== layer) layer.append(path);
      seen.add(stroke.id);
    }
    for (const [id, entry] of this.paths)
      if (!seen.has(id)) {
        entry.path.remove();
        this.paths.delete(id);
      }
    for (const [host, layer] of this.layers)
      if (!frames.has(host)) {
        layer.remove();
        this.layers.delete(host);
      }
  }
}
