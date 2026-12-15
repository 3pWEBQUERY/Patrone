'use client';

import { MEASUREMENT_CONSENT_VERSION } from '@aera/domain';
import { Card, SwitchList, SwitchRow, TextButton } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { RECOMMENDATION_API, RECOMMENDATION_SETTINGS_ID, type RecommendationView } from './model';
import styles from './RecommendationSetting.module.css';

/**
 * «Persönliche Empfehlung» under «Daten» (F-08, F-29; F-06: no template,
 * built like the other cards of the account). The switch is the consent to
 * the measurement; switched off, the server forgets what the feed learned.
 * «Verlauf löschen» forgets the opened profiles and categories and keeps the
 * consent. A consent to an older text covers less (since F-48 the channel
 * of a purchase too): it is offered for renewal.
 */
export function RecommendationSetting({
  csrfToken,
  initial,
}: {
  csrfToken: string;
  initial: RecommendationView;
}) {
  const t = useTranslations('fanArea.recommendation');
  const general = useGeneralError();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [version, setVersion] = useState(initial.version);
  const [switching, setSwitching] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function change(next: boolean) {
    if (switching) return;
    setSwitching(true);
    setEnabled(next);
    setNotice('');
    setProblem(null);
    const result = await callApi<RecommendationView>(RECOMMENDATION_API, {
      method: 'PUT',
      csrfToken,
      body: { enabled: next },
    });
    setSwitching(false);
    if (!result.ok) {
      setEnabled(!next);
      setProblem(general(result.code));
      return;
    }
    setEnabled(result.data.enabled);
    setVersion(result.data.version);
    setNotice(t(result.data.enabled ? 'on' : 'off'));
  }

  async function clear() {
    if (clearing) return;
    setClearing(true);
    setNotice('');
    setProblem(null);
    const result = await callApi<{ deleted: number }>(`${RECOMMENDATION_API}/history`, {
      method: 'DELETE',
      csrfToken,
    });
    setClearing(false);
    if (!result.ok) {
      setProblem(general(result.code));
      return;
    }
    setNotice(t('cleared', { count: result.data.deleted }));
  }

  return (
    <div className={styles.cards} id={RECOMMENDATION_SETTINGS_ID}>
      <Card title={t('title')} sub={t('sub')}>
        <SwitchList>
          <SwitchRow
            label={t('switch')}
            description={t('switchText')}
            data-recommendation="switch"
            checked={enabled}
            aria-busy={switching || undefined}
            onChange={(event) => void change(event.target.checked)}
          />
        </SwitchList>
        {enabled && version !== MEASUREMENT_CONSENT_VERSION && (
          <div className={styles.history} data-recommendation="renew">
            <div>
              <b>{t('renewTitle')}</b>
              <small>{t('renewText')}</small>
            </div>
            <TextButton disabled={switching} onClick={() => void change(true)}>
              {t('renew')}
            </TextButton>
          </div>
        )}
        {enabled && (
          <div className={styles.history}>
            <div>
              <b>{t('history')}</b>
              <small>{t('clearText')}</small>
            </div>
            <TextButton disabled={clearing} onClick={() => void clear()}>
              {t('clear')}
            </TextButton>
          </div>
        )}
        <p className={styles.notice} role="status">
          {notice}
        </p>
        {problem !== null && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
      </Card>
    </div>
  );
}
