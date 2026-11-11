import type { LinkPreview, StoredImage } from './preview-service.js';

/** How the API reaches the preview container. */
export interface LinkPreviewBackend {
  /** null: the URL is not previewable (refused by policy). */
  preview(url: string): Promise<LinkPreview | null>;
  image(id: string): Promise<StoredImage | null>;
}

export class PreviewUnavailable extends Error {}

/** HTTP client for the internal preview service, e.g. http://preview:3001. */
export function httpPreviewBackend(origin: string): LinkPreviewBackend {
  const base = new URL(origin);
  const call = async (path: string, init?: RequestInit) => {
    try {
      return await fetch(new URL(path, base), {
        ...init,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new PreviewUnavailable();
    }
  };
  return {
    async preview(url) {
      const response = await call('/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (response.status === 400) return null;
      if (!response.ok) throw new PreviewUnavailable();
      return (await response.json()) as LinkPreview;
    },
    async image(id) {
      const response = await call(`/images/${id}`);
      if (response.status === 404) return null;
      if (!response.ok) throw new PreviewUnavailable();
      return {
        contentType: response.headers.get('content-type') ?? '',
        body: Buffer.from(await response.arrayBuffer()),
      };
    },
  };
}
