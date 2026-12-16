'use client';

import {
  REPORT_REASONS,
  REPORT_TEXT_MAX_LENGTH,
  reportProblems,
  RIGHTS_HOLDER_MAX_LENGTH,
  WORK_MAX_LENGTH,
  type ReportInput,
  type ReportReason,
} from '@aera/domain';
import {
  Button,
  ButtonLink,
  ChipGroup,
  Dialog,
  TextAreaField,
  TextButton,
  TextField,
} from '@aera/ui';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import styles from './Page.module.css';

/** What a fan can report (A-3, A-5): the page, a post, a product or a comment of it. */
export type ReportSubject =
  | {
      readonly type: 'page' | 'post' | 'product';
      /** For the page, the creator's id. */
      readonly id: string;
      /** How the fan knows it: the page's name, the post's title or the product's name. */
      readonly name: string;
    }
  | {
      /** A comment under a post (F-46); reported from under it, as a report only. */
      readonly type: 'comment';
      readonly id: string;
      readonly postId: string;
      /** Whose comment it is. */
      readonly name: string;
    };

type Open = (subject: ReportSubject) => void;

const ReportContext = createContext<Open | null>(null);

/**
 * Lets the fan view offer «Melden» on the page's own host. Without it (the
 * preview in «Mein Bereich») nothing offers a report.
 */
export function Reporting({
  creatorId,
  csrfToken,
  signInUrl,
  children,
}: {
  creatorId: string;
  /** The signed-in visitor's token; reports need an account (F-49). */
  csrfToken: string | null;
  signInUrl: string;
  children: ReactNode;
}) {
  const [subject, setSubject] = useState<ReportSubject | null>(null);
  const open = useCallback<Open>((next) => setSubject(next), []);
  return (
    <ReportContext.Provider value={open}>
      {children}
      {subject !== null && (
        <ReportDialog
          // A new subject starts a new report.
          key={`${subject.type}:${subject.id}`}
          creatorId={creatorId}
          subject={subject}
          csrfToken={csrfToken}
          signInUrl={signInUrl}
          onClose={() => setSubject(null)}
        />
      )}
    </ReportContext.Provider>
  );
}

/** «Melden» for one thing on the page; nothing where reports are not offered. */
export function ReportButton({ subject, label }: { subject: ReportSubject; label?: string }) {
  const t = useTranslations('moderation');
  const open = useContext(ReportContext);
  if (open === null) return null;
  const text = label ?? t('report');
  return (
    <TextButton
      type="button"
      className={styles.reportButton}
      aria-label={
        label === undefined ? `${t(`title.${subject.type}`)}: ${subject.name}` : undefined
      }
      aria-haspopup="dialog"
      onClick={() => open(subject)}
    >
      {text}
    </TextButton>
  );
}

type Kind = ReportInput['kind'];

/**
 * «Was trifft zu?»: the reasons of the content policy (F-49, point 1). None
 * is chosen at first; a report needs one.
 */
export function ReportReasons({
  value,
  onChange,
  error,
}: {
  value: ReportReason | null;
  onChange: (reason: ReportReason) => void;
  error?: string | undefined;
}) {
  const t = useTranslations('moderation');
  return (
    <div>
      <ChipGroup<ReportReason | ''>
        legend={t('reasonLegend')}
        options={REPORT_REASONS.map((reason) => ({ value: reason, label: t(`reasons.${reason}`) }))}
        value={value ?? ''}
        onChange={(next) => {
          if (next !== '') onChange(next);
        }}
      />
      {error !== undefined && (
        <p className={styles.reportProblem} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface Fields {
  reason: ReportReason | null;
  description: string;
  rightsHolder: string;
  work: string;
}

type FieldErrors = Partial<Record<keyof Fields, string>>;

/** The field a problem of a report belongs to; null for one of the whole report. */
function fieldOf(code: string): keyof Fields | null {
  if (code === 'reason_missing') return 'reason';
  if (code.startsWith('description_')) return 'description';
  if (code.startsWith('rights_holder_')) return 'rightsHolder';
  if (code.startsWith('work_')) return 'work';
  return null;
}

const MODERATION_ERRORS = [
  'reason_missing',
  'description_missing',
  'description_too_long',
  'rights_holder_missing',
  'rights_holder_too_long',
  'work_missing',
  'work_too_long',
  'already_reported',
  'not_found',
  'rate_limited',
] as const;
type ModerationError = (typeof MODERATION_ERRORS)[number];

function isModerationError(code: string): code is ModerationError {
  return (MODERATION_ERRORS as readonly string[]).includes(code);
}

function ReportDialog({
  creatorId,
  subject,
  csrfToken,
  signInUrl,
  onClose,
}: {
  creatorId: string;
  subject: ReportSubject;
  csrfToken: string | null;
  signInUrl: string;
  onClose: () => void;
}) {
  const t = useTranslations('moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [kind, setKind] = useState<Kind>('report');
  // A comment is reported for its content; a claim of rights goes with the post.
  const kinds = subject.type !== 'comment';
  const [fields, setFields] = useState<Fields>({
    reason: null,
    description: '',
    rightsHolder: '',
    work: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const formId = useId();

  const text = (code: string) => (isModerationError(code) ? t(`errors.${code}`) : general(code));

  async function send(event: FormEvent) {
    event.preventDefault();
    if (csrfToken === null) return;
    const input: ReportInput =
      kind === 'report'
        ? { kind, reason: fields.reason, description: fields.description }
        : {
            kind,
            description: fields.description,
            rightsHolder: fields.rightsHolder,
            work: fields.work,
          };
    const found: FieldErrors = {};
    for (const code of reportProblems(input)) {
      const key = fieldOf(code);
      if (key !== null && found[key] === undefined) found[key] = text(code);
    }
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    const result =
      subject.type === 'comment'
        ? await callApi(
            `/v1/creators/${creatorId}/posts/${subject.postId}/comments/${subject.id}/report`,
            {
              method: 'POST',
              body: { reason: fields.reason, description: fields.description },
              csrfToken,
            },
          )
        : await callApi('/v1/reports', {
            method: 'POST',
            body: { ...input, target: { type: subject.type, creatorId, id: subject.id } },
            csrfToken,
          });
    setBusy(false);
    if (result.ok) {
      setSent(true);
      return;
    }
    const key = fieldOf(result.code);
    if (key === null) setProblem(text(result.code));
    else setErrors({ [key]: text(result.code) });
  }

  const field = (key: Exclude<keyof Fields, 'reason'>) => ({
    value: fields[key],
    error: errors[key],
    disabled: busy,
    required: true,
    onChange: (event: { target: { value: string } }) => {
      setFields((current) => ({ ...current, [key]: event.target.value }));
      setErrors(({ [key]: _gone, ...rest }) => rest);
    },
  });

  let body: ReactNode;
  let actions: ReactNode;
  if (sent) {
    body = (
      <p className={styles.reportDone} role="status">
        {t('sent')}
      </p>
    );
    actions = (
      <Button variant="black" onClick={onClose}>
        {common('close')}
      </Button>
    );
  } else if (csrfToken === null) {
    body = <p className={styles.reportText}>{t('signIn')}</p>;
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
  } else {
    body = (
      <form
        id={formId}
        className={styles.reportForm}
        noValidate
        onSubmit={(event) => void send(event)}
      >
        {kinds && (
          <ChipGroup<Kind>
            legend={t('kind')}
            options={[
              { value: 'report', label: t('kindReport') },
              { value: 'copyright', label: t('kindCopyright') },
            ]}
            value={kind}
            onChange={(next) => {
              setKind(next);
              setErrors({});
              setProblem(null);
            }}
          />
        )}
        {kind === 'report' && (
          <ReportReasons
            value={fields.reason}
            error={errors.reason}
            onChange={(reason) => {
              setFields((current) => ({ ...current, reason }));
              setErrors(({ reason: _gone, ...rest }) => rest);
            }}
          />
        )}
        <TextAreaField
          label={t('description')}
          hint={t('descriptionHint')}
          rows={4}
          maxLength={REPORT_TEXT_MAX_LENGTH}
          {...field('description')}
        />
        {kind === 'copyright' && (
          <>
            <TextField
              label={t('rightsHolder')}
              hint={t('rightsHolderHint')}
              autoComplete="name"
              maxLength={RIGHTS_HOLDER_MAX_LENGTH}
              {...field('rightsHolder')}
            />
            <TextField label={t('work')} maxLength={WORK_MAX_LENGTH} {...field('work')} />
          </>
        )}
        {problem !== null && (
          <p className={styles.reportProblem} role="alert">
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
        <Button type="submit" form={formId} variant="black" disabled={busy}>
          {t('send')}
        </Button>
      </>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(`title.${subject.type}`)}
      lede={t('lede')}
      closeLabel={common('close')}
      actions={actions}
    >
      <p className={styles.reportSubject}>{subject.name}</p>
      {body}
    </Dialog>
  );
}
