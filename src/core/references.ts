import type { SourceSelection } from './types';

export const REFERENCE_COLORS = ['#0D9488', '#C27803', '#2563EB', '#9333EA', '#BE185D', '#4D7C0F'];

/** Identity keeps arrows, chips, and persistent source highlights in the same color. */
export function referenceColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return REFERENCE_COLORS[hash % REFERENCE_COLORS.length];
}

export interface ReferenceHighlight {
  id: string;
  selection: SourceSelection;
  color: string;
}
