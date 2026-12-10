import type { Point } from './types';

/** Wheel events have no end phase in the DOM, so an idle gap separates scroll gestures. */
export class ScrollGesture<T> {
  private session?: { owner: T; time: number; point: Point };

  owner(next: T | undefined, time: number, point: Point): T | undefined {
    if (
      !this.session ||
      time - this.session.time > 220 ||
      Math.hypot(point.x - this.session.point.x, point.y - this.session.point.y) > 8
    )
      this.session = next === undefined ? undefined : { owner: next, time, point };
    else this.session.time = time;
    return this.session?.owner;
  }

  reset() {
    this.session = undefined;
  }
}
