'use client';

import {
  isMinor as isMinorOn,
  NUMBERED_STEPS,
  onboardingFlow,
  parseBirthDate,
  PLATFORM_TIME_ZONE,
  todayIn,
  type OnboardingStep,
} from '@aera/domain';
import { ProgressSegments, SaveStatus, Wordmark } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { callApi, type ApiResult } from '../../auth/api';
import shell from '../auth/AuthShell.module.css';
import {
  canOpen,
  draftsAfterSave,
  draftsFrom,
  hasPicture,
  isMinor,
  nextStep,
  pictureUrl,
  previousStep,
  progressOf,
  stepOfPathname,
  stepPath,
  type Drafts,
  type MediaRef,
  type MediaStatus,
  type OnboardingState,
} from './model';
import { isTransient, useSaving } from '../saving';
import { Stage, type StagePictures } from './Stage';
import { rejectionProblem, uploadPicture, type PicturePurpose, type UploadProblem } from './upload';
import { AreasStep } from './steps/AreasStep';
import { ConsentStep } from './steps/ConsentStep';
import { DoneStep } from './steps/DoneStep';
import { LookStep } from './steps/LookStep';
import { NameStep } from './steps/NameStep';
import { OfferStep } from './steps/OfferStep';
import { TypesStep } from './steps/TypesStep';
import styles from './Onboarding.module.css';

/** The steps that save, with the path of their PUT under /v1/onboarding. */
export type SavingStep = Exclude<OnboardingStep, 'done'>;

/** «Gespeichert» stays this long, as in the template. */
/** How often and how long the page asks whether an uploaded picture is checked. */
const PICTURE_POLL_MS = 1500;
const PICTURE_POLL_TRIES = 120;
/** The live region is emptied this long before a message goes in. */
const ANNOUNCE_DELAY_MS = 60;

export type UploadPhase =
  | { readonly phase: 'idle' }
  | { readonly phase: 'uploading' }
  | { readonly phase: 'error'; readonly problem: UploadProblem };

export interface Pictures {
  readonly uploads: Readonly<Record<PicturePurpose, UploadPhase>>;
  /** The pictures the page refers to, as the server says. */
  readonly saved: Readonly<Record<PicturePurpose, MediaRef | null>>;
  /** The picture to show for each purpose, if there is one to show. */
  readonly shown: StagePictures;
  readonly choose: (purpose: PicturePurpose, file: File) => void;
  readonly remove: (purpose: PicturePurpose) => void;
  /** Resolves once no upload is running. */
  readonly settled: () => Promise<void>;
}

/** What every step gets from the flow. */
export interface StepContext {
  readonly state: OnboardingState;
  readonly drafts: Drafts;
  readonly setDrafts: (update: (drafts: Drafts) => Drafts) => void;
  /** Under 18 by the birth date as typed, otherwise as saved. */
  readonly minor: boolean;
  /** Saves the step and, if that worked, goes on to the next one. */
  readonly submit: (step: SavingStep, body: object) => Promise<ApiResult<OnboardingState>>;
  /** Saves the step without going on; later calls replace a waiting one. */
  readonly autosave: (step: SavingStep, body: object) => void;
  /** Why the last save without going on failed; null once one worked. */
  readonly autosaveError: string | null;
  readonly go: (step: OnboardingStep) => void;
  readonly back: () => void;
  readonly announce: (message: string) => void;
  readonly csrfToken: string;
}

export interface OnboardingFlowProps {
  initial: OnboardingState;
  initialStep: OnboardingStep;
  csrfToken: string;
  /** The language switch, rendered on the server. */
  languageSwitch: ReactNode;
}

/**
 * The onboarding from step 1 to the draft (PRD ST-1, ON-1 to ON-9): the
 * questions on the left, the page as it will look on the right. Each step
 * lives at its own address; the browser moves between them without
 * reloading, as the template does with its hash.
 */
export function OnboardingFlow({
  initial,
  initialStep,
  csrfToken,
  languageSwitch,
}: OnboardingFlowProps) {
  const t = useTranslations();
  const suggestedTierName = t('onboarding.offer.tierNameSuggested');
  const [server, setServerState] = useState(initial);
  const [drafts, setDraftsState] = useState(() => draftsFrom(initial, suggestedTierName));
  const saving = useSaving();
  const { track } = saving;
  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const pathname = usePathname();
  const step = stepOfPathname(pathname) ?? initialStep;

  // What callbacks read. Every change sets them at once; copying the
  // rendered state back after a render could undo a newer change.
  const draftsRef = useRef(drafts);
  const serverRef = useRef(server);
  const setServer = useCallback(
    (update: OnboardingState | ((state: OnboardingState) => OnboardingState)) => {
      setServerState((previous) => {
        const next = typeof update === 'function' ? update(previous) : update;
        serverRef.current = next;
        return next;
      });
    },
    [],
  );
  const setDrafts = useCallback((update: (drafts: Drafts) => Drafts) => {
    setDraftsState((previous) => {
      const next = update(previous);
      draftsRef.current = next;
      return next;
    });
  }, []);

  // ── Saving ──────────────────────────────────────────────────────────
  // All saves run one after the other, so the answers arrive in order.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const queue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = chain.current.then(job);
    chain.current = run.catch(() => undefined);
    return run;
  }, []);

  const apply = useCallback(
    (data: OnboardingState, saved: SavingStep) => {
      serverRef.current = data;
      setServer(data);
      setDrafts((previous) => draftsAfterSave(previous, data, saved, suggestedTierName));
      setAutosaveError(null);
    },
    [setDrafts, setServer, suggestedTierName],
  );

  const put = useCallback(
    (saving: SavingStep, body: object) =>
      callApi<OnboardingState>(`/v1/onboarding/${saving}`, { method: 'PUT', body, csrfToken }),
    [csrfToken],
  );

  const go = useCallback((target: OnboardingStep, options: { replace?: boolean } = {}) => {
    const path = stepPath(target);
    if (window.location.pathname === path) return;
    if (options.replace === true) window.history.replaceState(null, '', path);
    else window.history.pushState(null, '', path);
  }, []);

  const submit = useCallback(
    async (saving: SavingStep, body: object) => {
      // «Weiter» is not repeated by itself: a failure is told under the step.
      const result = await queue(() => track(() => put(saving, { ...body, continue: true })));
      if (result.ok) {
        apply(result.data, saving);
        go(nextStep(saving, result.data));
      }
      return result;
    },
    [apply, go, put, queue, track],
  );

  const waiting = useRef(new Map<SavingStep, { body: object }>());
  // «Erneut versuchen» sends the step's answers through the same way again.
  const again = useRef<(saving: SavingStep, body: object) => void>(() => undefined);
  const autosave = useCallback(
    (saving: SavingStep, body: object) => {
      const queued = waiting.current.get(saving);
      if (queued !== undefined) {
        queued.body = body;
        return;
      }
      const entry = { body };
      waiting.current.set(saving, entry);
      void queue(async () => {
        waiting.current.delete(saving);
        const result = await track(() => put(saving, { ...entry.body, continue: false }), {
          // F-32: tried again by itself; then «Erneut versuchen» sends it once more.
          autosave: { key: saving, retry: () => again.current(saving, entry.body) },
        });
        if (result.ok) apply(result.data, saving);
        // A lost connection is told next to the wordmark, a refusal under the step.
        else if (!isTransient(result)) setAutosaveError(result.code);
      });
    },
    [apply, put, queue, track],
  );
  useEffect(() => {
    again.current = autosave;
  }, [autosave]);

  // ── Pictures ────────────────────────────────────────────────────────
  const pictures = usePictures({ server, setServer, serverRef, draftsRef, autosave, csrfToken });

  // ── Steps ───────────────────────────────────────────────────────────
  // A step that cannot be opened yet sends the browser to where it can go on.
  useEffect(() => {
    if (!canOpen(step, server)) go(server.resume, { replace: true });
  }, [go, server, step]);

  const [view, setView] = useState<{ step: OnboardingStep; from: OnboardingStep | null }>({
    step,
    from: null,
  });
  if (view.step !== step) setView({ step, from: view.step });

  // Announcements go straight into the live region; emptied first, so the
  // same message is read again.
  const live = useRef<HTMLParagraphElement>(null);
  const announce = useCallback((message: string) => {
    const node = live.current;
    if (node === null) return;
    node.textContent = '';
    window.setTimeout(() => {
      node.textContent = message;
    }, ANNOUNCE_DELAY_MS);
  }, []);

  const title = useStepTitle();
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    if (view.from === null) return;
    window.scrollTo(0, 0);
    main.current?.querySelector('h1')?.focus({ preventScroll: true });
    // Next.js announces the new title itself (its route announcer).
    document.title = `${title(view.step)} – Aera`;
  }, [title, view]);

  const minor = typedMinor(drafts) ?? isMinor(server);
  const flowMinor = isMinor(server);
  const forward =
    view.from === null ||
    onboardingFlow({ minor: flowMinor }).indexOf(view.step) >=
      onboardingFlow({ minor: flowMinor }).indexOf(view.from);

  const context: StepContext = {
    state: server,
    drafts,
    setDrafts,
    minor,
    submit,
    autosave,
    autosaveError,
    go,
    back: () => go(previousStep(step, server)),
    announce,
    csrfToken,
  };

  const progress = progressOf(step, server);
  const numbered = (NUMBERED_STEPS as readonly OnboardingStep[]).indexOf(step);
  const steps = NUMBERED_STEPS.map((id) => ({ id, label: t(`onboarding.steps.${id}`) }));

  return (
    <div className={shell.shell}>
      <div className={shell.panel}>
        <header className={shell.top}>
          <Wordmark size={27} />
          <div className={styles.topEnd}>
            <SaveStatus
              state={saving.state}
              labels={{
                saving: t('common.saving'),
                saved: t('common.saved'),
                error: t('common.saveRetrying'),
                failed: t('common.saveFailed'),
              }}
              retry={{ label: t('common.saveRetry'), onClick: saving.retry }}
            />
            {languageSwitch}
          </div>
        </header>
        <ProgressSegments
          navLabel={t('onboarding.progress.nav')}
          steps={steps}
          current={progress.current}
          filled={progress.filled}
          reached={progress.reached}
          statusText={
            numbered >= 0
              ? t('onboarding.progress.stepOf', { step: numbered + 1, total: steps.length })
              : t(step === 'done' ? 'onboarding.progress.done' : 'onboarding.progress.interim')
          }
          nameText={
            numbered >= 0
              ? steps[numbered]?.label
              : t(step === 'done' ? 'onboarding.progress.doneName' : 'onboarding.progress.consent')
          }
          describe={(item, index, state) =>
            t('onboarding.progress.segment', { step: index + 1, label: item.label, state })
          }
          onSelect={(id) => go(id)}
        />
        <main id="main" className={shell.main} ref={main}>
          <div
            key={view.step}
            className={view.from === null ? styles.step : `${styles.step} ${styles.entering}`}
            style={{ '--dx': forward ? '28px' : '-28px' } as CSSProperties}
          >
            <StepBody step={step} context={context} pictures={pictures} />
          </div>
          <a
            className={styles.toPreview}
            href="#stage"
            onClick={(event) => {
              event.preventDefault();
              const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
              document
                .getElementById('stage')
                ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
            }}
          >
            {t('onboarding.toPreview')}
          </a>
        </main>
      </div>
      <Stage
        step={step}
        drafts={drafts}
        minor={minor}
        domain={server.settings.domain}
        pictures={pictures.shown}
      />
      <p className="sr-only" role="status" ref={live} />
    </div>
  );
}

function StepBody({
  step,
  context,
  pictures,
}: {
  step: OnboardingStep;
  context: StepContext;
  pictures: Pictures;
}) {
  switch (step) {
    case 'name':
      return <NameStep {...context} />;
    case 'consent':
      return <ConsentStep {...context} />;
    case 'types':
      return <TypesStep {...context} />;
    case 'areas':
      return <AreasStep {...context} />;
    case 'look':
      return <LookStep {...context} pictures={pictures} />;
    case 'offer':
      return <OfferStep {...context} />;
    case 'done':
      return <DoneStep {...context} />;
  }
}

/** The title of a step: «Schritt 2 von 5: Creator-Typ», «Zustimmung», «Dein Entwurf steht». */
export function useStepTitle(): (step: OnboardingStep) => string {
  const t = useTranslations('onboarding');
  return useCallback(
    (step: OnboardingStep) => {
      const numbered = NUMBERED_STEPS.find((id) => id === step);
      if (numbered !== undefined) {
        return t('pageTitle.step', {
          step: NUMBERED_STEPS.indexOf(numbered) + 1,
          total: NUMBERED_STEPS.length,
          label: t(`steps.${numbered}`),
        });
      }
      return t(step === 'done' ? 'pageTitle.done' : 'pageTitle.consent');
    },
    [t],
  );
}

/** Under 18 by the birth date typed in step 1; null while it is incomplete. */
function typedMinor(drafts: Drafts): boolean | null {
  const { day, month, year } = drafts.name.birthDate;
  const today = todayIn(PLATFORM_TIME_ZONE, new Date());
  const birth = parseBirthDate(day, month, year, today);
  return birth.ok ? isMinorOn(birth.date, today) : null;
}

// ── Pictures ──────────────────────────────────────────────────────────

const PURPOSES: readonly PicturePurpose[] = ['avatar', 'cover'];

function withStatus(
  state: OnboardingState,
  purpose: PicturePurpose,
  id: string,
  status: MediaStatus,
): OnboardingState {
  const creator = state.creator;
  const ref = creator?.[purpose];
  if (creator === null || ref?.id !== id) return state;
  return { ...state, creator: { ...creator, [purpose]: { id, status } } };
}

/**
 * Profile and cover picture: uploading, waiting for the worker's check,
 * and what the preview shows meanwhile (the file as chosen).
 */
interface LocalPicture {
  readonly id: string;
  /** An object URL of the file as chosen. */
  readonly url: string;
}

function usePictures(options: {
  server: OnboardingState;
  setServer: (update: (state: OnboardingState) => OnboardingState) => void;
  serverRef: { current: OnboardingState };
  draftsRef: { current: Drafts };
  autosave: (step: SavingStep, body: object) => void;
  csrfToken: string;
}): Pictures {
  const { server, setServer, serverRef, draftsRef, autosave, csrfToken } = options;
  const [uploads, setUploads] = useState<Record<PicturePurpose, UploadPhase>>({
    avatar: { phase: 'idle' },
    cover: { phase: 'idle' },
  });
  const [local, setLocal] = useState<Record<PicturePurpose, LocalPicture | null>>({
    avatar: null,
    cover: null,
  });
  const running = useRef(new Set<Promise<void>>());

  const saved = {
    avatar: server.creator?.avatar ?? null,
    cover: server.creator?.cover ?? null,
  };

  const saveLook = useCallback(
    (change: Partial<Record<PicturePurpose, string | null>>) => {
      const creator = serverRef.current.creator;
      const current = (purpose: PicturePurpose) => {
        const picture = creator?.[purpose] ?? null;
        return hasPicture(picture) ? picture.id : null;
      };
      autosave('look', {
        accentColor: draftsRef.current.color,
        avatarId: 'avatar' in change ? change.avatar : current('avatar'),
        coverId: 'cover' in change ? change.cover : current('cover'),
      });
    },
    [autosave, draftsRef, serverRef],
  );

  const setLocalUrl = useCallback((purpose: PicturePurpose, entry: LocalPicture | null) => {
    setLocal((previous) => {
      const old = previous[purpose];
      if (old !== null && old.url !== entry?.url) URL.revokeObjectURL(old.url);
      return { ...previous, [purpose]: entry };
    });
  }, []);

  const choose = useCallback(
    (purpose: PicturePurpose, file: File) => {
      const creator = serverRef.current.creator;
      if (creator === null) return;
      setUploads((previous) => ({ ...previous, [purpose]: { phase: 'uploading' } }));
      const job = (async () => {
        const result = await uploadPicture({
          creatorId: creator.id,
          purpose,
          file,
          maxBytes: serverRef.current.settings.pictureMaxBytes,
          csrfToken,
        });
        if (!result.ok) {
          setUploads((previous) => ({
            ...previous,
            [purpose]: { phase: 'error', problem: result.problem },
          }));
          return;
        }
        setLocalUrl(purpose, { id: result.media.id, url: URL.createObjectURL(file) });
        setUploads((previous) => ({ ...previous, [purpose]: { phase: 'idle' } }));
        setServer((state) =>
          state.creator === null
            ? state
            : { ...state, creator: { ...state.creator, [purpose]: result.media } },
        );
        saveLook({ [purpose]: result.media.id });
      })();
      running.current.add(job);
      void job.finally(() => running.current.delete(job));
    },
    [csrfToken, saveLook, serverRef, setLocalUrl, setServer],
  );

  const remove = useCallback(
    (purpose: PicturePurpose) => {
      setLocalUrl(purpose, null);
      setUploads((previous) => ({ ...previous, [purpose]: { phase: 'idle' } }));
      setServer((state) =>
        state.creator === null
          ? state
          : { ...state, creator: { ...state.creator, [purpose]: null } },
      );
      saveLook({ [purpose]: null });
    },
    [saveLook, setLocalUrl, setServer],
  );

  // The worker checks an upload in the background; ask until it is done.
  const creatorId = server.creator?.id;
  const avatarKey = saved.avatar === null ? '' : `${saved.avatar.id}:${saved.avatar.status}`;
  const coverKey = saved.cover === null ? '' : `${saved.cover.id}:${saved.cover.status}`;
  useEffect(() => {
    if (creatorId === undefined) return;
    const pending = PURPOSES.flatMap((purpose) => {
      const picture = serverRef.current.creator?.[purpose] ?? null;
      return picture !== null &&
        (picture.status === 'processing' || picture.status === 'awaiting_upload')
        ? [{ purpose, id: picture.id }]
        : [];
    });
    if (pending.length === 0) return;
    let tries = 0;
    let stopped = false;
    const timer = setInterval(() => {
      tries += 1;
      if (tries > PICTURE_POLL_TRIES) clearInterval(timer);
      for (const { purpose, id } of pending) {
        void callApi<{ status: MediaStatus; rejection: string | null }>(
          `/v1/creators/${creatorId}/media/${id}`,
        ).then((result) => {
          if (stopped || !result.ok) return;
          const { status, rejection } = result.data;
          if (status === 'processing' || status === 'awaiting_upload') return;
          setServer((state) => withStatus(state, purpose, id, status));
          if (status === 'rejected') {
            setUploads((previous) => ({
              ...previous,
              [purpose]: { phase: 'error', problem: rejectionProblem(rejection) },
            }));
            setLocalUrl(purpose, null);
            saveLook({ [purpose]: null });
          }
        });
      }
    }, PICTURE_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [avatarKey, coverKey, creatorId, saveLook, serverRef, setLocalUrl, setServer]);

  // Chosen files are shown from memory; give that back when leaving.
  const localRef = useRef(local);
  useEffect(() => {
    localRef.current = local;
  }, [local]);
  useEffect(
    () => () => {
      for (const entry of Object.values(localRef.current)) {
        if (entry !== null) URL.revokeObjectURL(entry.url);
      }
    },
    [],
  );

  const shownFor = (purpose: PicturePurpose): string | null => {
    const picture = saved[purpose];
    if (!hasPicture(picture)) return null;
    const mine = local[purpose];
    if (mine !== null && mine.id === picture.id) return mine.url;
    if (picture.status === 'ready' && creatorId !== undefined) {
      return pictureUrl(creatorId, purpose, picture.id);
    }
    return null;
  };

  return {
    uploads,
    saved,
    shown: { avatar: shownFor('avatar'), cover: shownFor('cover') },
    choose,
    remove,
    settled: async () => {
      await Promise.all([...running.current]);
    },
  };
}
