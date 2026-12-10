import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.graphicllm.rebirth',
  appName: 'GraphicLLM',
  webDir: 'dist',
  backgroundColor: '#f4f6f9',
  ios: {
    contentInset: 'never',
    backgroundColor: '#f4f6f9',
    scrollEnabled: false,
    preferredContentMode: 'mobile',
  },
  plugins: {
    Keyboard: { resize: 'none' },
    CapacitorHttp: { enabled: false },
  },
};

export default config;
