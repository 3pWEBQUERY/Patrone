/**
 * The Content-Disposition header for a download link (RFC 6266 with the
 * RFC 8187 form for names outside ASCII). The name comes from a user, so
 * quotes, backslashes, control characters and path separators are dropped.
 */
export function contentDisposition(kind: 'inline' | 'attachment', fileName?: string): string {
  if (fileName === undefined) return kind;
  const clean = fileName
    // eslint-disable-next-line no-control-regex -- control characters are what is removed here
    .replace(/[\u0000-\u001f\u007f"\\/]/g, '')
    .trim()
    .slice(0, 200);
  if (clean === '') return kind;
  // Old browsers read the plain name: accents dropped, other letters replaced.
  const ascii = clean
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
