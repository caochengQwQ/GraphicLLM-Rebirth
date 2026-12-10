import { useAssetUrl } from '../services/useAssetUrl';

export function AssetImage({ hash, className, alt }: { hash: string; className: string; alt: string }) {
  const url = useAssetUrl(hash);
  return url ? <img src={url} className={className} alt={alt} draggable={false} /> : null;
}
