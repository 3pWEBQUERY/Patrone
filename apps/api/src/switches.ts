import type { Database } from '@aera/db';
import type { PlatformSwitch } from '@aera/domain';
import { ApiError } from './errors.js';

/**
 * Refuses what a switch of the platform has turned off (PRD A-9). A switch
 * that was never stored counts as on, so that a fresh database runs
 * everything; turning it off deletes nothing.
 */
export async function requireSwitchOn(db: Database, key: PlatformSwitch): Promise<void> {
  if (!(await db.featureFlags.isEnabled(key, true))) {
    throw new ApiError(503, 'switched_off', 'The platform has switched this off for now');
  }
}
