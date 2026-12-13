/**
 * The page a browser source in OBS or Streamlabs loads (BAUPLAN section 25).
 * The proxy marks its requests, and the root layout then draws nothing of
 * its own: no skip link, no band of system messages, no paper behind it.
 */
export const ALERTS_PATH = '/alerts';

/** Set by the proxy only; one sent from outside is removed. */
export const SURFACE_HEADER = 'x-aera-surface';

/** The value of {@link SURFACE_HEADER} for the browser source. */
export const STREAM_SOURCE_SURFACE = 'stream-source';
