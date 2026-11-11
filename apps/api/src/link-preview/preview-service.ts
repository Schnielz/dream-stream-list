import { createHash } from 'node:crypto';
import { cleanText, declaredCharset, parseMeta } from './html-meta.js';
import { imageInfo } from './image-info.js';
import { checkTarget, safeFetch, type Fetcher } from './safe-fetch.js';

export interface PreviewImage {
  readonly id: string;
  /** photo: a real preview picture; icon: only the site's icon was usable. */
  readonly kind: 'photo' | 'icon';
  readonly width: number;
  readonly height: number;
}

export interface LinkPreview {
  readonly url: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly siteName: string | null;
  readonly image: PreviewImage | null;
}

export interface StoredImage {
  readonly contentType: string;
  readonly body: Buffer;
}

export interface PreviewServiceOptions {
  readonly fetcher?: Fetcher;
  readonly now?: () => number;
}

const DAY = 24 * 60 * 60 * 1_000;
const PREVIEW_TTL = 7 * DAY;
const FAILURE_TTL = DAY;
const MAX_PREVIEWS = 500;
const MAX_IMAGE_BYTES_TOTAL = 32 * 1_024 * 1_024;
const MAX_IMAGE_BYTES = 3 * 1_024 * 1_024;
// Some heads are huge (YouTube: meta data after ~800 KB of inline script).
const MAX_HTML_BYTES = 2 * 1_024 * 1_024;
/** Smaller pictures are usually logos, spacers or tracking pixels. */
const MIN_PHOTO_SIDE = 120;
const MIN_ICON_SIDE = 32;
/** Fetches at once across all users; more wait (bounds memory and CPU). */
const PARALLEL_FETCHES = 4;

export function imageId(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 32);
}

/**
 * Fetches and caches link previews (ADR-25). Runs in the separate preview
 * container that alone has internet access; it holds no account data.
 */
export class PreviewService {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private readonly previews = new Map<
    string,
    { expires: number; value: Promise<LinkPreview> }
  >();
  private readonly images = new Map<
    string,
    StoredImage & { expires: number }
  >();
  private imageBytes = 0;
  /** Where each handed-out image id came from, to refetch after eviction. */
  private readonly sources = new Map<string, string>();

  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(options: PreviewServiceOptions = {}) {
    const fetcher = options.fetcher ?? safeFetch;
    this.fetcher = async (url, fetchOptions) => {
      // A finishing fetch hands its slot straight to the next waiter, so
      // newcomers cannot slip in between.
      if (this.active >= PARALLEL_FETCHES)
        await new Promise<void>((resolve) => this.waiting.push(resolve));
      else this.active++;
      try {
        return await fetcher(url, fetchOptions);
      } finally {
        const next = this.waiting.shift();
        if (next) next();
        else this.active--;
      }
    };
    this.now = options.now ?? Date.now;
  }

  preview(url: string): Promise<LinkPreview> {
    const key = checkTarget(url).toString();
    const cached = this.previews.get(key);
    if (cached && cached.expires > this.now()) {
      // Refresh LRU position.
      this.previews.delete(key);
      this.previews.set(key, cached);
      return cached.value;
    }
    const entry = { expires: this.now() + PREVIEW_TTL, value: this.load(key) };
    this.previews.set(key, entry);
    while (this.previews.size > MAX_PREVIEWS)
      this.previews.delete(this.previews.keys().next().value!);
    void entry.value.then(
      (preview) => {
        if (!preview.title && !preview.image)
          entry.expires = this.now() + FAILURE_TTL;
      },
      () => this.previews.delete(key),
    );
    return entry.value;
  }

  async image(id: string): Promise<StoredImage | null> {
    const stored = this.images.get(id);
    if (stored && stored.expires > this.now()) return stored;
    const source = this.sources.get(id);
    if (!source) return null;
    return (await this.fetchImage(source, 0))?.stored ?? null;
  }

  /** Never rejects: any failure is an empty preview (review #165). */
  private async load(url: string): Promise<LinkPreview> {
    try {
      return await this.loadUnsafe(url);
    } catch {
      return {
        url,
        title: null,
        description: null,
        siteName: null,
        image: null,
      };
    }
  }

  private async loadUnsafe(url: string): Promise<LinkPreview> {
    const empty: LinkPreview = {
      url,
      title: null,
      description: null,
      siteName: null,
      image: null,
    };
    let page;
    try {
      page = await this.fetcher(url, {
        maxBytes: MAX_HTML_BYTES,
        truncate: true,
        accept: 'text/html,application/xhtml+xml;q=0.9,image/*;q=0.5,*/*;q=0.1',
      });
    } catch {
      return empty;
    }
    if (page.contentType.startsWith('image/')) {
      // A direct image link previews as itself (no second download).
      // Below the HTML cap the body is complete; otherwise load it as image.
      const image =
        page.body.length < MAX_HTML_BYTES
          ? this.acceptImage(page.url, page.body, MIN_ICON_SIDE)
          : await this.fetchImage(page.url, MIN_ICON_SIDE);
      const last = new URL(page.url).pathname.split('/').pop() ?? '';
      let name = last;
      try {
        name = decodeURIComponent(last);
      } catch {
        // keep the encoded name
      }
      return {
        ...empty,
        title: cleanText(name, 200),
        image: image && { ...image.info, kind: 'photo' },
      };
    }
    if (!/^(text\/html|application\/xhtml\+xml)/u.test(page.contentType))
      return empty;
    const meta = parseMeta(decode(page.body, page.contentType), page.url);
    let image: PreviewImage | null = null;
    for (const candidate of meta.images.slice(0, 3)) {
      const found = await this.fetchImage(candidate, MIN_PHOTO_SIDE);
      if (found) {
        image = { ...found.info, kind: 'photo' };
        break;
      }
    }
    for (const candidate of image ? [] : meta.icons.slice(0, 2)) {
      const found = await this.fetchImage(candidate, MIN_ICON_SIDE);
      if (found) {
        image = { ...found.info, kind: 'icon' };
        break;
      }
    }
    return {
      url,
      title: meta.title,
      description: meta.description,
      siteName: meta.siteName,
      image,
    };
  }

  private async fetchImage(
    url: string,
    minSide: number,
  ): Promise<{
    info: Omit<PreviewImage, 'kind'>;
    stored: StoredImage;
  } | null> {
    let result;
    try {
      result = await this.fetcher(url, {
        maxBytes: MAX_IMAGE_BYTES,
        truncate: false,
        accept:
          'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.5',
      });
    } catch {
      return null;
    }
    return this.acceptImage(url, result.body, minSide);
  }

  private acceptImage(
    url: string,
    body: Buffer,
    minSide: number,
  ): {
    info: Omit<PreviewImage, 'kind'>;
    stored: StoredImage;
  } | null {
    const info = imageInfo(body);
    if (!info) return null;
    const known = info.width > 0 && info.height > 0;
    if (known) {
      const ratio = info.width / info.height;
      if (Math.min(info.width, info.height) < minSide) return null;
      // Banners and strips do not work as a thumbnail.
      if (minSide === MIN_PHOTO_SIDE && (ratio > 4 || ratio < 0.25))
        return null;
    }
    const id = imageId(url);
    const stored = { contentType: info.contentType, body };
    this.store(id, url, stored);
    return {
      info: { id, width: info.width, height: info.height },
      stored,
    };
  }

  private store(id: string, url: string, image: StoredImage): void {
    const previous = this.images.get(id);
    if (previous) {
      this.imageBytes -= previous.body.length;
      this.images.delete(id);
    }
    this.images.set(id, { ...image, expires: this.now() + PREVIEW_TTL });
    this.imageBytes += image.body.length;
    while (this.imageBytes > MAX_IMAGE_BYTES_TOTAL && this.images.size > 1) {
      const [oldest, value] = this.images.entries().next().value!;
      this.images.delete(oldest);
      this.imageBytes -= value.body.length;
    }
    this.sources.delete(id);
    this.sources.set(id, url);
    while (this.sources.size > MAX_PREVIEWS * 4)
      this.sources.delete(this.sources.keys().next().value!);
  }
}

function decode(body: Buffer, contentType: string): string {
  const header = /charset\s*=\s*"?([-a-z0-9_:.]+)/iu.exec(contentType)?.[1];
  const declared =
    header ?? declaredCharset(body.subarray(0, 4_096).toString('latin1'));
  try {
    return new TextDecoder(declared ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}
