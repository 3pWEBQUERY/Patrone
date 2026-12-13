/**
 * Tags for the CDN in front of the platform (Cloudflare, section 29). A
 * public picture is answered with the tags of its file and of its creator,
 * so the worker can empty every cached copy at once, under every host it was
 * fetched from (the platform's and each page's own address), when the file
 * is deleted or the page is locked. The tags hold ids that are in the URL
 * already; Cloudflare removes the header before the answer reaches a visitor.
 */
export const CACHE_TAG_HEADER = 'cache-tag';

/** All cached copies of one file's variants. */
export function mediaCacheTag(mediaId: string): string {
  return `media-${mediaId}`;
}

/** All cached copies of a creator's public pictures. */
export function creatorCacheTag(creatorId: string): string {
  return `creator-${creatorId}`;
}

/** The header value of a public picture. */
export function publicPictureCacheTags(creatorId: string, mediaId: string): string {
  return `${mediaCacheTag(mediaId)},${creatorCacheTag(creatorId)}`;
}
