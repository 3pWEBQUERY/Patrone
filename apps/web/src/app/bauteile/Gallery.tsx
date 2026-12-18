'use client';

import {
  Badge,
  Bars,
  Button,
  ButtonLink,
  Card,
  ChipGroup,
  ColorSwatches,
  Dialog,
  Display,
  EmptyState,
  Icon,
  IconButton,
  iconNames,
  ProgressSegments,
  SaveStatus,
  SegmentedControl,
  Spinner,
  StatusDot,
  SwitchList,
  SwitchRow,
  TextAreaField,
  TextButton,
  TextField,
  ToastProvider,
  useToast,
  Wordmark,
  type SwatchColor,
} from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import styles from './Gallery.module.css';

// Section headings are German only: this page is a development tool.
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.sectionTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Specimen({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={[styles.specimen, wide && styles.wide].filter(Boolean).join(' ')}>
      <p className={styles.label}>{label}</p>
      <div className={styles.stage}>{children}</div>
    </div>
  );
}

const COLOR_KEYS = [
  ['#ffb38c', 'peach'],
  ['#2c46b8', 'cobalt'],
  ['#8fa36b', 'sage'],
  ['#6b4a7a', 'plum'],
  ['#c8553a', 'brick'],
  ['#242333', 'ink'],
] as const;

const STEP_IDS = ['name', 'types', 'areas', 'look', 'offer'] as const;
type StepId = (typeof STEP_IDS)[number];

type MemberFilter = 'all' | 'new' | 'past_due' | 'cancelled';
type OfferKind = 'tier' | 'tip';

function Buttons() {
  const t = useTranslations();
  return (
    <Section id="buttons" title="Schaltflächen">
      <div className={styles.grid}>
        <Specimen label="Schwarz · gross / mittel / klein">
          <Button size="large">{t('common.next')}</Button>
          <Button>{t('page.publish.confirm')}</Button>
          <Button size="small">{t('common.next')}</Button>
        </Specimen>
        <Specimen label="Pfirsich, Linie, Weiss">
          <Button variant="peach">{t('page.publish.confirm')}</Button>
          <Button variant="line" size="small" icon="plus">
            {t('page.empty.tiersAction')}
          </Button>
          <span className={styles.dark}>
            <Button variant="white">{t('common.next')}</Button>
          </span>
        </Specimen>
        <Specimen label="Lädt, gesperrt, breit">
          <Button loading>{t('page.publish.confirm')}</Button>
          <Button disabled>{t('common.next')}</Button>
          <Button wide variant="line">
            {t('common.back')}
          </Button>
        </Specimen>
        <Specimen label="Link, Textschaltfläche, Rund">
          <ButtonLink href="#buttons-title" variant="line" size="small">
            {t('common.back')}
          </ButtonLink>
          <TextButton>{t('page.publish.later')}</TextButton>
          <TextButton danger>{t('common.delete')}</TextButton>
          <IconButton icon="cross" label={t('common.close')} />
          <IconButton icon="cross" label={t('common.close')} bordered />
        </Specimen>
      </div>
    </Section>
  );
}

function Fields() {
  const t = useTranslations();
  const format = useFormatter();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('5');
  const [text, setText] = useState('');
  const suggestion = format.number(5, {
    style: 'currency',
    currency: 'CHF',
    minimumFractionDigits: 0,
  });
  return (
    <Section id="fields" title="Formularfelder">
      <div className={styles.grid}>
        <Specimen label="Mit Fehler">
          <TextField
            className={styles.full}
            size="large"
            label={t('onboarding.offer.tierName')}
            value={name}
            maxLength={40}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            error={name.trim() === '' ? t('onboarding.offer.tierNameMissing') : undefined}
          />
        </Specimen>
        <Specimen label="Geldbetrag mit Hinweis">
          <TextField
            className={styles.full}
            size="large"
            label={t('onboarding.offer.price')}
            prefix="CHF"
            inputMode="decimal"
            autoComplete="off"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            hint={t('onboarding.offer.priceHint', { price: suggestion })}
          />
        </Specimen>
        <Specimen label="Mehrzeilig" wide>
          <TextAreaField
            className={styles.full}
            label={t('onboarding.areas.postsName')}
            hint={t('onboarding.areas.postsText')}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </Specimen>
      </div>
    </Section>
  );
}

function Choices() {
  const t = useTranslations();
  const [filter, setFilter] = useState<MemberFilter>('all');
  const [kind, setKind] = useState<OfferKind>('tier');
  const [color, setColor] = useState('#ffb38c');
  const [areas, setAreas] = useState({ membership: true, tips: false });
  const colors: SwatchColor[] = COLOR_KEYS.map(([hex, key]) => ({
    hex,
    name: t(`onboarding.look.colors.${key}`),
  }));
  return (
    <Section id="choices" title="Schalter, Chips, Segmente, Farben">
      <div className={styles.grid}>
        <Specimen label="Schalter: an, aus, ab 18, kommt später" wide>
          <div className={styles.full}>
            <SwitchList>
              <SwitchRow
                label={t('onboarding.areas.membershipName')}
                description={t('onboarding.areas.membershipText')}
                checked={areas.membership}
                onChange={(event) => setAreas({ ...areas, membership: event.target.checked })}
              />
              <SwitchRow
                label={t('onboarding.areas.tipsName')}
                description={t('onboarding.areas.tipsText')}
                note={t('onboarding.areas.suggestedFor', { types: 'Streamer' })}
                checked={areas.tips}
                onChange={(event) => setAreas({ ...areas, tips: event.target.checked })}
              />
              <SwitchRow
                label={t('onboarding.areas.inboxName')}
                description={t('onboarding.areas.inboxText')}
                note={t('onboarding.areas.adultOnly')}
                noteTone="later"
                disabled
                checked={false}
                readOnly
              />
              <SwitchRow
                label={t('onboarding.areas.coursesName')}
                description={t('onboarding.areas.laterText', {
                  text: t('onboarding.areas.coursesText'),
                })}
                note={t('onboarding.areas.later')}
                noteTone="later"
                disabled
                checked={false}
                readOnly
              />
            </SwitchList>
          </div>
        </Specimen>
        <Specimen label="Chips">
          <ChipGroup
            legend="Filter"
            hideLegend
            options={[
              { value: 'all', label: t('studio.members.filterAll', { count: 0 }) },
              { value: 'new', label: t('studio.members.filterNew', { count: 0 }) },
              { value: 'past_due', label: t('studio.members.filterPastDue', { count: 0 }) },
              { value: 'cancelled', label: t('studio.members.filterCancelled', { count: 0 }) },
            ]}
            value={filter}
            onChange={setFilter}
          />
        </Specimen>
        <Specimen label="Segmente">
          <div className={styles.full}>
            <SegmentedControl
              legend={t('onboarding.offer.kindLegend')}
              options={[
                { value: 'tier', label: t('onboarding.offer.kindTier') },
                { value: 'tip', label: t('onboarding.offer.kindTip') },
              ]}
              value={kind}
              onChange={setKind}
            />
          </div>
        </Specimen>
        <Specimen label="Farbfelder mit eigener Farbe">
          <ColorSwatches
            legend={t('onboarding.look.colorLegend')}
            colors={colors}
            value={color}
            onChange={setColor}
            customLabel={t('onboarding.look.customColor')}
            describeCustom={(hex) =>
              t('onboarding.look.customColorName', { hex: hex.toUpperCase() })
            }
          />
        </Specimen>
      </div>
    </Section>
  );
}

function Surfaces() {
  const t = useTranslations();
  return (
    <Section id="surfaces" title="Karte, Badge, Status, Leerzustand">
      <div className={styles.grid}>
        <Specimen label="Karte (Studio)" wide>
          <div className={styles.studioBackground}>
            <Card
              title={t('onboarding.areas.membershipName')}
              sub={t('onboarding.areas.membershipText')}
              action={
                <Button variant="line" size="small" icon="plus">
                  {t('page.empty.tiersAction')}
                </Button>
              }
            >
              <EmptyState
                title={t('page.empty.tiersTitle')}
                action={
                  <Button variant="line" size="small" icon="plus">
                    {t('page.empty.tiersAction')}
                  </Button>
                }
              >
                {t('page.empty.tiersText')}
              </EmptyState>
            </Card>
          </div>
        </Specimen>
        <Specimen label="Badges">
          <Badge>{t('page.status.live')}</Badge>
          <Badge tone="draft">{t('page.status.draft')}</Badge>
          <Badge tone="live">{t('studio.members.statusActive')}</Badge>
          <Badge tone="warn">{t('studio.members.statusPastDue')}</Badge>
          <Badge tone="off">{t('studio.members.statusCancelled')}</Badge>
          <Badge tone="draft" icon="lock">
            {t('page.status.draft')}
          </Badge>
        </Specimen>
        <Specimen label="Seitenstatus">
          <StatusDot live={false}>{t('page.status.draft')}</StatusDot>
          <StatusDot live>{t('page.status.live')}</StatusDot>
        </Specimen>
        <Specimen label="Leerzustände" wide>
          <div className={styles.rows}>
            <EmptyState
              title={t('page.empty.postsTitle')}
              action={
                <Button variant="line" size="small" icon="plus">
                  {t('page.empty.postsAction')}
                </Button>
              }
            >
              {t('page.empty.postsText')}
            </EmptyState>
            <EmptyState
              title={t('page.empty.productsTitle')}
              action={
                <Button variant="line" size="small" icon="plus">
                  {t('page.empty.productsAction')}
                </Button>
              }
            >
              {t('page.empty.productsText')}
            </EmptyState>
          </div>
        </Specimen>
      </div>
    </Section>
  );
}

function Overlays({ address }: { address: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [published, setPublished] = useState(false);
  const [deleted, setDeleted] = useState(0);
  const confirmRef = useRef<HTMLButtonElement>(null);
  return (
    <Section id="overlays" title="Dialog und Toast">
      <div className={styles.grid}>
        <Specimen label="Dialog">
          <Button onClick={() => setOpen(true)}>{t('page.publish.confirm')}</Button>
          <StatusDot live={published}>
            {published ? t('page.status.live') : t('page.status.draft')}
          </StatusDot>
          <Dialog
            open={open}
            onClose={() => setOpen(false)}
            title={t('page.publish.title')}
            lede={t.rich('page.publish.lede', { address, b: (chunks) => <b>{chunks}</b> })}
            closeLabel={t('common.close')}
            initialFocusRef={confirmRef}
            actions={
              <>
                <Button
                  ref={confirmRef}
                  onClick={() => {
                    setPublished(true);
                    setOpen(false);
                    toast.show(t('page.publish.done'));
                  }}
                >
                  {t('page.publish.confirm')}
                </Button>
                <TextButton onClick={() => setOpen(false)}>{t('page.publish.later')}</TextButton>
              </>
            }
          >
            <ul className={styles.plain}>
              <li>
                <Icon name="tick" size={16} />
                <span>{t('page.publish.offlineAnytime')}</span>
              </li>
            </ul>
          </Dialog>
        </Specimen>
        <Specimen label="Toast, mit Rückgängig">
          <Button variant="line" size="small" onClick={() => toast.show(t('offers.tierSaved'))}>
            {t('offers.tierSaved')}
          </Button>
          <TextButton
            danger
            onClick={() => {
              setDeleted((count) => count + 1);
              toast.show(t('page.postDeleted'), { undo: () => setDeleted((count) => count - 1) });
            }}
          >
            {t('common.delete')}
          </TextButton>
          <span className={styles.counter} aria-live="off">
            {deleted}
          </span>
        </Specimen>
      </div>
    </Section>
  );
}

function Progress() {
  const t = useTranslations();
  const saveLabels = {
    saving: t('common.saving'),
    saved: t('common.saved'),
    error: t('common.saveRetrying'),
    failed: t('common.saveFailed'),
  };
  const [current, setCurrent] = useState(1);
  const reached = 3;
  const steps = STEP_IDS.map((id) => ({ id, label: t(`onboarding.steps.${id}`) }));
  return (
    <Section id="progress" title="Fortschritt, Speichern, Laden">
      <div className={styles.grid}>
        <Specimen label="Fortschrittssegmente (erreicht bis Schritt 4)" wide>
          <div className={styles.full}>
            <ProgressSegments<StepId>
              navLabel={t('onboarding.progress.nav')}
              steps={steps}
              current={current}
              reached={reached}
              statusText={t('onboarding.progress.stepOf', {
                step: current + 1,
                total: steps.length,
              })}
              nameText={steps[current]?.label}
              describe={(step, index, state) =>
                t('onboarding.progress.segment', { step: index + 1, label: step.label, state })
              }
              onSelect={(id) => setCurrent(STEP_IDS.indexOf(id))}
            />
          </div>
        </Specimen>
        <Specimen label="Gespeichert">
          <SaveStatus state="saved" labels={saveLabels} />
        </Specimen>
        <Specimen label="Speichert, versucht es erneut, fehlgeschlagen (F-32)">
          <SaveStatus state="saving" labels={saveLabels} />
          <SaveStatus state="error" labels={saveLabels} />
          <SaveStatus
            state="failed"
            labels={saveLabels}
            retry={{ label: t('common.saveRetry'), onClick: () => undefined }}
          />
        </Specimen>
        <Specimen label="Ladezustand">
          <Spinner />
          <Button loading>{t('common.next')}</Button>
        </Specimen>
      </div>
    </Section>
  );
}

function Brand() {
  const t = useTranslations();
  return (
    <Section id="brand" title="Wortmarke, Titel, Symbole">
      <div className={styles.grid}>
        <Specimen label="Wortmarke 26 px und 40 px, Balken mit Puls">
          <Wordmark size={26} />
          <Wordmark size={40} />
          <span className={styles.big}>
            <Bars beat />
          </span>
        </Specimen>
        <Specimen label="Titel mit zweiter Zeile" wide>
          <Display as="p" second={t('onboarding.start.titleSecond')}>
            {t('onboarding.start.title')}
          </Display>
        </Specimen>
        <Specimen label={`Symbole (${iconNames.length})`} wide>
          <ul className={styles.icons}>
            {iconNames.map((name) => (
              <li key={name}>
                <Icon name={name} />
                <span>{name}</span>
              </li>
            ))}
          </ul>
        </Specimen>
      </div>
    </Section>
  );
}

export function Gallery({ address }: { address: string }) {
  const t = useTranslations('common');
  return (
    <ToastProvider undoLabel={t('undo')} undoneMessage={t('undone')}>
      <Brand />
      <Buttons />
      <Fields />
      <Choices />
      <Surfaces />
      <Overlays address={address} />
      <Progress />
    </ToastProvider>
  );
}
