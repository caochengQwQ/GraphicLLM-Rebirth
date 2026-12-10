import type { Asset } from '../core/types';

export const assetExtensions = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
} as const;

export async function hashAsset(data: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function makeAsset(data: Blob, name: string): Promise<Asset> {
  const buffer = await data.arrayBuffer();
  return { hash: await hashAsset(buffer), mimeType: data.type, name, data: buffer };
}

export function parseDataUrl(url: string) {
  const match = /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match || match[2].length % 4 === 1) throw new Error('截图内容无效或过大。');
  const bytes = Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: match[1] });
}

export function validImageData(url: string) {
  const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+)(={0,2})$/.exec(url);
  if (!match) return false;
  const [, content, padding] = match;
  return padding ? (content.length + padding.length) % 4 === 0 : content.length % 4 !== 1;
}
export const assetBlob = (asset: Asset) => new Blob([asset.data], { type: asset.mimeType });
