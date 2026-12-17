'use client';

import {
  LICENSE_KEY_MAX_LENGTH,
  LICENSE_KEYS_MAX,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_FILES_MAX,
  PRODUCT_NAME_MAX_LENGTH,
  priceLimits,
  TIER_BENEFITS_MAX,
  TIER_BENEFITS_MAX_LENGTH,
  TIER_NAME_MAX_LENGTH,
  TIER_SEAT_LIMIT_MAX,
} from '@aera/domain';
import {
  Button,
  Dialog,
  DialogSpacer,
  Icon,
  IconButton,
  Spinner,
  SwitchRow,
  TextAreaField,
  TextButton,
  TextField,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import {
  PICTURE_TYPES,
  rejectionProblem,
  uploadFile,
  uploadPicture,
  type UploadProblem,
} from '../onboarding/upload';
import {
  productPictureSources,
  type Interval,
  type PageEditorView,
  type ProductEditView,
  type TierEditorView,
} from './model';
import {
  changeMainCurrency,
  fieldOf,
  fileSizeText,
  firstProblem,
  priceText,
  priceKey,
  PRODUCT_SLOTS,
  productForm,
  ratesOf,
  readProductForm,
  readTierForm,
  TIER_SLOTS,
  tierForm,
  typeAmount,
  typeMainAmount,
  type AmountField,
  type PriceFieldProblem,
  type PriceGrid,
  type ProductBody,
  type ProductForm,
  type ProductFormErrors,
  type ProductSlot,
  type TierBody,
  type TierForm,
  type TierFormErrors,
} from './offers';
import { useMediaChecks } from './useMediaChecks';
import { usePictureProblem } from './usePagePictures';
import styles from './OfferDialogs.module.css';

/**
 * The dialogs «Neue Stufe», «Stufe bearbeiten», «Neues Produkt» and
 * «Produkt bearbeiten» of «Mein Bereich» (template: tierForm, productForm).
 * What the template has stays in front; what the PRD adds (yearly price,
 * member limit, free tier, prices in other currencies, fans choosing the
 * price, licence keys) waits behind «Weitere Einstellungen» (F-06).
 */

/** Saves the offer; answers null once saved, or the API's error code. */
export type SaveOffer<Body> = (body: Body, main: string) => Promise<string | null>;

interface OfferDialogProps<Offer, Body> {
  /** The offer to edit; null for a new one. */
  offer: Offer | null;
  view: PageEditorView;
  onSave: SaveOffer<Body>;
  /**
   * Asked from the dialog's delete zone: null once deleted, and the dialog
   * closes; otherwise the API's code, and the dialog stays and says why.
   */
  onDelete: () => Promise<string | null>;
  /** The dialog has closed and given the focus back. */
  onClosed: () => void;
}

// ── Tier ───────────────────────────────────────────────────────────────

export function TierDialog({
  offer: tier,
  view,
  onSave,
  onDelete,
  onClosed,
}: OfferDialogProps<TierEditorView, TierBody>) {
  const t = useTranslations('offers');
  const rates = useMemo(() => ratesOf(view.rates), [view.rates]);
  const [form, setForm] = useState<TierForm>(() =>
    tierForm(tier, { main: view.currency, currencies: view.settings.currencies, rates }),
  );
  const editor = useOfferEditor<TierForm, TierBody, TierFormErrors>({
    form,
    setForm,
    read: (next) => readTierForm(next, rates),
    onSave,
    main: form.prices.main,
    outside: (key) =>
      key === 'name' || key === 'benefits' || key === priceKey(form.prices.main, 'month'),
  });
  const { ids, errors } = editor;
  const nameRef = useRef<HTMLInputElement>(null);
  const canBeFree = tier === null && !view.tiers.some((entry) => entry.kind === 'free');
  const paid = form.kind === 'paid';
  const main = form.prices.main;
  const yearly = fieldOf(form.prices, main, 'year').text.trim() !== '';
  const setPrices = (prices: PriceGrid<Interval>) => editor.update({ ...form, prices });

  return (
    <OfferDialog
      editor={editor}
      nameRef={nameRef}
      title={tier === null ? t('tierNew') : t('tierEdit')}
      save={t('saveTier')}
      deletable={tier !== null}
      deleteNote={
        tier !== null && tier.members > 0
          ? t('deleteEndsMemberships', { count: tier.members })
          : undefined
      }
      onDelete={onDelete}
      onClosed={onClosed}
    >
      <TextField
        ref={nameRef}
        id={ids('name')}
        label={t('name')}
        maxLength={TIER_NAME_MAX_LENGTH}
        autoComplete="off"
        value={form.name}
        error={
          errors?.name === 'empty'
            ? t('errors.tierNameMissing')
            : errors?.name === 'too_long'
              ? t('errors.nameTooLong', { max: TIER_NAME_MAX_LENGTH })
              : undefined
        }
        onChange={(event) => editor.update({ ...form, name: event.target.value })}
      />
      {paid && (
        <PriceInput
          id={ids(priceKey(main, 'month'))}
          label={t('price')}
          code={main}
          suffix={t('perMonth')}
          field={fieldOf(form.prices, main, 'month')}
          problem={errors?.prices[priceKey(main, 'month')]}
          onChange={(text) => setPrices(typeMainAmount(form.prices, 'month', text, rates))}
        />
      )}
      <TextAreaField
        id={ids('benefits')}
        label={t('benefits')}
        className={styles.benefits}
        maxLength={TIER_BENEFITS_MAX_LENGTH}
        placeholder={t('benefitsPlaceholder')}
        hint={t('benefitsHint')}
        value={form.benefits}
        error={
          errors?.benefits === 'too_many'
            ? t('errors.benefitsTooMany', { max: TIER_BENEFITS_MAX })
            : errors?.benefits === 'too_long'
              ? t('errors.benefitsTooLong', { max: TIER_BENEFITS_MAX_LENGTH })
              : undefined
        }
        onChange={(event) => editor.update({ ...form, benefits: event.target.value })}
      />
      <More open={editor.more} onToggle={editor.setMore}>
        {canBeFree && (
          <SwitchRow
            label={t('freeTier')}
            description={t('freeTierText')}
            checked={!paid}
            onChange={(event) =>
              editor.update({ ...form, kind: event.target.checked ? 'free' : 'paid' })
            }
          />
        )}
        {paid && (
          <>
            <PriceInput
              id={ids(priceKey(main, 'year'))}
              label={t('yearPrice')}
              code={main}
              suffix={t('perYear')}
              hint={t('yearPriceHint')}
              field={fieldOf(form.prices, main, 'year')}
              problem={errors?.prices[priceKey(main, 'year')]}
              onChange={(text) => setPrices(typeMainAmount(form.prices, 'year', text, rates))}
            />
            <TextField
              id={ids('seatLimit')}
              label={t('seatLimit')}
              hint={t('seatLimitHint')}
              inputMode="numeric"
              autoComplete="off"
              className={styles.short}
              value={form.seatLimit}
              error={seatError(errors?.seatLimit ?? null)}
              onChange={(event) => editor.update({ ...form, seatLimit: event.target.value })}
            />
            <MainCurrency
              view={view}
              value={main}
              onChange={(code) =>
                setPrices(changeMainCurrency(form.prices, code, TIER_SLOTS, rates))
              }
            />
            <OtherCurrencies view={view} main={main}>
              {(code) => (
                <>
                  <PriceInput
                    id={ids(priceKey(code, 'month'))}
                    label={t('monthIn', { currency: code })}
                    code={code}
                    field={fieldOf(form.prices, code, 'month')}
                    problem={errors?.prices[priceKey(code, 'month')]}
                    onChange={(text) => setPrices(typeAmount(form.prices, code, 'month', text))}
                  />
                  {yearly && (
                    <PriceInput
                      id={ids(priceKey(code, 'year'))}
                      label={t('yearIn', { currency: code })}
                      code={code}
                      field={fieldOf(form.prices, code, 'year')}
                      problem={errors?.prices[priceKey(code, 'year')]}
                      onChange={(text) => setPrices(typeAmount(form.prices, code, 'year', text))}
                    />
                  )}
                </>
              )}
            </OtherCurrencies>
          </>
        )}
      </More>
    </OfferDialog>
  );

  function seatError(problem: TierFormErrors['seatLimit']): string | undefined {
    if (problem === 'invalid') return t('errors.seatLimitInvalid');
    if (problem === 'too_low') return t('errors.seatLimitTooLow');
    if (problem === 'too_high') return t('errors.seatLimitTooHigh', { max: TIER_SEAT_LIMIT_MAX });
    return undefined;
  }
}

// ── Product ────────────────────────────────────────────────────────────

interface Upload {
  readonly key: number;
  readonly name: string;
}

export function ProductDialog({
  offer: product,
  view,
  csrfToken,
  onSave,
  onDelete,
  onClosed,
}: OfferDialogProps<ProductEditView, ProductBody> & { csrfToken: string }) {
  const t = useTranslations('offers');
  const locale = useLocale();
  const format = useFormatter();
  const general = useGeneralError();
  const rates = useMemo(() => ratesOf(view.rates), [view.rates]);
  const [form, setForm] = useState<ProductForm>(() =>
    productForm(product, { main: view.currency, currencies: view.settings.currencies, rates }),
  );
  const flexible = form.priceKind === 'flexible';
  const main = form.prices.main;
  const editor = useOfferEditor<ProductForm, ProductBody, ProductFormErrors>({
    form,
    setForm,
    read: (next) => readProductForm(next, rates),
    onSave,
    main,
    outside: (key) =>
      key === 'name' ||
      key === 'description' ||
      key === priceKey(main, 'amount') ||
      key === priceKey(main, 'suggested'),
  });
  const { ids, errors } = editor;
  const nameRef = useRef<HTMLInputElement>(null);

  // ── Files ──
  const [uploads, setUploads] = useState<readonly Upload[]>([]);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const nextKey = useRef(0);
  // Every change goes through change(): copying the rendered form back here
  // after a render would undo an upload that ended in between.
  const live = useRef(form);
  /** Uploads and checks end at any time; each change builds on the one before. */
  const change = (next: (current: ProductForm) => ProductForm) => {
    live.current = next(live.current);
    editor.update(live.current);
  };
  const setPrices = (next: (prices: PriceGrid<ProductSlot>) => PriceGrid<ProductSlot>) =>
    change((current) => ({ ...current, prices: next(current.prices) }));
  const maxBytes = view.settings.fileMaxBytes;
  const sizeLimit = `${format.number(maxBytes / (1024 * 1024), { maximumFractionDigits: 0 })} MB`;

  function uploadProblem(problem: UploadProblem): string {
    if (problem === 'too_large') return t('errors.fileTooLarge', { size: sizeLimit });
    if (problem === 'network' || problem === 'unknown') return general(problem);
    return t('errors.fileRejected');
  }

  async function addFiles(files: readonly File[]) {
    setFileProblem(null);
    const room = PRODUCT_FILES_MAX - live.current.files.length - uploads.length;
    if (files.length > room) setFileProblem(t('errors.tooManyFiles', { max: PRODUCT_FILES_MAX }));
    await Promise.all(
      files.slice(0, Math.max(0, room)).map(async (file) => {
        const key = nextKey.current++;
        setUploads((current) => [...current, { key, name: file.name }]);
        const result = await uploadFile({ creatorId: view.creatorId, file, maxBytes, csrfToken });
        setUploads((current) => current.filter((entry) => entry.key !== key));
        if (!result.ok) {
          setFileProblem(uploadProblem(result.problem));
          return;
        }
        const added = {
          id: result.media.id,
          fileName: file.name,
          byteSize: file.size,
          status: result.media.status,
        };
        change((current) => ({ ...current, files: [...current.files, added] }));
      }),
    );
  }

  // The worker checks each file; a refused one comes off the product again.
  useMediaChecks(
    view.creatorId,
    form.files
      .filter((file) => file.status === 'processing' || file.status === 'awaiting_upload')
      .map((file) => file.id),
    (id, status) => {
      if (status === 'rejected') setFileProblem(t('errors.fileRejected'));
      change((current) => ({
        ...current,
        files:
          status === 'rejected'
            ? current.files.filter((file) => file.id !== id)
            : current.files.map((file) => (file.id === id ? { ...file, status } : file)),
      }));
    },
  );

  const shownFiles = form.files.filter((file) => file.status !== 'rejected');
  const fileLabelId = ids('files-label');

  // ── Picture of the card (F-91, Bild 3) ──
  const [pictureBusy, setPictureBusy] = useState(false);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  /** The file as chosen, shown until the checked picture can be loaded. */
  const [chosen, setChosen] = useState<{ readonly id: string; readonly url: string } | null>(null);
  const pictureText = usePictureProblem(view.settings.pictureMaxBytes);
  useEffect(() => {
    if (chosen === null) return;
    return () => URL.revokeObjectURL(chosen.url);
  }, [chosen]);

  async function choosePicture(file: File) {
    setPictureProblem(null);
    setPictureBusy(true);
    const result = await uploadPicture({
      creatorId: view.creatorId,
      purpose: 'product_image',
      file,
      maxBytes: view.settings.pictureMaxBytes,
      csrfToken,
    });
    setPictureBusy(false);
    if (!result.ok) {
      setPictureProblem(pictureText(result.problem));
      return;
    }
    setChosen({ id: result.media.id, url: URL.createObjectURL(file) });
    change((current) => ({
      ...current,
      image: { id: result.media.id, status: result.media.status },
    }));
  }

  // The worker checks the picture; a refused one comes off the product again.
  useMediaChecks(
    view.creatorId,
    form.image !== null &&
      (form.image.status === 'processing' || form.image.status === 'awaiting_upload')
      ? [form.image.id]
      : [],
    (id, status, rejection) => {
      if (status === 'rejected') setPictureProblem(pictureText(rejectionProblem(rejection)));
      change((current) =>
        current.image?.id === id
          ? { ...current, image: status === 'rejected' ? null : { id, status } }
          : current,
      );
    },
  );

  const picture = form.image?.status === 'rejected' ? null : form.image;
  const pictureShown =
    picture === null
      ? null
      : chosen?.id === picture.id
        ? { src: chosen.url }
        : picture.status === 'ready'
          ? productPictureSources(view.creatorId, picture.id)
          : null;
  const pictureLabelId = ids('picture-label');

  return (
    <OfferDialog
      editor={editor}
      nameRef={nameRef}
      title={product === null ? t('productNew') : t('productEdit')}
      save={t('saveProduct')}
      busy={uploads.length > 0 || pictureBusy}
      locked={product?.lockedAt != null}
      deletable={product !== null}
      deleteNote={product?.sold === true ? t('deleteKeepsProduct') : undefined}
      onDelete={onDelete}
      onClosed={onClosed}
    >
      <TextField
        ref={nameRef}
        id={ids('name')}
        label={t('name')}
        maxLength={PRODUCT_NAME_MAX_LENGTH}
        autoComplete="off"
        value={form.name}
        error={
          errors?.name === 'empty'
            ? t('errors.productNameMissing')
            : errors?.name === 'too_long'
              ? t('errors.nameTooLong', { max: PRODUCT_NAME_MAX_LENGTH })
              : undefined
        }
        onChange={(event) => change((current) => ({ ...current, name: event.target.value }))}
      />
      <PriceInput
        id={ids(priceKey(main, 'amount'))}
        label={flexible ? t('minimum') : t('price')}
        code={main}
        field={fieldOf(form.prices, main, 'amount')}
        problem={errors?.prices[priceKey(main, 'amount')]}
        onChange={(text) => setPrices((prices) => typeMainAmount(prices, 'amount', text, rates))}
      />
      {flexible && (
        <PriceInput
          id={ids(priceKey(main, 'suggested'))}
          label={t('suggested')}
          code={main}
          field={fieldOf(form.prices, main, 'suggested')}
          problem={errors?.prices[priceKey(main, 'suggested')]}
          onChange={(text) =>
            setPrices((prices) => typeMainAmount(prices, 'suggested', text, rates))
          }
        />
      )}
      <TextAreaField
        id={ids('description')}
        label={t('description')}
        className={styles.description}
        maxLength={PRODUCT_DESCRIPTION_MAX_LENGTH}
        value={form.description}
        error={
          errors?.description === 'too_long'
            ? t('errors.descriptionTooLong', { max: PRODUCT_DESCRIPTION_MAX_LENGTH })
            : undefined
        }
        onChange={(event) => change((current) => ({ ...current, description: event.target.value }))}
      />
      <div className={styles.field} role="group" aria-labelledby={pictureLabelId}>
        <span className={styles.label} id={pictureLabelId}>
          {t('picture')}
        </span>
        {picture !== null && (
          <div className={styles.picture} data-product-picture="">
            {pictureShown === null ? (
              <Icon name="picture" />
            ) : (
              <img {...pictureShown} sizes="480px" alt={t('picturePreview')} />
            )}
            {picture.status !== 'ready' && <small>{t('checking')}</small>}
          </div>
        )}
        <p className={styles.hint}>{t('pictureText')}</p>
        <div className={styles.pickRow}>
          <label className={styles.pick} aria-busy={pictureBusy || undefined}>
            <input
              id={ids('picture')}
              className="sr-only"
              type="file"
              accept={PICTURE_TYPES.join(',')}
              disabled={pictureBusy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file !== undefined) void choosePicture(file);
              }}
            />
            {pictureBusy ? (
              <>
                <Spinner />
                <span>&nbsp;{t('uploading')}</span>
              </>
            ) : picture === null ? (
              t('pictureChoose')
            ) : (
              t('pictureChange')
            )}
          </label>
          {picture !== null && !pictureBusy && (
            <TextButton
              type="button"
              onClick={() => {
                setPictureProblem(null);
                change((current) => ({ ...current, image: null }));
                editor.focusAfter(ids('picture'));
              }}
            >
              {t('pictureRemove')}
            </TextButton>
          )}
        </div>
        {pictureProblem !== null && (
          <p className={styles.error} role="alert">
            {pictureProblem}
          </p>
        )}
      </div>
      <div className={styles.field} role="group" aria-labelledby={fileLabelId}>
        <span className={styles.label} id={fileLabelId}>
          {t('file')}
        </span>
        {shownFiles.length > 0 && (
          <ul className={styles.files}>
            {shownFiles.map((file) => (
              <li key={file.id}>
                <Icon name="file" />
                <span className={styles.fileName}>
                  {file.fileName}, {fileSizeText(file.byteSize, locale)}
                  {file.status !== 'ready' && <small> · {t('checking')}</small>}
                </span>
                <IconButton
                  icon="cross"
                  label={t('removeFile', { name: file.fileName })}
                  onClick={() => {
                    change((current) => ({
                      ...current,
                      files: current.files.filter((entry) => entry.id !== file.id),
                    }));
                    editor.focusAfter(ids('pick'));
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {uploads.map((upload) => (
          <p key={upload.key} className={styles.uploading} aria-live="polite">
            <Spinner />
            <span>
              {upload.name} · {t('uploading')}
            </span>
          </p>
        ))}
        <div className={styles.pickRow}>
          <label className={styles.pick}>
            <input
              id={ids('pick')}
              className="sr-only"
              type="file"
              multiple
              disabled={shownFiles.length + uploads.length >= PRODUCT_FILES_MAX}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = '';
                if (files.length > 0) void addFiles(files);
              }}
            />
            {t('chooseFile')}
          </label>
          {shownFiles.length === 0 && uploads.length === 0 && <span>{t('noFileChosen')}</span>}
        </div>
        {fileProblem !== null && (
          <p className={styles.error} role="alert">
            {fileProblem}
          </p>
        )}
      </div>
      <More open={editor.more} onToggle={editor.setMore}>
        <SwitchRow
          label={t('flexible')}
          description={t('flexibleText')}
          checked={flexible}
          onChange={(event) =>
            change((current) => ({
              ...current,
              priceKind: event.target.checked ? 'flexible' : 'fixed',
            }))
          }
        />
        <TextAreaField
          id={ids('licenseKeys')}
          label={t('licenseKeys')}
          hint={t('licenseKeysHint')}
          className={styles.keys}
          spellCheck={false}
          value={form.licenseKeys}
          error={
            errors?.licenseKeys === 'too_many'
              ? t('errors.licenseKeysTooMany', { max: LICENSE_KEYS_MAX })
              : errors?.licenseKeys === 'too_long' || errors?.licenseKeys === 'invalid'
                ? t('errors.licenseKeysTooLong', { max: LICENSE_KEY_MAX_LENGTH })
                : undefined
          }
          onChange={(event) =>
            change((current) => ({ ...current, licenseKeys: event.target.value }))
          }
        />
        <MainCurrency
          view={view}
          value={main}
          onChange={(code) =>
            setPrices((prices) => changeMainCurrency(prices, code, PRODUCT_SLOTS, rates))
          }
        />
        <OtherCurrencies view={view} main={main}>
          {(code) => (
            <>
              <PriceInput
                id={ids(priceKey(code, 'amount'))}
                label={
                  flexible ? t('minimumIn', { currency: code }) : t('priceIn', { currency: code })
                }
                code={code}
                field={fieldOf(form.prices, code, 'amount')}
                problem={errors?.prices[priceKey(code, 'amount')]}
                onChange={(text) => setPrices((prices) => typeAmount(prices, code, 'amount', text))}
              />
              {flexible && (
                <PriceInput
                  id={ids(priceKey(code, 'suggested'))}
                  label={t('suggestedIn', { currency: code })}
                  code={code}
                  field={fieldOf(form.prices, code, 'suggested')}
                  problem={errors?.prices[priceKey(code, 'suggested')]}
                  onChange={(text) =>
                    setPrices((prices) => typeAmount(prices, code, 'suggested', text))
                  }
                />
              )}
            </>
          )}
        </OtherCurrencies>
      </More>
    </OfferDialog>
  );
}

// ── Shared pieces ──────────────────────────────────────────────────────

interface OfferEditor<Form, Errors> {
  readonly form: Form;
  readonly errors: Errors | null;
  /** What the API answered when saving failed. */
  readonly problem: string | null;
  readonly saving: boolean;
  readonly open: boolean;
  readonly more: boolean;
  readonly setMore: (open: boolean) => void;
  readonly update: (next: Form) => void;
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
  /** Closes the dialog. */
  readonly close: () => void;
  /** Deletes through the delete zone: closes once done, or shows the API's answer. */
  readonly remove: (action: () => Promise<string | null>) => void;
  readonly ids: (key: string) => string;
  readonly formId: string;
  readonly focusAfter: (id: string) => void;
}

/**
 * The state every offer dialog shares: the fields, their errors once a save
 * was tried (updated while typing), the API's answer, and where the focus goes.
 */
function useOfferEditor<Form, Body, Errors extends TierFormErrors | ProductFormErrors>(options: {
  form: Form;
  setForm: (form: Form) => void;
  read: (form: Form) => { ok: true; body: Body } | { ok: false; errors: Errors };
  onSave: SaveOffer<Body>;
  /** The main currency as chosen in the dialog. */
  main: string;
  /** Fields shown above «Weitere Einstellungen». */
  outside: (key: string) => boolean;
}): OfferEditor<Form, Errors> {
  const { form, setForm, read, onSave, main, outside } = options;
  const [errors, setErrors] = useState<Errors | null>(null);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(true);
  const [more, setMore] = useState(false);
  const formId = useId();
  const focus = useRef<string | null>(null);
  const ids = (key: string) => `${formId}-${key.replace(':', '-')}`;

  useEffect(() => {
    const id = focus.current;
    if (id === null) return;
    focus.current = null;
    document.getElementById(id)?.focus();
  });

  return {
    form,
    errors,
    problem,
    saving,
    open,
    more,
    setMore,
    formId,
    ids,
    focusAfter: (id) => {
      focus.current = id;
    },
    close: () => setOpen(false),
    remove: (action) => {
      if (saving) return;
      setProblem(null);
      setSaving(true);
      void action().then((code) => {
        setSaving(false);
        if (code === null) setOpen(false);
        else setProblem(code);
      });
    },
    update: (next) => {
      setForm(next);
      // Once a save was tried, the errors follow what is typed.
      if (tried) {
        const result = read(next);
        setErrors(result.ok ? null : result.errors);
      }
    },
    submit: (event) => {
      event.preventDefault();
      if (saving) return;
      setTried(true);
      const result = read(form);
      if (!result.ok) {
        setErrors(result.errors);
        const first = firstProblem(result.errors, main);
        if (first !== null) {
          if (!outside(first)) setMore(true);
          focus.current = ids(first);
        }
        return;
      }
      setErrors(null);
      setProblem(null);
      setSaving(true);
      void onSave(result.body, main).then((code) => {
        setSaving(false);
        if (code === null) setOpen(false);
        else setProblem(code);
      });
    },
  };
}

type DialogState = Pick<
  OfferEditor<unknown, unknown>,
  'open' | 'saving' | 'problem' | 'formId' | 'submit' | 'remove'
>;

function OfferDialog({
  editor,
  nameRef,
  title,
  save,
  busy = false,
  locked = false,
  deletable,
  deleteNote,
  onDelete,
  onClosed,
  children,
}: {
  editor: DialogState;
  /** The name field, focused when the dialog opens (template). */
  nameRef: RefObject<HTMLInputElement | null>;
  title: string;
  save: string;
  busy?: boolean;
  /** Locked by the moderation (A-4): it can only be deleted. */
  locked?: boolean;
  deletable: boolean;
  /** What stays once it is deleted (F-59). */
  deleteNote?: string | undefined;
  onDelete: () => Promise<string | null>;
  onClosed: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('offers');
  const common = useTranslations('common');
  const locks = useTranslations('moderation.locks');
  const general = useGeneralError();
  const problem = editor.problem;
  return (
    <Dialog
      open={editor.open}
      onClose={onClosed}
      title={title}
      lede={locked ? locks('editBlocked') : undefined}
      closeLabel={common('close')}
      initialFocusRef={nameRef}
      actions={
        <>
          <Button
            type="submit"
            form={editor.formId}
            disabled={editor.saving || busy || locked}
            aria-busy={editor.saving || undefined}
          >
            {save}
          </Button>
          {deletable && (
            <>
              <DialogSpacer />
              <DeleteZone onDelete={() => editor.remove(onDelete)} note={deleteNote} />
            </>
          )}
        </>
      }
    >
      <form id={editor.formId} className={styles.form} noValidate onSubmit={editor.submit}>
        {children}
        {problem !== null && (
          <p className={styles.error} role="alert">
            {problem === 'free_tier_exists'
              ? t('errors.freeTierExists')
              : problem === 'file_unavailable'
                ? t('errors.fileUnavailable')
                : general(problem)}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * «Löschen», then «Wirklich löschen?» with «Ja, löschen» and «Abbrechen»
 * (template); `note` says what stays, e.g. for buyers (F-59).
 */
export function DeleteZone({
  onDelete,
  label,
  note,
}: {
  onDelete: () => void;
  label?: string;
  note?: string | undefined;
}) {
  const t = useTranslations('offers');
  const common = useTranslations('common');
  const [asking, setAsking] = useState(false);
  const ask = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (asking ? no : ask).current?.focus();
  }, [asking]);
  const toggle = (next: boolean) => {
    moved.current = true;
    setAsking(next);
  };
  if (!asking) {
    return (
      <TextButton ref={ask} danger onClick={() => toggle(true)}>
        {label ?? common('delete')}
      </TextButton>
    );
  }
  return (
    <span className={styles.deleteZone}>
      <span>{t('deleteAsk')}</span>
      {note !== undefined && <small className={styles.deleteNote}>{note}</small>}
      <TextButton danger onClick={onDelete}>
        {t('deleteYes')}
      </TextButton>
      <TextButton ref={no} onClick={() => toggle(false)}>
        {common('cancel')}
      </TextButton>
    </span>
  );
}

export function More({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  const t = useTranslations('offers');
  return (
    <details
      className={styles.more}
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary>{t('more')}</summary>
      <div className={styles.moreBody}>{children}</div>
    </details>
  );
}

export function PriceInput({
  id,
  label,
  code,
  suffix,
  hint,
  field,
  problem,
  onChange,
}: {
  id: string;
  label: string;
  code: string;
  suffix?: string;
  hint?: string;
  field: AmountField;
  problem: PriceFieldProblem | undefined;
  onChange: (text: string) => void;
}) {
  const t = useTranslations('offers');
  const locale = useLocale();
  const limits = priceLimits(code);
  let error: string | undefined;
  if (problem === 'invalid') error = t('errors.priceInvalid', { currency: code });
  if (problem === 'too_low') {
    error = t('errors.priceTooLow', {
      price: priceText({ amount: limits.min, currency: code }, locale),
    });
  }
  if (problem === 'too_high') {
    error = t('errors.priceTooHigh', {
      price: priceText({ amount: limits.max, currency: code }, locale),
    });
  }
  if (problem === 'below_minimum') error = t('errors.belowMinimum');
  return (
    <TextField
      id={id}
      label={label}
      prefix={code}
      inputMode="decimal"
      autoComplete="off"
      value={field.text}
      error={error}
      onChange={(event) => onChange(event.target.value)}
      {...(suffix === undefined ? {} : { suffix })}
      {...(hint === undefined ? {} : { hint })}
    />
  );
}

function MainCurrency({
  view,
  value,
  onChange,
}: {
  view: PageEditorView;
  value: string;
  onChange: (code: string) => void;
}) {
  const t = useTranslations('offers');
  const locale = useLocale();
  const id = useId();
  const codes = view.settings.currencies.includes(value)
    ? view.settings.currencies
    : [value, ...view.settings.currencies];
  if (codes.length < 2) return null;
  const names = new Intl.DisplayNames([locale], { type: 'currency' });
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {t('mainCurrency')}
      </label>
      <select
        id={id}
        className={styles.select}
        value={value}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      >
        {codes.map((code) => (
          <option key={code} value={code}>
            {code} – {names.of(code) ?? code}
          </option>
        ))}
      </select>
      <p className={styles.hint} id={`${id}-hint`}>
        {t('mainCurrencyHint')}
      </p>
    </div>
  );
}

export function OtherCurrencies({
  view,
  main,
  children,
}: {
  view: PageEditorView;
  main: string;
  children: (code: string) => ReactNode;
}) {
  const t = useTranslations('offers');
  const format = useFormatter();
  const others = view.settings.currencies.filter((code) => code !== main);
  if (others.length === 0) return null;
  const rates = view.rates;
  return (
    <fieldset className={styles.others}>
      <legend className={styles.label}>{t('otherCurrencies')}</legend>
      <p className={styles.hint}>
        {rates === null
          ? t('noRates', { main })
          : t('ratesHint', {
              main,
              date: format.dateTime(new Date(`${rates.date}T00:00:00Z`), {
                dateStyle: 'long',
                timeZone: 'UTC',
              }),
            })}
      </p>
      {others.map((code) => (
        <div key={code} className={styles.pair}>
          {children(code)}
        </div>
      ))}
    </fieldset>
  );
}
