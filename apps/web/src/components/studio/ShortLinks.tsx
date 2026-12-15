'use client';

import { Button, Card, Dialog, Spinner, TextField, useToast } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { CopyKey } from '../page/CopyKey';
import { pageUrl } from '../page/host';
import { shortLinkUrl, type ShortLinkView, type ShortLinksView } from './income';
import { None, ReadTable } from './parts';
import styles from './Studio.module.css';

const unchanging = () => () => undefined;
const webOrigin = () => window.location.origin;
const noOrigin = () => null;

/**
 * «Kurzlinks» under «Auswertungen» (F-48): one link per channel, e.g.
 * «Instagram», whose clicks are counted and which names the channel of a
 * purchase. There even before the first payment: the links go out first.
 */
export function ShortLinksCard({
  creatorId,
  csrfToken,
  address,
  domain,
}: {
  creatorId: string;
  csrfToken: string;
  address: string;
  domain: string;
}) {
  const t = useTranslations('studio.shortLinks');
  const common = useTranslations('common');
  const studio = useTranslations('studio');
  const format = useFormatter();
  const toast = useToast();
  const general = useGeneralError();
  const nameId = useId();
  const base = `/v1/creators/${creatorId}/short-links`;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; view: ShortLinksView | null } | null>(
    null,
  );
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<ShortLinkView | null>(null);
  const [removing, setRemoving] = useState(false);
  // The studio lives on the web origin: its scheme and port are the page's too.
  const origin = useSyncExternalStore(unchanging, webOrigin, noOrigin);

  useEffect(() => {
    let current = true;
    void callApi<ShortLinksView>(base).then((answer) => {
      if (current) setResult({ attempt, view: answer.ok ? answer.data : null });
    });
    return () => {
      current = false;
    };
  }, [base, attempt]);

  const view = result?.attempt === attempt ? result.view : undefined;

  async function create(event: FormEvent) {
    event.preventDefault();
    if (saving || view == null) return;
    setSaving(true);
    const answer = await callApi<ShortLinkView>(base, {
      method: 'POST',
      body: { name },
      csrfToken,
    });
    setSaving(false);
    if (answer.ok) {
      setName('');
      setProblem(null);
      setResult({ attempt, view: { ...view, links: [answer.data, ...view.links] } });
      toast.show(t('created', { name: answer.data.name }));
      return;
    }
    if (answer.code === 'channel_name') setProblem(t('nameError'));
    else if (answer.code === 'short_links_full') setProblem(t('full', { max: view.max }));
    else setProblem(general(answer.code));
  }

  async function remove() {
    if (deleting === null || view == null || removing) return;
    setRemoving(true);
    const answer = await callApi(`${base}/${deleting.id}`, { method: 'DELETE', csrfToken });
    setRemoving(false);
    // Gone either way: a link already deleted elsewhere is gone too.
    if (answer.ok || answer.status === 404) {
      setResult({
        attempt,
        view: { ...view, links: view.links.filter((link) => link.id !== deleting.id) },
      });
      toast.show(t('deleted', { name: deleting.name }));
      setDeleting(null);
      return;
    }
    toast.show(general(answer.code));
  }

  const page = origin === null ? null : pageUrl(address, { domain, webOrigin: origin });

  return (
    <Card title={t('title')} sub={t('sub')}>
      {view === undefined ? (
        <Spinner label={t('title')} />
      ) : view === null ? (
        <p className={styles.none} role="alert">
          <b>{t('loadFailed')}</b>
          <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
            {studio('retry')}
          </Button>
        </p>
      ) : (
        <>
          <form
            className={styles.shortLinkForm}
            onSubmit={(event) => void create(event)}
            noValidate
          >
            <TextField
              id={nameId}
              label={t('name')}
              hint={t('nameHint')}
              error={problem ?? undefined}
              autoComplete="off"
              maxLength={80}
              value={name}
              data-short-link-name
              onChange={(event) => {
                setName(event.target.value);
                if (problem !== null) setProblem(null);
              }}
            />
            <Button type="submit" icon="plus" loading={saving}>
              {t('create')}
            </Button>
          </form>
          {view.links.length === 0 ? (
            <None title={t('none')}>{t('noneText')}</None>
          ) : (
            <ReadTable title={t('title')}>
              <table className={styles.grid} data-short-links>
                <thead>
                  <tr>
                    <th scope="col">{t('channel')}</th>
                    <th scope="col">{t('link')}</th>
                    <th scope="col" className={styles.num}>
                      {t('recentClicks')}
                    </th>
                    <th scope="col" className={styles.num}>
                      {t('clicks')}
                    </th>
                    <th scope="col" aria-label={t('actions')} />
                  </tr>
                </thead>
                <tbody>
                  {view.links.map((link) => (
                    <tr key={link.id} data-short-link={link.code}>
                      <td>{link.name}</td>
                      <td>
                        {page === null ? (
                          <code>{link.code}</code>
                        ) : (
                          <CopyKey
                            value={shortLinkUrl(page, link.code)}
                            label={t('copy')}
                            className={styles.shortLinkCopy}
                          />
                        )}
                      </td>
                      <td className={styles.num}>{format.number(link.recentClicks)}</td>
                      <td className={styles.num}>{format.number(link.clicks)}</td>
                      <td className={styles.num}>
                        <Button
                          variant="line"
                          size="small"
                          onClick={() => setDeleting(link)}
                          aria-label={t('deleteFor', { name: link.name })}
                        >
                          {t('delete')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ReadTable>
          )}
        </>
      )}
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t('deleteTitle', { name: deleting?.name ?? '' })}
        lede={t('deleteText')}
        closeLabel={common('close')}
        actions={
          <>
            <Button variant="line" onClick={() => setDeleting(null)}>
              {common('cancel')}
            </Button>
            <Button variant="black" loading={removing} onClick={() => void remove()}>
              {t('deleteConfirm')}
            </Button>
          </>
        }
      />
    </Card>
  );
}
