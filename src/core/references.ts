import type { SourceSelection } from './types';

export const REFERENCE_COLOR_COUNT = 6;

export const referenceColorSlot = (index: number) => (index % REFERENCE_COLOR_COUNT) + 1;
export const referenceColor = (slot: number) => `var(--ref-${slot})`;
export const referenceBackground = (slot: number) => `var(--ref-${slot}-bg)`;
export const referenceFill = (color: string, opacity: number) =>
  `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`;

export interface ReferenceHighlight {
  id: string;
  selection: SourceSelection;
  color: string;
}
