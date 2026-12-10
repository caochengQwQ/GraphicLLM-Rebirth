import { expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readWorkspaceFile, prepareImport } from '../../src/services/workspaceFile';
import { validateRecords } from '../../src/services/workspaceRecords';
import { hashAsset } from '../../src/services/assets';
import { workspaceFixture } from '../fixtures/workspace';

it('rejects duplicate IDs, cross-canvas references, malformed coordinates, versions, and credentials', () => {
  const records = workspaceFixture();
  expect(() => validateRecords({ ...records, workspace: { ...records.workspace, version: 1 } })).toThrow();
  expect(() => validateRecords({ ...records, nodes: [...records.nodes, records.nodes[0]] })).toThrow();
  const missing = structuredClone(records);
  missing.nodes[2].references[0].sourceId = 'different-canvas';
  expect(() => validateRecords(missing)).toThrow();
  const invalid = structuredClone(records);
  invalid.nodes[0].x = NaN;
  expect(() => validateRecords(invalid)).toThrow();
  const dirty = structuredClone(records);
  Object.assign(dirty.workspace.provider, { apiKey: 'must-not-persist' });
  expect(() => validateRecords(dirty)).toThrow();
  Object.assign(records.nodes[2].references[0].selection, { imageAssetId: 'javascript:alert(1)' });
  expect(() => validateRecords(records)).toThrow();
});

it('validates asset integrity on v2 imports and remaps the merged graph and sequence numbers', async () => {
  const records = workspaceFixture();
  const { drafts: _drafts, ...portable } = records;
  const data = new Uint8Array([1, 2, 3]);
  const hash = await hashAsset(data.buffer);
  const path = `assets/${hash}.png`;
  portable.nodes[2].turns[0].imageAssetIds = [hash];
  const bundle = {
    ...portable,
    version: 2,
    format: 'graphicllm',
    assets: [{ hash, name: 'image.png', mimeType: 'image/png', file: path }],
  };
  const packed = (bytes: Uint8Array) =>
    new File(
      [
        zipSync({
          'workspace.json': strToU8(JSON.stringify(bundle)),
          [path]: bytes,
        }) as BlobPart,
      ],
      'test.gllm',
    );
  const imported = await readWorkspaceFile(packed(data));
  expect(imported.assets[0].hash).toBe(hash);
  await expect(readWorkspaceFile(packed(new Uint8Array([2, 3, 4])))).rejects.toThrow();
  const merged = prepareImport(imported, records, 'merge');
  const newNodes = merged.nodes.slice(records.nodes.length);
  expect(newNodes[0].seq).toBe(imported.nodes[0].seq + records.workspace.nextSeq);
  expect(newNodes[2].references[0].sourceId).toBe(newNodes[0].id);
  expect(newNodes[2].turns[0].imageAssetIds).toEqual([hash]);
  expect(validateRecords(merged)).toBe(merged);
});
