import { loadPlatformConfig } from '@aera/config';
import { bellReady, type Session } from '../../auth/session';
import { Bell } from '../bell/Bell';

/**
 * The bell in the head of the person's own pages (F-96 point 2): the
 * account, the inbox, the library. Nothing where the session cannot ask for
 * its rows yet (`bellReady`).
 */
export function AccountBell({ session }: { session: Session }) {
  if (!bellReady(session)) return null;
  const { domain, webOrigin } = loadPlatformConfig();
  return <Bell csrfToken={session.csrfToken} platform={{ domain, webOrigin }} />;
}
