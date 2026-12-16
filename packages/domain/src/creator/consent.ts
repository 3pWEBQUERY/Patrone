/**
 * Versions of the texts people agree to. A new wording of a text gets a new
 * version, so every stored consent says what exactly was agreed to (F-08,
 * F-09). The wording itself lives in the message catalogs of @aera/i18n.
 */

/**
 * The short question of step 1 and the personal recommendation: measurement
 * on our own server (F-08). `b` adds the channel of a purchase (F-48); only a
 * consent to this version lets it be kept.
 */
export const MEASUREMENT_CONSENT_VERSION = 'messung-2026-12b';

/** The declaration of the person with parental responsibility (F-09). */
export const GUARDIAN_CONSENT_TEXT_VERSION = 'zustimmung-2026-12';

/**
 * Ages are counted in the calendar of this time zone: someone turns 16 at
 * midnight in Switzerland, wherever the server runs.
 */
export const PLATFORM_TIME_ZONE = 'Europe/Zurich';
