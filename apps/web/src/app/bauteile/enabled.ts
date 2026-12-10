/** The component overview exists only in development; production answers 404. */
export function galleryEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv !== 'production';
}
