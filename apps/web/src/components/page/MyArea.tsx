'use client';

import {
  FIXED_SECTION,
  moveSection,
  PAGE_ABOUT_MAX_LENGTH,
  PAGE_COLORS,
  PAGE_NAME_MAX_LENGTH,
  PAGE_NAME_MIN_LENGTH,
  PAGE_TAGLINE_MAX_LENGTH,
  presetColor,
  TIP_SETS,
  withoutSection,
  withSection,
  type PageSection,
  type TipSetId,
} from '@aera/domain';
import { Button, EmptyState, Icon, IconButton, Spinner, ToastProvider, useToast } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { callApi, type ApiResult } from '../../auth/api';
import { priceText as plainAmount, type MediaRef, type MediaStatus } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import { PICTURE_TYPES, type PicturePurpose } from '../onboarding/upload';
import { CreatorBar, type Mode } from './CreatorBar';
import {
  accentStyle,
  Avatar,
  Calls,
  Cover,
  FanPage,
  priceText,
  Tabs,
  TierAmount,
  TypesLine,
} from './FanPage';
import {
  absentSections,
  clip,
  editorCalls,
  lengthOf,
  oneLine,
  pageHost,
  sectionAnchor,
  type PageEditorView,
  type PublicPageView,
} from './model';
import { usePagePictures, usePictureProblem } from './usePagePictures';
import page from './Page.module.css';
import styles from './MyArea.module.css';

/** «Gespeichert» stays this long, as in the template. */
const SAVED_VISIBLE_MS = 2200;
/** Typing is saved once it rests this long (template: saveSoon). */
const TEXT_SAVE_DELAY_MS = 300;

type TextField = 'name' | 'tagline' | 'about';
type PageChange = Partial<{
  name: string;
  tagline: string;
  about: string;
  accentColor: string;
  avatarId: string | null;
  coverId: string | null;
}>;

export interface MyAreaProps {
  initial: PageEditorView;
  csrfToken: string;
}

/**
 * «Mein Bereich» (PRD MB-1 to MB-4, MB-7, S-1, S-3, S-4 colour): the page in
 * edit mode, exactly as fans will see it, and the same page as a fan sees it.
 */
export function MyArea(props: MyAreaProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Editor {...props} />
    </ToastProvider>
  );
}

function Editor({ initial, csrfToken }: MyAreaProps) {
  const t = useTranslations('page');
  const toast = useToast();
  const general = useGeneralError();
  const [view, setView] = useState(initial);
  const [about, setAbout] = useState(initial.about);
  const [mode, setMode] = useState<Mode>('page');
  const [fan, setFan] = useState<PublicPageView | null>(null);
  const [loadingFan, setLoadingFan] = useState(false);
  const [saved, setSaved] = useState(false);
  const { creatorId } = view;
  const base = `/v1/creators/${creatorId}/page`;

  useEffect(() => {
    document.title = t('metaTitle', { name: view.name });
  }, [t, view.name]);

  // ── Saving: one request after the other, in the order of the changes ──
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(savedTimer.current), []);

  const send = useCallback(
    (path: string, method: 'PATCH' | 'PUT', body: object): Promise<ApiResult<PageEditorView>> => {
      const job = () => callApi<PageEditorView>(path, { method, body, csrfToken });
      const run = queue.current.then(job);
      queue.current = run;
      return run.then((result) => {
        if (result.ok) {
          setSaved(true);
          clearTimeout(savedTimer.current);
          savedTimer.current = setTimeout(() => setSaved(false), SAVED_VISIBLE_MS);
        } else {
          toast.show(general(result.code));
        }
        return result;
      });
    },
    [csrfToken, general, toast],
  );

  /** Saves page fields; the texts being typed stay as they are on screen. */
  const patch = useCallback(
    async (change: PageChange): Promise<boolean> => {
      const result = await send(base, 'PATCH', change);
      if (result.ok) {
        const server = result.data;
        setView((current) => ({
          ...current,
          accentColor: server.accentColor,
          avatar: server.avatar,
          cover: server.cover,
        }));
      }
      return result.ok;
    },
    [base, send],
  );

  // Texts are saved once typing rests, and at once when the field is left.
  const pendingText = useRef<Partial<Record<TextField, string>>>({});
  const textTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flushText = useCallback(() => {
    clearTimeout(textTimer.current);
    const change = pendingText.current;
    pendingText.current = {};
    if (Object.keys(change).length > 0) void patch(change);
  }, [patch]);
  const saveText = useCallback(
    (field: TextField, value: string) => {
      pendingText.current = { ...pendingText.current, [field]: value };
      clearTimeout(textTimer.current);
      textTimer.current = setTimeout(flushText, TEXT_SAVE_DELAY_MS);
    },
    [flushText],
  );
  useEffect(() => () => clearTimeout(textTimer.current), []);

  // ── Modes ──────────────────────────────────────────────────────────
  const area = useRef<HTMLDivElement>(null);
  const fanbar = useRef<HTMLDivElement>(null);

  async function changeMode(next: Mode) {
    if (next === mode || loadingFan) return;
    if (next === 'page') {
      setMode('page');
      window.scrollTo(0, 0);
      toast.announce(t('modePageAnnounce'));
      return;
    }
    // Fans see what the server hands out, after every change is saved.
    flushText();
    setLoadingFan(true);
    await queue.current;
    const result = await callApi<PublicPageView>(`/v1/pages/${view.address}`);
    setLoadingFan(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    setFan(result.data);
    setMode('fan');
    window.scrollTo(0, 0);
    toast.announce(t('modeFanAnnounce'));
  }

  useLayoutEffect(() => {
    if (mode !== 'fan' || fanbar.current === null) return;
    area.current?.style.setProperty('--fanbar-h', `${fanbar.current.offsetHeight}px`);
  }, [mode]);

  // ── Pictures and colour ─────────────────────────────────────────────
  const problemText = usePictureProblem(view.settings.pictureMaxBytes);
  const attach = useCallback(
    (purpose: PicturePurpose, media: MediaRef | null) => {
      setView((current) => ({ ...current, [purpose]: media }));
      return patch(
        purpose === 'avatar' ? { avatarId: media?.id ?? null } : { coverId: media?.id ?? null },
      );
    },
    [patch],
  );
  const checked = useCallback((purpose: PicturePurpose, id: string, status: MediaStatus) => {
    setView((current) => {
      const picture = current[purpose];
      return picture?.id === id ? { ...current, [purpose]: { id, status } } : current;
    });
  }, []);
  const onPictureSaved = useCallback(
    (purpose: PicturePurpose) => toast.show(t(purpose === 'avatar' ? 'avatarSaved' : 'coverSaved')),
    [t, toast],
  );
  const onPictureProblem = useCallback(
    (problem: Parameters<typeof problemText>[0]) => toast.show(problemText(problem)),
    [problemText, toast],
  );
  const pictures = usePagePictures({
    creatorId,
    saved: { avatar: view.avatar, cover: view.cover },
    maxBytes: view.settings.pictureMaxBytes,
    csrfToken,
    attach,
    checked,
    onSaved: onPictureSaved,
    onProblem: onPictureProblem,
  });

  function chooseColor(hex: string) {
    setView((current) => ({ ...current, accentColor: hex }));
    void patch({ accentColor: hex });
  }

  // ── Sections (MB-2) ─────────────────────────────────────────────────
  const [flash, setFlash] = useState<PageSection | null>(null);
  /** Where the focus goes after the next render: the first of these that exists. */
  const focusNext = useRef<readonly string[]>([]);
  useEffect(() => {
    const selectors = focusNext.current;
    if (selectors.length === 0) return;
    focusNext.current = [];
    for (const selector of selectors) {
      const target = document.querySelector<HTMLElement>(selector);
      if (target === null) continue;
      target.focus({ preventScroll: true });
      return;
    }
  });
  const flip = useFlip(view.sections);

  /** Puts the sections in this order; undoes it on screen if that fails. */
  async function arrange(next: readonly PageSection[]): Promise<boolean> {
    const before = view.sections;
    flip.capture();
    setView((current) => ({ ...current, sections: next }));
    const result = await send(`${base}/sections`, 'PUT', { sections: next });
    setView((current) => ({ ...current, sections: result.ok ? result.data.sections : before }));
    return result.ok;
  }

  const sectionName = (section: PageSection) => t(`sections.${section}`);

  function move(section: PageSection, delta: -1 | 1) {
    const next = moveSection(view.sections, section, delta);
    const position = next.indexOf(section);
    // The same button keeps the focus, or the other one at the end of the list.
    const again = delta === -1 ? position > 0 : position < next.length - 1;
    focusNext.current = [`[data-move="${again ? delta : -delta}"][data-sec="${section}"]`];
    void arrange(next);
    toast.announce(
      t('moved', { name: sectionName(section), position: position + 1, count: next.length }),
    );
  }

  function hide(section: PageSection) {
    const index = view.sections.indexOf(section);
    const next = withoutSection(view.sections, section);
    focusNext.current = ['[data-add]:not([disabled])', '[data-name]'];
    void arrange(next).then((ok) => {
      if (!ok) return;
      toast.show(t('hidden', { name: sectionName(section) }), {
        undo: () => void arrange(withSection(next, section, index)),
      });
    });
  }

  function add(section: PageSection) {
    void arrange(withSection(view.sections, section)).then((ok) => {
      if (!ok) return;
      setFlash(section);
      const node = document.getElementById(sectionAnchor(section));
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      node?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    });
  }

  function chooseTipSet(id: TipSetId) {
    const before = view.tips;
    const set = TIP_SETS.find((entry) => entry.id === id);
    if (set === undefined) return;
    setView((current) => ({
      ...current,
      tips: { ...current.tips, amounts: set.amounts, tipSet: id },
    }));
    void send(`${base}/tips`, 'PUT', { tipSet: id }).then((result) => {
      setView((current) => ({ ...current, tips: result.ok ? result.data.tips : before }));
    });
  }

  // ── View ────────────────────────────────────────────────────────────
  const host = pageHost(view.address, view.settings.domain);
  const sheetBar = (hint: boolean) => (
    <div className={page.sheetBar}>
      <p className={page.address}>
        <Icon name="lock" />
        <span>{host}</span>
      </p>
      {hint && <p className={page.hint}>{t('sheetHint')}</p>}
    </div>
  );

  return (
    <div className={styles.area} data-mode={mode} ref={area} style={accentStyle(view.accentColor)}>
      {/* The switch moves at once; the sheet follows when the fan view has arrived. */}
      <CreatorBar
        mode={loadingFan ? 'fan' : mode}
        onMode={(next) => void changeMode(next)}
        saved={saved}
      />
      {mode === 'fan' && (
        <div className={styles.fanbar} ref={fanbar}>
          <span>{t('fanbar')}</span>
        </div>
      )}
      <main id="main">
        <div className={styles.work} aria-busy={loadingFan || undefined}>
          {mode === 'fan' && fan !== null ? (
            <FanPage page={fan} top={sheetBar(false)} />
          ) : (
            <article className={page.sheet} aria-label={t('sheetLabel')}>
              {sheetBar(true)}
              <Cover source={pictures.shown.cover}>
                <div className={styles.coverTools}>
                  <Palette value={view.accentColor} onChange={chooseColor} />
                  <PictureInput
                    purpose="cover"
                    busy={pictures.busy.cover}
                    present={view.cover !== null}
                    onFile={(file) => pictures.choose('cover', file)}
                  />
                </div>
              </Cover>
              <div className={page.head}>
                <Avatar name={view.name} src={pictures.shown.avatar?.src ?? null}>
                  <PictureInput
                    purpose="avatar"
                    busy={pictures.busy.avatar}
                    present={view.avatar !== null}
                    onFile={(file) => pictures.choose('avatar', file)}
                  />
                </Avatar>
                <EditableLine
                  as="h1"
                  className={page.name}
                  label={t('nameLabel')}
                  value={view.name}
                  max={PAGE_NAME_MAX_LENGTH}
                  min={PAGE_NAME_MIN_LENGTH}
                  dataName
                  onChange={(value) => {
                    setView((current) => ({ ...current, name: value }));
                    saveText('name', value);
                  }}
                  onCommit={flushText}
                  onTooShort={() => toast.show(t('nameTooShort', { min: PAGE_NAME_MIN_LENGTH }))}
                />
                <TypesLine types={view.types} />
                <EditableLine
                  as="p"
                  className={page.tagline}
                  label={t('taglineLabel')}
                  placeholder={t('taglinePlaceholder')}
                  value={view.tagline}
                  max={PAGE_TAGLINE_MAX_LENGTH}
                  onChange={(value) => {
                    setView((current) => ({ ...current, tagline: value }));
                    saveText('tagline', value);
                  }}
                  onCommit={flushText}
                />
                <Calls calls={editorCalls(view)} />
              </div>
              <Tabs sections={view.sections} />
              {view.sections.map((section, index) => (
                <section
                  key={section}
                  className={[page.sec, flash === section && styles.flash]
                    .filter(Boolean)
                    .join(' ')}
                  id={sectionAnchor(section)}
                  data-section={section}
                  aria-labelledby={`${sectionAnchor(section)}-h`}
                  onAnimationEnd={() => setFlash(null)}
                >
                  <div className={page.secHead}>
                    <h2 id={`${sectionAnchor(section)}-h`}>{sectionName(section)}</h2>
                    <div className={styles.secTools}>
                      <IconButton
                        icon="up"
                        label={t('moveUp', { name: sectionName(section) })}
                        data-move="-1"
                        data-sec={section}
                        disabled={index === 0}
                        onClick={() => move(section, -1)}
                      />
                      <IconButton
                        icon="down"
                        label={t('moveDown', { name: sectionName(section) })}
                        data-move="1"
                        data-sec={section}
                        disabled={index === view.sections.length - 1}
                        onClick={() => move(section, 1)}
                      />
                      {section !== FIXED_SECTION && (
                        <IconButton
                          icon="cross"
                          label={t('hide', { name: sectionName(section) })}
                          onClick={() => hide(section)}
                        />
                      )}
                    </div>
                  </div>
                  <SectionBody
                    section={section}
                    view={view}
                    about={about}
                    onAbout={(value) => {
                      setAbout(value);
                      saveText('about', value);
                    }}
                    onAboutLeave={flushText}
                    onTipSet={chooseTipSet}
                  />
                </section>
              ))}
              <AddSections shown={view.sections} onAdd={add} />
            </article>
          )}
        </div>
      </main>
    </div>
  );
}

// ── Sections in edit mode ───────────────────────────────────────────────

function SectionBody({
  section,
  view,
  about,
  onAbout,
  onAboutLeave,
  onTipSet,
}: {
  section: PageSection;
  view: PageEditorView;
  about: string;
  onAbout: (value: string) => void;
  onAboutLeave: () => void;
  onTipSet: (id: TipSetId) => void;
}) {
  const t = useTranslations('page');
  const locale = useLocale();
  switch (section) {
    case 'about':
      return (
        <AboutField
          value={about}
          onChange={onAbout}
          onLeave={onAboutLeave}
          label={t('sections.about')}
        />
      );
    case 'membership':
      if (view.tiers.length === 0) {
        return (
          <EmptyState
            title={t('empty.tiersTitle')}
            action={<Later icon="plus">{t('empty.tiersAction')}</Later>}
          >
            {t('empty.tiersText')}
          </EmptyState>
        );
      }
      return (
        <div className={page.tiers}>
          {view.tiers.map((tier) => (
            <div key={tier.id} className={page.tier}>
              <h3>{tier.name}</h3>
              {tier.price !== null && <TierAmount price={tier.price} />}
              <p className={page.todo}>{t('noBenefits')}</p>
              <Later icon="pen">{t('editTier')}</Later>
            </div>
          ))}
          {/* Tiers are created and edited with BAUPLAN section 7. */}
          <button className={page.tierAdd} type="button" disabled>
            <span>
              <Icon name="plus" />
            </span>
            {t('addTier')}
          </button>
        </div>
      );
    case 'posts':
      return (
        <EmptyState
          title={t('empty.postsTitle')}
          action={<Later icon="plus">{t('empty.postsAction')}</Later>}
        >
          {t('empty.postsText')}
        </EmptyState>
      );
    case 'shop':
      return (
        <EmptyState
          title={t('empty.productsTitle')}
          action={<Later icon="plus">{t('empty.productsAction')}</Later>}
        >
          {t('empty.productsText')}
        </EmptyState>
      );
    case 'tips':
      return (
        <>
          <div className={page.tipRow}>
            {view.tips.amounts.map((amount) => (
              <span key={amount}>
                {priceText({ amount, currency: view.tips.currency }, locale)}
              </span>
            ))}
            <span>{t('ownAmount')}</span>
          </div>
          <fieldset className={styles.tipSets}>
            <legend className="sr-only">{t('tipSetsLegend')}</legend>
            <span aria-hidden="true">{t('tipSetsLabel')}</span>
            {TIP_SETS.map((set) => (
              <label key={set.id}>
                <input
                  type="radio"
                  name="tip-set"
                  value={set.id}
                  checked={view.tips.tipSet === set.id}
                  onChange={() => onTipSet(set.id)}
                />
                <span>{set.amounts.map(plainAmount).join(', ')}</span>
              </label>
            ))}
          </fieldset>
        </>
      );
    case 'courses':
    case 'forum':
      // Neither can be put on the page before its stage (F-03); the API refuses them.
      return null;
  }
}

/** A button whose feature comes with a later section of the build plan. */
function Later({ icon, children }: { icon: 'plus' | 'pen'; children: ReactNode }) {
  return (
    <Button variant="line" size="small" icon={icon} disabled>
      {children}
    </Button>
  );
}

function AddSections({
  shown,
  onAdd,
}: {
  shown: readonly PageSection[];
  onAdd: (section: PageSection) => void;
}) {
  const t = useTranslations('page');
  const absent = absentSections(shown);
  if (absent.length === 0) return null;
  return (
    <div className={styles.addSection}>
      <span>{t('addSection')}</span>
      {absent.map((section) => {
        const later = section === 'courses' || section === 'forum';
        return (
          <button
            key={section}
            type="button"
            data-add={section}
            disabled={later}
            onClick={() => onAdd(section)}
          >
            <Icon name="plus" />
            {t(`sections.${section}`)}
            {later && <span className={styles.soon}>{t('later')}</span>}
          </button>
        );
      })}
    </div>
  );
}

function AboutField({
  value,
  label,
  onChange,
  onLeave,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onLeave: () => void;
}) {
  const t = useTranslations('page');
  const field = useRef<HTMLTextAreaElement>(null);
  // The field grows with its text (template: growAbout).
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={field}
      className={styles.about}
      rows={2}
      aria-label={label}
      placeholder={t('aboutPlaceholder')}
      value={value}
      onChange={(event) => onChange(clip(event.target.value, PAGE_ABOUT_MAX_LENGTH))}
      onBlur={onLeave}
    />
  );
}

// ── Head ────────────────────────────────────────────────────────────────

/**
 * A line of text edited where it stands (template: makeEditable): Enter
 * keeps it, Escape goes back to what it was, pasted text becomes one line.
 */
function EditableLine({
  as: Tag,
  className,
  label,
  placeholder,
  value,
  max,
  min,
  dataName = false,
  onChange,
  onCommit,
  onTooShort,
}: {
  as: 'h1' | 'p';
  className: string | undefined;
  label: string;
  placeholder?: string;
  value: string;
  max: number;
  min?: number;
  dataName?: boolean;
  onChange: (value: string) => void;
  onCommit: () => void;
  onTooShort?: () => void;
}) {
  const element = useRef<HTMLHeadingElement & HTMLParagraphElement>(null);
  const before = useRef(value);

  // What is shown follows the page, except while it is being typed.
  useLayoutEffect(() => {
    const node = element.current;
    if (node !== null && document.activeElement !== node && node.textContent !== value) {
      node.textContent = value;
    }
  }, [value]);

  const read = () => oneLine(element.current?.textContent ?? '');
  const long = (text: string) => min === undefined || lengthOf(text) >= min;

  function onInput() {
    const node = element.current;
    if (node === null) return;
    const text = node.textContent ?? '';
    if (lengthOf(text) > max) {
      node.textContent = clip(text, max);
      const range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    // An empty line shows its placeholder again.
    if (node.textContent?.trim() === '' && node.innerHTML !== '') node.innerHTML = '';
    const next = read();
    if (long(next)) onChange(next);
  }

  function onPaste(event: ClipboardEvent<HTMLElement>) {
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain').replace(/\s+/g, ' ');
    const selection = window.getSelection();
    if (selection === null || selection.rangeCount === 0) return;
    selection.deleteFromDocument();
    selection.getRangeAt(0).insertNode(document.createTextNode(text));
    selection.collapseToEnd();
    onInput();
  }

  return (
    <Tag
      ref={element}
      className={[className, styles.editable].filter(Boolean).join(' ')}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={label}
      spellCheck={false}
      data-placeholder={placeholder}
      data-name={dataName || undefined}
      tabIndex={0}
      onFocus={() => {
        before.current = value;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === 'Escape') {
          event.currentTarget.textContent = before.current;
          event.currentTarget.blur();
        }
      }}
      onInput={onInput}
      onPaste={onPaste}
      onBlur={(event) => {
        const next = read();
        if (long(next)) {
          onChange(next);
          event.currentTarget.textContent = next;
        } else {
          onChange(before.current);
          event.currentTarget.textContent = before.current;
          onTooShort?.();
        }
        onCommit();
      }}
    />
  );
}

function Palette({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const t = useTranslations('page');
  const colors = useTranslations('onboarding.look');
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const preset = presetColor(value);
  const name = preset
    ? colors(`colors.${preset.id}`)
    : colors('customColorName', { hex: value.toUpperCase() });

  useEffect(() => {
    if (!open) return;
    const inputs = anchor.current;
    (
      inputs?.querySelector<HTMLInputElement>('input:checked') ?? inputs?.querySelector('input')
    )?.focus();
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Node) || !anchor.current?.contains(event.target))
        setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={styles.popAnchor} ref={anchor}>
      <button
        ref={button}
        className={styles.chip}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={t('colorButton', { name })}
        onClick={() => setOpen((current) => !current)}
      >
        <i className={styles.dot} aria-hidden="true" />
        <span className={styles.chipText}>{t('color')}</span>
      </button>
      <fieldset className={styles.palette} hidden={!open}>
        <legend className="sr-only">{t('colorLegend')}</legend>
        {PAGE_COLORS.map((color) => (
          <label
            key={color.id}
            className={styles.swatch}
            style={{ '--c': color.hex } as CSSProperties}
          >
            <input
              type="radio"
              name="color"
              value={color.hex}
              aria-label={colors(`colors.${color.id}`)}
              checked={color.hex === value.toLowerCase()}
              onChange={() => onChange(color.hex)}
            />
            <i />
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function PictureInput({
  purpose,
  busy,
  present,
  onFile,
}: {
  purpose: PicturePurpose;
  busy: boolean;
  present: boolean;
  onFile: (file: File) => void;
}) {
  const t = useTranslations('page');
  const look = useTranslations('onboarding.look');
  const label =
    purpose === 'avatar' ? t('avatarUpload') : present ? t('coverChange') : t('coverUpload');
  return (
    <label
      className={purpose === 'avatar' ? styles.camera : styles.chip}
      aria-busy={busy || undefined}
    >
      <input
        className="sr-only"
        type="file"
        accept={PICTURE_TYPES.join(',')}
        aria-label={busy ? look('uploading') : label}
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file !== undefined) onFile(file);
        }}
      />
      {busy ? <Spinner /> : <Icon name="camera" />}
      {purpose === 'cover' && (
        <span className={styles.chipText} aria-hidden="true">
          {busy ? look('uploading') : label}
        </span>
      )}
    </label>
  );
}

/**
 * Sections glide to their new place when the order changes (template:
 * renderSections with animate); not with reduced motion. capture() notes
 * where they stand just before a change.
 */
function useFlip(order: readonly PageSection[]): { capture: () => void } {
  const tops = useRef<Map<string, number> | null>(null);
  const key = order.join(',');
  const measure = () =>
    new Map(
      [...document.querySelectorAll<HTMLElement>('[data-section]')].map((node) => [
        node.dataset.section ?? '',
        node.getBoundingClientRect().top + window.scrollY,
      ]),
    );
  useLayoutEffect(() => {
    const before = tops.current;
    tops.current = null;
    if (before === null) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const easing = 'cubic-bezier(.16,1,.3,1)';
    for (const node of document.querySelectorAll<HTMLElement>('[data-section]')) {
      if (typeof node.animate !== 'function') return;
      const old = before.get(node.dataset.section ?? '');
      const top = node.getBoundingClientRect().top + window.scrollY;
      if (old === undefined) {
        node.animate(
          [
            { opacity: 0, transform: 'translateY(14px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 420, easing },
        );
      } else if (old !== top) {
        node.animate([{ transform: `translateY(${old - top}px)` }, { transform: 'none' }], {
          duration: 460,
          easing,
        });
      }
    }
  }, [key]);
  return {
    capture: () => {
      tops.current ??= measure();
    },
  };
}
