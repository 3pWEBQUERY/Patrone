'use client';

import { MESSAGE_TEXT_MAX, messageTextProblem } from '@aera/domain';
import { Button, ButtonLink, Dialog, TextAreaField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { inboxPaths, priceFor, type InboxTermsView } from '../inbox/model';
import { useGeneralError } from '../onboarding/steps/common';
import { usePurchase } from './Purchasing';
import styles from './Page.module.css';

/**
 * «Nachricht schreiben» on the page's own host (section 24, F-73; template:
 * the button below the name when the inbox is on). The button shows where
 * the one access check lets the visitor write; a click asks it again, as
 * terms change with a membership:
 *
 * - a guest is asked to sign in first, so the answer reaches them;
 * - free (a member where members write free): the text goes straight to
 *   the page, in this dialog;
 * - paid: the purchase dialog asks for the text and opens the payment; the
 *   message reaches the page once it is paid.
 *
 * Without this provider (the preview in «Mein Bereich», a draft) nothing
 * offers writing.
 */

interface WritingValue {
  /** Opens writing, with prices in the currency the fan picked. */
  readonly write: (currency: string) => void;
  /** The terms are being asked for. */
  readonly busy: boolean;
}

const WritingContext = createContext<WritingValue | null>(null);

/** Writing to this page; null where nothing offers it. */
export function useWriting(): WritingValue | null {
  return useContext(WritingContext);
}

type Shown =
  | { readonly kind: 'signIn' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'free' };

export function Writing({
  creatorId,
  pageName,
  main,
  csrfToken,
  signInUrl,
  inboxUrl,
  offered,
  children,
}: {
  creatorId: string;
  pageName: string;
  /** The page's main currency, for a price when the fan's currency has none. */
  main: string;
  /** The signed-in visitor's token; writing needs an account (F-73 point 1). */
  csrfToken: string | null;
  signInUrl: string;
  /** The fan's inbox (Konto › Postfach). */
  inboxUrl: string;
  /** What the access check answered for this visitor when the page loaded: not `closed`. */
  offered: boolean;
  children: ReactNode;
}) {
  const purchase = usePurchase();
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const asking = useRef(false);

  const write = useCallback(
    (currency: string) => {
      if (csrfToken === null) {
        setShown({ kind: 'signIn' });
        return;
      }
      if (asking.current) return;
      asking.current = true;
      setBusy(true);
      void callApi<InboxTermsView>(inboxPaths.terms(creatorId)).then((result) => {
        asking.current = false;
        setBusy(false);
        if (!result.ok) {
          setShown({ kind: 'failed', code: result.code });
          return;
        }
        const { terms, prices, deadlineHours } = result.data;
        if (terms === 'free') {
          setShown({ kind: 'free' });
          return;
        }
        const price = priceFor(prices, currency, main);
        if (terms === 'paid' && price !== null && deadlineHours !== null && purchase !== null) {
          purchase.buy({ kind: 'message', price, deadlineHours });
          return;
        }
        setShown({ kind: 'closed' });
      });
    },
    [creatorId, csrfToken, main, purchase],
  );

  const value = useMemo<WritingValue | null>(
    () => (offered ? { write, busy } : null),
    [offered, write, busy],
  );

  return (
    <WritingContext.Provider value={value}>
      {children}
      {shown !== null && (
        <WriteDialog
          shown={shown}
          creatorId={creatorId}
          pageName={pageName}
          csrfToken={csrfToken}
          signInUrl={signInUrl}
          inboxUrl={inboxUrl}
          onClose={() => setShown(null)}
        />
      )}
    </WritingContext.Provider>
  );
}

/** Problems of a free message the dialog names; others are general. */
const WRITE_ERRORS = [
  'text_too_short',
  'text_too_long',
  'payment_required',
  'inbox_closed',
] as const;
type WriteError = (typeof WRITE_ERRORS)[number];

function isWriteError(code: string): code is WriteError {
  return (WRITE_ERRORS as readonly string[]).includes(code);
}

function WriteDialog({
  shown,
  creatorId,
  pageName,
  csrfToken,
  signInUrl,
  inboxUrl,
  onClose,
}: {
  shown: Shown;
  creatorId: string;
  pageName: string;
  csrfToken: string | null;
  signInUrl: string;
  inboxUrl: string;
  onClose: () => void;
}) {
  const t = useTranslations('page.writing');
  const common = useTranslations('common');
  const general = useGeneralError();
  const formId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const named = (code: string) =>
    isWriteError(code)
      ? t(`errors.${code}`, { max: MESSAGE_TEXT_MAX, page: pageName })
      : general(code);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (csrfToken === null || busy) return;
    setProblem(null);
    // The same rule as the server's: 2 to 1200 characters once trimmed.
    const local = messageTextProblem(text);
    if (local !== null) {
      setError(named(`text_${local}`));
      field.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi(inboxPaths.write(creatorId), {
      method: 'POST',
      body: { text },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) {
      setSent(true);
      return;
    }
    if (result.code.startsWith('text_')) {
      setError(named(result.code));
      field.current?.focus();
    } else setProblem(named(result.code));
  }

  const close = (
    <Button variant="black" onClick={onClose}>
      {common('close')}
    </Button>
  );

  let title = t('title');
  let body: ReactNode;
  let actions: ReactNode;
  if (sent) {
    title = t('sentTitle');
    body = (
      <p className={styles.purchaseText} role="status">
        {t('sent', { page: pageName })}
      </p>
    );
    actions = (
      <>
        <Button variant="line" onClick={onClose}>
          {common('close')}
        </Button>
        <ButtonLink variant="black" href={inboxUrl}>
          {t('toInbox')}
        </ButtonLink>
      </>
    );
  } else if (shown.kind === 'signIn') {
    body = <p className={styles.purchaseText}>{t('signIn', { page: pageName })}</p>;
    actions = (
      <>
        <Button variant="line" onClick={onClose}>
          {common('cancel')}
        </Button>
        <ButtonLink variant="black" href={signInUrl}>
          {t('signInAction')}
        </ButtonLink>
      </>
    );
  } else if (shown.kind === 'closed') {
    body = <p className={styles.purchaseText}>{t('closed', { page: pageName })}</p>;
    actions = close;
  } else if (shown.kind === 'failed') {
    body = (
      <p className={styles.purchaseProblem} role="alert">
        {general(shown.code)}
      </p>
    );
    actions = close;
  } else {
    body = (
      <form
        id={formId}
        className={styles.purchaseForm}
        noValidate
        onSubmit={(event) => void send(event)}
      >
        <TextAreaField
          ref={field}
          label={t('label')}
          hint={t('freeHint', { max: MESSAGE_TEXT_MAX, page: pageName })}
          error={error ?? undefined}
          rows={5}
          required
          disabled={busy}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
        />
        {problem !== null && (
          <p className={styles.purchaseProblem} role="alert">
            {problem}
          </p>
        )}
      </form>
    );
    actions = (
      <>
        <Button variant="line" onClick={onClose}>
          {common('cancel')}
        </Button>
        <Button
          type="submit"
          form={formId}
          variant="black"
          disabled={busy}
          aria-busy={busy || undefined}
        >
          {t('send')}
        </Button>
      </>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      {...(shown.kind === 'free' && !sent ? { initialFocusRef: field } : {})}
      title={title}
      lede={t('lede', { page: pageName })}
      closeLabel={common('close')}
      actions={actions}
    >
      {body}
    </Dialog>
  );
}
