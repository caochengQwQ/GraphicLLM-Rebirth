import { useEffect, useState } from 'react';
import { assetBlob } from './assets';
import { getAsset } from './persistence';

export function useAssetUrl(hash?: string): string | undefined {
  const [asset, setAsset] = useState<{ hash: string; url: string }>();
  const [failure, setFailure] = useState<{ hash: string; error: Error }>();
  useEffect(() => {
    if (!hash) return;
    let active = true;
    let url: string | undefined;
    void getAsset(hash)
      .then((value) => {
        if (!active) return;
        if (!value) throw new Error('找不到部分 PDF 原文件，无法完整导出。');
        url = URL.createObjectURL(assetBlob(value));
        setAsset({ hash, url });
      })
      .catch((error) => {
        if (active) setFailure({ hash, error });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [hash]);
  if (failure && failure.hash === hash) throw failure.error;
  return asset?.hash === hash ? asset?.url : undefined;
}
