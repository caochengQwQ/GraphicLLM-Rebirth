import { useAssetUrl } from '../services/useAssetUrl';

export function AssetImage({
  hash,
  className,
  alt,
  inkSource,
}: {
  hash: string;
  className: string;
  alt: string;
  inkSource?: string;
}) {
  const url = useAssetUrl(hash);
  return url ? (
    <img
      src={url}
      className={className}
      alt={alt}
      draggable={false}
      onLoad={
        inkSource
          ? (event) => event.currentTarget.dispatchEvent(new Event('graphicllm:geometry', { bubbles: true }))
          : undefined
      }
      data-ink-source={inkSource}
      data-page-index={inkSource ? 0 : undefined}
    />
  ) : null;
}
