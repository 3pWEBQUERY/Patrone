import { z } from 'zod';
import { FORUM_MENTIONS_MAX, TEAM_MENTION, mentionsName } from '@aera/domain';
import { createSecretBox } from './auth/secret-box.js';
import { ApiError } from './errors.js';

/**
 * Mentions with «@», shared by the forum (FO-11, F-96 point 4) and the
 * channels (F-98): the suggestions name people by a handle sealed to the
 * page and the place, never by their id, and a text keeps only the
 * mentions whose name it holds after «@».
 */

/** Handles from the suggestions, `team` for the team, as a body sends them. */
export const mentionHandles = z
  .array(z.string().max(200))
  .max(FORUM_MENTIONS_MAX * 2)
  .default([]);

export interface MentionHandles {
  /** A person as the suggestions name them: sealed to this page, never their id. */
  handleOf(creatorId: string, userId: string): string;
  /** The person behind a handle of this page; null for anything else. */
  personOf(creatorId: string, handle: string): string | null;
}

/** Handles for one place: `forum-mention` or `channel-mention`. */
export function createMentionHandles(encryptionKey: Buffer, purpose: string): MentionHandles {
  const box = createSecretBox(encryptionKey, purpose);
  return {
    handleOf(creatorId, userId) {
      const plain = Buffer.from(userId.replaceAll('-', ''), 'hex');
      return Buffer.from(box.seal(plain, creatorId)).toString('base64url');
    },
    personOf(creatorId, handle) {
      try {
        const hex = Buffer.from(box.open(Buffer.from(handle, 'base64url'), creatorId)).toString(
          'hex',
        );
        if (hex.length !== 32) return null;
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      } catch {
        return null;
      }
    },
  };
}

/** Whether a name has a word that starts with what was typed, whatever the case. */
export function nameStartsWith(name: string, typed: string): boolean {
  const wanted = typed.toLowerCase();
  return name
    .toLowerCase()
    .split(' ')
    .some((_, index, words) => words.slice(index).join(' ').startsWith(wanted));
}

/** One mention found in a text: a person, or the team (null) under the page's name. */
export interface FoundMention {
  readonly userId: string | null;
  readonly label: string;
}

/**
 * Whom a text mentions, of the handles sent: the people the access check
 * still lets this writer mention, and the team under the page's name, each
 * once and only where the text holds «@» and the name. A handle that does
 * not open here is refused; one whose person may no longer be mentioned,
 * or who is not in the text, is left out. The team does not mention itself.
 */
export async function mentionsIn(input: {
  readonly creatorId: string;
  readonly handles: readonly string[];
  readonly text: string;
  readonly handlesOf: MentionHandles;
  /** The writer is on the page's team. */
  readonly team: boolean;
  readonly pageName: () => Promise<string | null>;
  readonly people: (
    ids: readonly string[],
  ) => Promise<readonly { readonly id: string; readonly name: string }[]>;
}): Promise<FoundMention[]> {
  const sent = [...new Set(input.handles)];
  if (sent.length === 0) return [];
  if (sent.length > FORUM_MENTIONS_MAX) {
    throw new ApiError(422, 'mentions_too_many', `Mention at most ${FORUM_MENTIONS_MAX} people`);
  }
  const ids: string[] = [];
  let team = false;
  for (const handle of sent) {
    if (handle === TEAM_MENTION) {
      team = true;
      continue;
    }
    const userId = input.handlesOf.personOf(input.creatorId, handle);
    if (userId === null) throw new ApiError(422, 'mention_unknown', 'Choose whom to mention');
    ids.push(userId);
  }
  const [people, page] = await Promise.all([
    ids.length === 0 ? Promise.resolve([]) : input.people(ids),
    team && !input.team ? input.pageName() : Promise.resolve(null),
  ]);
  const found: FoundMention[] = [];
  if (page !== null && mentionsName(input.text, page)) found.push({ userId: null, label: page });
  for (const person of people) {
    if (mentionsName(input.text, person.name))
      found.push({ userId: person.id, label: person.name });
  }
  return found;
}
