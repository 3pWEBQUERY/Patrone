'use client';

import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  displayNameProblem,
  normalizeDisplayName,
} from '@aera/domain';
import { Button, Card, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import cards from '../discover/RecommendationSetting.module.css';
import styles from './DisplayNameSetting.module.css';

/**
 * «Anzeigename» under «Daten» (F-46; F-06: no template, built like the
 * other cards of the account): the name others see at the person's
 * comments, with every creator. It is asked for at the first comment and
 * changed here.
 */
export function DisplayNameSetting({
  csrfToken,
  initial,
}: {
  csrfToken: string;
  initial: string | null;
}) {
  const t = useTranslations('fanArea.displayName');
  const general = useGeneralError();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const limits = { min: DISPLAY_NAME_MIN_LENGTH, max: DISPLAY_NAME_MAX_LENGTH };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setNotice('');
    setProblem(null);
    const wrong = displayNameProblem(normalizeDisplayName(name));
    if (wrong !== null) {
      setError(t(`errors.${wrong}`, limits));
      field.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi<{ displayName: string | null }>('/v1/me/profile', {
      method: 'PUT',
      csrfToken,
      body: { displayName: name },
    });
    setBusy(false);
    if (!result.ok) {
      if (result.code === 'display_name_too_short') setError(t('errors.too_short', limits));
      else if (result.code === 'display_name_too_long') setError(t('errors.too_long', limits));
      else setProblem(general(result.code));
      return;
    }
    setName(result.data.displayName ?? '');
    setNotice(t('saved'));
  }

  return (
    <div className={cards.cards}>
      <Card title={t('title')} sub={t(initial === null ? 'subNone' : 'sub')}>
        <form className={styles.form} noValidate onSubmit={(event) => void save(event)}>
          <TextField
            ref={field}
            label={t('field')}
            hint={t('hint', limits)}
            autoComplete="nickname"
            maxLength={DISPLAY_NAME_MAX_LENGTH * 2}
            value={name}
            error={error ?? undefined}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
          <div className={styles.actions}>
            <Button type="submit" variant="black" size="small" loading={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
        <p className={cards.notice} role="status">
          {notice}
        </p>
        {problem !== null && (
          <p className={cards.problem} role="alert">
            {problem}
          </p>
        )}
      </Card>
    </div>
  );
}
