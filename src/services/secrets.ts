import { hashText } from './assets';
import { isNativeApp, nativeSecrets } from './native';

interface SecretStore {
  get: (id: string) => Promise<string | undefined>;
  set: (id: string, value: string) => Promise<void>;
  delete: (id: string) => Promise<void>;
}

const values = new Map<string, string>();
const memory: SecretStore = {
  get: async (id) => values.get(id),
  set: async (id, value) => {
    values.set(id, value);
  },
  delete: async (id) => {
    values.delete(id);
  },
};

function secretStore(): SecretStore {
  if (isNativeApp()) return nativeSecrets;
  const desktop = window.graphicllmDesktop;
  return desktop ? { get: desktop.getSecret, set: desktop.setSecret, delete: desktop.deleteSecret } : memory;
}

export function secretAddress(baseUrl: string) {
  const value = baseUrl.trim();
  return (URL.canParse(value) ? new URL(value).href : value).replace(/\/$/, '');
}

export async function readModelKey(workspaceId: string, baseUrl: string) {
  const value = await secretStore().get(await hashText(workspaceId));
  if (!value) return '';
  const { address, key } = JSON.parse(value) as { address: string; key: string };
  return address === secretAddress(baseUrl) ? key : '';
}

export async function saveModelKey(workspaceId: string, baseUrl: string, key: string) {
  const backend = secretStore();
  const id = await hashText(workspaceId);
  if (key) await backend.set(id, JSON.stringify({ address: secretAddress(baseUrl), key }));
  else await backend.delete(id);
}
