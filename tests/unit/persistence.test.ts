import { describe, expect, it } from 'vitest';
import { conversationText, validateWorkspace } from '../../src/services/persistence';
import { initialWorkspace } from '../../src/core/seed';

describe('workspace validation and recovery', () => {
  it('round-trips versioned workspaces and recovers interrupted generation as retryable', () => {
    const workspace = initialWorkspace();
    const question = workspace.canvases[0].nodes[2];
    question.status = 'generating';
    question.answer = 'Partial';
    const loaded = validateWorkspace(JSON.parse(JSON.stringify(workspace)));
    expect(loaded.canvases[0].nodes[2]).toMatchObject({ status: 'error', answer: 'Partial' });
    expect(workspace.canvases[0].nodes[2].status).toBe('generating');
  });
  it('rejects duplicate IDs, cross-canvas references, malformed coordinates and unsupported versions', () => {
    const workspace = initialWorkspace();
    expect(() => validateWorkspace({ ...workspace, version: 2 })).toThrow();
    const duplicate = structuredClone(workspace);
    duplicate.canvases[0].nodes.push(duplicate.canvases[0].nodes[0]);
    expect(() => validateWorkspace(duplicate)).toThrow();
    const missing = structuredClone(workspace);
    missing.canvases[0].nodes[2].references[0].sourceId = 'other-canvas';
    expect(() => validateWorkspace(missing)).toThrow();
    const invalid = structuredClone(workspace);
    invalid.canvases[0].nodes[0].width = NaN;
    expect(() => validateWorkspace(invalid)).toThrow();
  });
  it('rejects scriptable image URLs and strips accidental credentials from provider settings', () => {
    const workspace = initialWorkspace();
    const dirty = { ...workspace, provider: { ...workspace.provider, apiKey: 'must-not-persist' } };
    expect(validateWorkspace(dirty).provider).not.toHaveProperty('apiKey');
    workspace.canvases[0].nodes[2].references[0].selection.image = 'javascript:alert(1)';
    expect(() => validateWorkspace(workspace)).toThrow();
  });
  it('imports structured conversations and reports invalid message formats', () => {
    expect(
      conversationText('{"messages":[{"role":"user","content":"Q"},{"role":"assistant","content":"A"}]}'),
    ).toContain('**AI：** A');
    expect(() => conversationText('{"messages":[{"role":"user","content":[1]}]}')).toThrow();
  });
});
