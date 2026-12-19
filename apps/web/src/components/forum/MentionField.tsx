'use client';

import { MENTION_QUERY_MAX_LENGTH, mentionParts } from '@aera/domain';
import { TextAreaField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { callApi } from '../../auth/api';
import { paragraphsOf } from '../page/model';
import pageStyles from '../page/Page.module.css';
import {
  forumPaths,
  mentionTypingAt,
  withMention,
  type MentionSuggestion,
  type MentionTyping,
} from './model';
import styles from './Forum.module.css';

/**
 * Mentions with «@» (F-96 point 4, FO-11; in channels F-98): a text field that suggests
 * people while «@» and the start of a name are typed, and text that shows
 * the mentions it holds. Whom the suggestions name, and whether one may
 * mention there at all, the server decides; the field only keeps what was
 * chosen and sends the handles of those still in the text.
 */

/** Where one writes: an answer to a topic, a new topic in an area, or a message in a channel. */
export type MentionWhere =
  { readonly topic: string } | { readonly forum: string } | { readonly channel: string };

function keyOf(where: MentionWhere): string {
  if ('topic' in where) return `topic:${where.topic}`;
  if ('forum' in where) return `forum:${where.forum}`;
  return `channel:${where.channel}`;
}

/** Whom to suggest, asked of the forum or of the channel. */
function lookupPath(creatorId: string, key: string, typed: string): string {
  const [kind = '', id = ''] = key.split(':');
  if (kind === 'channel') {
    return `/v1/creators/${creatorId}/channels/${id}/mentions?${new URLSearchParams({ q: typed }).toString()}`;
  }
  return forumPaths.mentions(creatorId, kind === 'topic' ? { topic: id } : { forum: id }, typed);
}

/** The people chosen so far, kept until sending. */
export type Chosen = readonly MentionSuggestion[];

/** Waits this long after the last key before asking. */
const LOOKUP_DELAY_MS = 200;

type FieldProps = Omit<
  ComponentProps<typeof TextAreaField>,
  'value' | 'onChange' | 'onKeyDown' | 'ref'
>;

/** What the field and the list of suggestions need to keep the mentions. */
interface MentionInput {
  creatorId: string;
  where: MentionWhere;
  value: string;
  onChange: (value: string) => void;
  chosen: Chosen;
  onChoose: (chosen: Chosen) => void;
  field: RefObject<HTMLTextAreaElement | null>;
  /** Opens the list above the field, as where one writes at the foot of the page. */
  above?: boolean;
}

/**
 * The mentions of one text field: the props its textarea takes, and the
 * list of suggestions to show below (or above) it. `onKeyDown` answers
 * whether it took the key, so a field that sends with Enter leaves it be
 * while a name is being chosen.
 */
export function useMentions({
  creatorId,
  where,
  value,
  onChange,
  chosen,
  onChoose,
  field: own,
  above = false,
}: MentionInput) {
  const t = useTranslations('forum.mention');
  const listId = useId();
  const [typing, setTyping] = useState<MentionTyping | null>(null);
  const [people, setPeople] = useState<readonly MentionSuggestion[] | null>(null);
  const [active, setActive] = useState(0);
  const asked = useRef(0);
  const caretAfter = useRef<number | null>(null);
  const whereKey = keyOf(where);

  // Asks whom to suggest once typing rests; an older answer never wins.
  const typed = typing?.typed ?? null;
  useEffect(() => {
    if (typed === null) return;
    const call = ++asked.current;
    const timer = window.setTimeout(() => {
      void callApi<{ people: MentionSuggestion[] }>(lookupPath(creatorId, whereKey, typed)).then(
        (result) => {
          if (call !== asked.current) return;
          setPeople(result.ok ? result.data.people : []);
          setActive(0);
        },
      );
    }, LOOKUP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [creatorId, whereKey, typed]);

  // Back to writing right after a chosen name, as soon as the text holds
  // it: placed later, a key typed in between would land at the end.
  useLayoutEffect(() => {
    const element = own.current;
    const at = caretAfter.current;
    if (element === null || at === null || element.value !== value) return;
    caretAfter.current = null;
    element.setSelectionRange(at, at);
  }, [own, value]);

  function follow(element: HTMLTextAreaElement) {
    const caret = element.selectionStart;
    const found =
      caret === element.selectionEnd
        ? mentionTypingAt(element.value, caret, MENTION_QUERY_MAX_LENGTH)
        : null;
    // A name already chosen, and what is written after it, is no new search.
    const done =
      found !== null &&
      chosen.some(
        (person) => found.typed === person.name || found.typed.startsWith(`${person.name} `),
      );
    if (done || found === null) {
      // Nothing asked any more: an answer still on its way is dropped.
      asked.current += 1;
      setPeople(null);
    }
    setTyping(done ? null : found);
  }

  function close() {
    asked.current += 1;
    setTyping(null);
    setPeople(null);
  }

  function choose(person: MentionSuggestion) {
    const element = own.current;
    if (element === null || typing === null) return;
    const next = withMention(value, typing, element.selectionStart, person.name);
    caretAfter.current = next.caret;
    onChange(next.text);
    onChoose([...chosen.filter((one) => one.handle !== person.handle), person]);
    close();
    element.focus();
  }

  // Past a space, no one found means the writing went on: no list then.
  const shown =
    typing !== null && people !== null && (people.length > 0 || !typing.typed.includes(' '));
  const options = shown ? people : [];
  const optionId = (index: number) => `${listId}-${index}`;

  /** Takes the keys that move through the list and choose; true where it took one. */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!shown) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return true;
    }
    if (options.length === 0) return false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((at) => (at + 1) % options.length);
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((at) => (at - 1 + options.length) % options.length);
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      const person = options[active];
      if (person === undefined) return false;
      event.preventDefault();
      choose(person);
      return true;
    }
    return false;
  }

  const fieldProps = {
    'aria-autocomplete': 'list' as const,
    'aria-controls': shown ? listId : undefined,
    'aria-activedescendant': shown && options.length > 0 ? optionId(active) : undefined,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
      onChange(event.target.value);
      follow(event.target);
    },
    onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => follow(event.currentTarget),
    onBlur: close,
  };

  const list = (
    <>
      {shown && (
        <div
          className={above ? `${styles.mentionPop} ${styles.mentionAbove}` : styles.mentionPop}
          data-forum-mentions
        >
          {options.length === 0 ? (
            <p className={styles.mentionNone}>{t('none')}</p>
          ) : (
            <ul id={listId} role="listbox" aria-label={t('list')} className={styles.mentionList}>
              {options.map((person, index) => (
                <li
                  key={person.handle}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  className={styles.mentionOption}
                  data-active={index === active || undefined}
                  // Keeps the focus in the field while choosing with the pointer.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(person);
                  }}
                >
                  <span className={styles.mentionName}>{person.name}</span>
                  {person.team && <span className={styles.mentionTeam}>{t('team')}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="sr-only" role="status">
        {shown ? t('found', { count: options.length }) : ''}
      </p>
    </>
  );

  return { fieldProps, onKeyDown, list };
}

export function MentionField({
  creatorId,
  where,
  value,
  onChange,
  chosen,
  onChoose,
  fieldRef,
  ...field
}: FieldProps & {
  creatorId: string;
  where: MentionWhere;
  value: string;
  onChange: (value: string) => void;
  chosen: Chosen;
  onChoose: (chosen: Chosen) => void;
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const fallback = useRef<HTMLTextAreaElement | null>(null);
  const own = fieldRef ?? fallback;
  const mentions = useMentions({ creatorId, where, value, onChange, chosen, onChoose, field: own });

  return (
    <div className={styles.mentionField}>
      <TextAreaField
        {...field}
        ref={own}
        value={value}
        {...mentions.fieldProps}
        onKeyDown={(event) => void mentions.onKeyDown(event)}
      />
      {mentions.list}
    </div>
  );
}

/** A text with its mentions set apart. */
export function Mentioned({ text, names }: { text: string; names: readonly string[] }) {
  if (names.length === 0) return <>{text}</>;
  return (
    <>
      {mentionParts(text, names).map((part, index) =>
        part.mention ? (
          <strong key={index} className={styles.mention}>
            {part.text}
          </strong>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/** Paragraphs of a topic or an answer, with the mentions it holds set apart. */
export function MentionParagraphs({ text, names }: { text: string; names: readonly string[] }) {
  return (
    <div className={pageStyles.prose}>
      {paragraphsOf(text).map((lines, index) => (
        <p key={index}>
          {lines.map((line, at) => (
            <span key={at}>
              {at > 0 && <br />}
              <Mentioned text={line} names={names} />
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}
