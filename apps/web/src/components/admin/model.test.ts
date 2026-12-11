import { describe, expect, it } from 'vitest';
import {
  ADMIN_AREAS,
  adminAreaOfSlugs,
  adminPath,
  areasFor,
  auditFilterProblem,
  auditPath,
  contentPath,
  fromLocalInput,
  isAdminError,
  isLocked,
  messageState,
  NO_AUDIT_FILTER,
  queuePath,
  reportIdOf,
  reportPath,
  reviewMediaPath,
  reviewVariant,
  type SystemMessageView,
} from './model';

const CREATOR = '7b0c2a52-3b8e-4d7f-9f44-0a6c2e8d1b11';
const USER = 'c2d4e6f8-1a3b-4c5d-8e9f-0a1b2c3d4e5f';

describe('admin addresses', () => {
  it('gives every area its own path below /admin, the queue at /admin', () => {
    expect(adminPath('queue')).toBe('/admin');
    expect(adminPath('switches')).toBe('/admin/schalter');
    expect(new Set(ADMIN_AREAS.map(adminPath)).size).toBe(ADMIN_AREAS.length);
    for (const area of ADMIN_AREAS) {
      const slugs = adminPath(area).split('/').slice(2);
      expect(adminAreaOfSlugs(slugs)).toBe(area);
    }
  });

  it('knows no other paths', () => {
    expect(adminAreaOfSlugs(['geheim'])).toBeNull();
    expect(adminAreaOfSlugs([''])).toBeNull();
    expect(adminAreaOfSlugs(['support', 'mehr'])).toBeNull();
  });

  it('shows a moderator the queue only, and the admin everything', () => {
    expect(areasFor('moderator')).toEqual(['queue']);
    expect(areasFor('admin')).toEqual(ADMIN_AREAS);
  });
});

describe('admin requests', () => {
  it('asks for a page of the queue', () => {
    expect(queuePath('open', 0)).toBe('/v1/admin/queue?status=open&offset=0&limit=50');
    expect(queuePath('closed', 50)).toBe('/v1/admin/queue?status=closed&offset=50&limit=50');
  });

  it('sends only the audit filters that are filled in, with the cursor', () => {
    expect(auditPath(NO_AUDIT_FILTER, null)).toBe('/v1/admin/audit?limit=50');
    expect(
      auditPath(
        { action: ' Moderation.Lock ', creatorId: CREATOR, actorUserId: '' },
        { beforeAt: '2026-12-11T10:00:00.000Z', beforeId: USER },
      ),
    ).toBe(
      `/v1/admin/audit?limit=50&action=moderation.lock&creatorId=${CREATOR}` +
        `&beforeAt=2026-12-11T10%3A00%3A00.000Z&beforeId=${USER}`,
    );
  });

  it('names the audit filter the API would refuse', () => {
    expect(auditFilterProblem(NO_AUDIT_FILTER)).toBeNull();
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, action: 'moderation.lock' })).toBeNull();
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, action: 'lock all' })).toBe('action');
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, creatorId: 'kanal-a' })).toBe('creatorId');
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, actorUserId: '42' })).toBe('actorUserId');
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, actorUserId: ` ${USER} ` })).toBeNull();
  });

  it('builds the paths of the review', () => {
    expect(contentPath({ type: 'post', creatorId: CREATOR, id: USER })).toBe(
      `/v1/admin/content/post/${CREATOR}/${USER}`,
    );
    expect(reviewMediaPath(CREATOR, USER, 'original')).toBe(
      `/v1/admin/media/${CREATOR}/${USER}/original`,
    );
    expect(reviewVariant({ variants: ['w480', 'original'] })).toBe('original');
    expect(reviewVariant({ variants: ['w480'] })).toBe('w480');
    expect(reviewVariant({ variants: [] })).toBeNull();
  });
});

describe('states', () => {
  it('counts content as locked with its page or its owner', () => {
    const open = {
      exists: true,
      deleted: false,
      lockedAt: null,
      pageLockedAt: null,
      ownerLockedAt: null,
    };
    expect(isLocked(open)).toBe(false);
    expect(isLocked({ ...open, lockedAt: '2026-12-11T10:00:00.000Z' })).toBe(true);
    expect(isLocked({ ...open, pageLockedAt: '2026-12-11T10:00:00.000Z' })).toBe(true);
    expect(isLocked({ ...open, ownerLockedAt: '2026-12-11T10:00:00.000Z' })).toBe(true);
  });

  it('shows a system message from its start until its end', () => {
    const message: SystemMessageView = {
      id: USER,
      textDe: 'Wartung',
      textEn: 'Maintenance',
      startsAt: '2026-12-11T10:00:00.000Z',
      endsAt: '2026-12-11T12:00:00.000Z',
      createdAt: '2026-12-11T09:00:00.000Z',
    };
    expect(messageState(message, new Date('2026-12-11T09:59:59.000Z'))).toBe('planned');
    expect(messageState(message, new Date('2026-12-11T10:00:00.000Z'))).toBe('shown');
    expect(messageState(message, new Date('2026-12-11T12:00:00.000Z'))).toBe('ended');
    expect(messageState({ ...message, endsAt: null }, new Date('2030-01-01T00:00:00.000Z'))).toBe(
      'shown',
    );
  });

  it('reads a local date and time as an instant', () => {
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('kein Datum')).toBeNull();
    const local = fromLocalInput('2026-12-11T22:00');
    expect(local).toBe(new Date('2026-12-11T22:00').toISOString());
  });
});

describe('a report in the queue', () => {
  it('opens at the queue with its id, and only a single id opens one', () => {
    expect(reportPath(USER)).toBe(`/admin?meldung=${USER}`);
    expect(reportIdOf(USER.toUpperCase())).toBe(USER);
    expect(reportIdOf(undefined)).toBeNull();
    expect(reportIdOf([USER, CREATOR])).toBeNull();
    expect(reportIdOf('1; DROP TABLE')).toBeNull();
  });
});

describe('API errors of the admin', () => {
  it('knows its own codes and leaves the rest to the general text', () => {
    expect(isAdminError('already_locked')).toBe(true);
    expect(isAdminError('ends_in_past')).toBe(true);
    expect(isAdminError('rate_limited')).toBe(false);
    expect(isAdminError('unknown')).toBe(false);
  });
});
