'use client';

import {
  FAQ_ANSWER_MAX_LENGTH,
  FAQ_MAX_ENTRIES,
  FAQ_QUESTION_MAX_LENGTH,
  faqEntryProblem,
  type FaqProblem,
} from '@aera/domain';
import { Button, Dialog, DialogSpacer, TextAreaField, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import type { FaqEntry } from './model';
import { DeleteZone } from './OfferDialogs';
import offerStyles from './OfferDialogs.module.css';

/**
 * A question of the FAQ with its answer (PRD S-3, F-05). The template has
 * no FAQ; the dialog is built from the parts of the tier and product
 * dialogs: two fields, «Frage speichern» and «Löschen» with its question.
 */
export function FaqDialog({
  entry,
  onSave,
  onDelete,
  onClosed,
}: {
  /** The question to change; null for a new one. */
  entry: FaqEntry | null;
  /** Null once saved, else the API's code. */
  onSave: (question: string, answer: string) => Promise<string | null>;
  onDelete: () => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('page.faq');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [open, setOpen] = useState(true);
  const [question, setQuestion] = useState(entry?.question ?? '');
  const [answer, setAnswer] = useState(entry?.answer ?? '');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const formId = useId();
  const first = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);

  // Once a save was tried, the errors follow what is typed.
  const fieldProblem = tried ? faqEntryProblem(question, answer) : null;
  const questionError = fieldProblem?.startsWith('question') ? fieldProblem : null;
  const answerError = fieldProblem?.startsWith('answer') ? fieldProblem : null;

  function finish(action: () => Promise<string | null>) {
    setBusy(true);
    setProblem(null);
    void action().then((code) => {
      setBusy(false);
      if (code === null) setOpen(false);
      else setProblem(code);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    const found = faqEntryProblem(question, answer);
    if (found !== null) {
      (found.startsWith('question') ? first : answerRef).current?.focus();
      return;
    }
    finish(() => onSave(question, answer));
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={entry === null ? t('newTitle') : t('editTitle')}
      closeLabel={common('close')}
      initialFocusRef={first}
      actions={
        <>
          <Button type="submit" form={formId} disabled={busy} aria-busy={busy || undefined}>
            {t('save')}
          </Button>
          {entry !== null && (
            <>
              <DialogSpacer />
              <DeleteZone onDelete={() => finish(onDelete)} />
            </>
          )}
        </>
      }
    >
      <form id={formId} className={offerStyles.form} onSubmit={submit} noValidate>
        <TextField
          ref={first}
          label={t('questionLabel')}
          placeholder={t('questionPlaceholder')}
          value={question}
          error={questionError === null ? undefined : errorText(questionError)}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <TextAreaField
          ref={answerRef}
          label={t('answerLabel')}
          value={answer}
          rows={5}
          error={answerError === null ? undefined : errorText(answerError)}
          onChange={(event) => setAnswer(event.target.value)}
        />
        {problem !== null && (
          <p className={offerStyles.error} role="alert">
            {problem === 'faq_full' ? t('full', { max: FAQ_MAX_ENTRIES }) : general(problem)}
          </p>
        )}
      </form>
    </Dialog>
  );

  function errorText(found: FaqProblem): string {
    switch (found) {
      case 'question_missing':
        return t('errors.questionMissing');
      case 'question_too_long':
        return t('errors.questionTooLong', { max: FAQ_QUESTION_MAX_LENGTH });
      case 'answer_missing':
        return t('errors.answerMissing');
      case 'answer_too_long':
        return t('errors.answerTooLong', { max: FAQ_ANSWER_MAX_LENGTH });
    }
  }
}
