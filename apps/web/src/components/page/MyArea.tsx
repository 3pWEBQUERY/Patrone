'use client';

import {
  FAQ_MAX_ENTRIES,
  FIXED_SECTION,
  moveSection,
  placeSection,
  PAGE_ABOUT_MAX_LENGTH,
  PAGE_NAME_MAX_LENGTH,
  PAGE_NAME_MIN_LENGTH,
  PAGE_TAGLINE_MAX_LENGTH,
  singleLine,
  PINNED_POSTS_MAX,
  TIP_SETS,
  tipSetAmounts,
  withoutSection,
  withSection,
  type PageFont,
  type PageMode,
  type PageSection,
  type StudioArea,
  type TipSetId,
} from '@aera/domain';
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  Spinner,
  TextButton,
  ToastProvider,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { callApi, type ApiCall, type ApiResult } from '../../auth/api';
import { priceText as plainAmount, type MediaRef, type MediaStatus } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import { PICTURE_TYPES, type PagePicturePurpose, type PicturePurpose } from '../onboarding/upload';
import { Studio, type DiscoveryChange, type StudioDialog } from '../studio/Studio';
import {
  placeOfPath,
  placePath,
  postEditorPath,
  type EditedPost,
  type StudioView,
} from '../studio/model';
import { useLiveInboxTask } from '../inbox/StudioInbox';
import type { EditedPostSaved } from '../studio/editor';
import { LeaveEditorDialog, type StudioPostActions } from '../studio/PostEditor';
import { isTransient, useSaving, type TrackOptions } from '../saving';
import { Bell } from '../bell/Bell';
import { CreatorBar, type Mode } from './CreatorBar';
import { Avatar, Calls, Cover, FanPage, Figures, MadeWith, Tabs, TypesLine } from './FanPage';
import {
  accentStyle,
  clip,
  editorCalls,
  headFigures,
  lengthOf,
  madeWithShown,
  MY_AREA_PATH,
  oneLine,
  pageHost,
  sectionAnchor,
  type GlassSettings,
  type PageEditorView,
  type PostEditView,
  type PostPageView,
  type PublicPageView,
  visibleSections,
} from './model';
import { DeviceSwitch, PageSide, type Device, type Selected } from './PageSide';
import { ClosingTierCard, ProductCard, TierCard } from './OfferCards';
import { ProductDialog, TierDialog } from './OfferDialogs';
import { priceText, type ProductBody, type TierBody } from './offers';
import type { CollectionBody } from './collections';
import { CollectionsDialog, type CollectionActions } from './CollectionsDialog';
import { GlassDialog } from './GlassDialog';
import { ClosureDialog, WithdrawClosureDialog, type ClosureBody } from './ClosureDialogs';
import type { ClosureStart, ClosureStateView, ClosureView } from './closure';
import { ConsentDialog, LaunchRail, PublishDialog, type NextTarget } from './LaunchRail';
import { LockNotices } from './LockNotices';
import { PayoutDialog } from './PayoutDialog';
import {
  followReturn,
  withoutPayoutReturn,
  type PayoutLinkView,
  type PayoutReturn,
  type PayoutsView,
} from './payouts';
import {
  editorIn,
  pageLink,
  readyToLaunch,
  studioNext,
  withLaunch,
  type StudioNext,
  type TaskAction,
} from './launch';
import { EditorPosts } from './PostCards';
import {
  BulkDialog,
  PostDialog,
  type BulkBody,
  type PostDefaultsBody,
  type TemplateActions,
} from './PostDialog';
import type { PostBodyToSave } from './posts';
import { useMediaChecks } from './useMediaChecks';
import { usePagePictures, usePictureProblem } from './usePagePictures';
import { SeoDialog } from './SeoDialog';
import { FaqDialog } from './FaqDialog';
import { LookDialog } from './LookDialog';
import page from './Page.module.css';
import styles from './MyArea.module.css';

/** Typing is saved once it rests this long (template: saveSoon). */
const TEXT_SAVE_DELAY_MS = 300;

type TextField = 'name' | 'tagline' | 'about';
/** The sections on the page and those of them fans do not see. */
type SectionLayout = Pick<PageEditorView, 'sections' | 'hiddenSections'>;
type Method = NonNullable<ApiCall['method']>;

/** Tiers and products: what the create menu, the sections and the dialogs work on. */
export type OfferKind = 'tier' | 'product';
const OFFER_PATHS: Record<OfferKind, string> = { tier: 'tiers', product: 'products' };
const OFFER_SECTIONS = { tier: 'membership', product: 'shop' } as const;

/** What the offer and post routes change on the page; typed texts stay as they are on screen. */
function withOffers(current: PageEditorView, server: PageEditorView): PageEditorView {
  return {
    ...current,
    sections: server.sections,
    hiddenSections: server.hiddenSections,
    currency: server.currency,
    tiers: server.tiers,
    closingTiers: server.closingTiers,
    products: server.products,
    posts: server.posts,
    postDefaults: server.postDefaults,
    priceTemplates: server.priceTemplates,
    tips: server.tips,
    rates: server.rates,
    glass: server.glass,
    collections: server.collections,
  };
}

/**
 * What a dialog of «Mein Bereich» edits: an offer, a post, several posts at
 * once, the glass, the collections, the search engines' texts; or the steps
 * to going live.
 */
type DialogKind =
  | OfferKind
  | 'post'
  | 'bulk'
  | 'glass'
  | 'collections'
  | 'seo'
  | 'publish'
  | 'consent'
  | 'payout'
  | 'closure'
  | 'withdrawClosure'
  | 'faq'
  | 'look';
type PageChange = Partial<{
  name: string;
  tagline: string;
  about: string;
  accentColor: string;
  avatarId: string | null;
  coverId: string | null;
  logoId: string | null;
  font: PageFont;
  mode: PageMode;
  seoTitle: string;
  seoDescription: string;
  discoverable: boolean;
  city: string;
  madeWith: boolean;
  showMemberCount: boolean;
}>;

export interface MyAreaProps {
  initial: PageEditorView;
  csrfToken: string;
  /** Aera's domain and web address, for the links of the bell (F-96 point 2). */
  platform: { readonly domain: string; readonly webOrigin: string };
  /** A passkey or an authenticator app confirmed this session: needed to publish (F-07). */
  secondFactor: boolean;
  /** Opened as the page in edit mode, or as the studio (/studio/…). */
  initialMode?: 'page' | 'studio';
  /** The studio's area the address asks for. */
  initialArea?: StudioArea;
  /** The post the address opens in «Beitrag bearbeiten» (F-87). */
  initialPost?: EditedPost | null;
  /** Back from the payment provider's pages (`?auszahlung=…`). */
  payoutReturn?: PayoutReturn | null;
}

/**
 * «Mein Bereich» (PRD MB-1 to MB-4, MB-7, S-1, S-3, S-4 colour): the page in
 * edit mode, exactly as fans will see it, the studio (SN-1 to SN-3), and the
 * same page as a fan sees it. As in the template, the three are modes of one
 * view: the studio opens the same dialogs as the page.
 */
export function MyArea(props: MyAreaProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Editor {...props} />
    </ToastProvider>
  );
}

function Editor({
  initial,
  csrfToken,
  platform,
  secondFactor,
  initialMode = 'page',
  initialArea = 'start',
  initialPost = null,
  payoutReturn = null,
}: MyAreaProps) {
  const t = useTranslations('page');
  const toolsT = useTranslations('page.tools');
  const studioT = useTranslations('studio');
  const offerT = useTranslations('offers');
  const postT = useTranslations('posts');
  const glassT = useTranslations('glass');
  const format = useFormatter();
  const toast = useToast();
  const general = useGeneralError();
  const [view, setView] = useState(initial);
  const [about, setAbout] = useState(initial.about);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [studioArea, setStudioArea] = useState<StudioArea>(initialArea);
  // «Forenthema» in «Erstellen» asks the studio's forum for «Thema erstellen» (F-94).
  const [topicWanted, setTopicWanted] = useState(false);
  const [channelsWanted, setChannelsWanted] = useState(false);
  const [studioPost, setStudioPost] = useState<EditedPost | null>(initialPost);
  // «Beitrag bearbeiten» holds changes not saved yet: leaving asks first (F-87).
  const editorDirty = useRef(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  /** Does what leaves the editor, once its changes may go. */
  const guarded = useCallback((action: () => void) => {
    if (editorDirty.current) setLeaving(() => action);
    else action();
  }, []);
  const onEditorDirty = useCallback((dirty: boolean) => {
    editorDirty.current = dirty;
  }, []);
  const [fan, setFan] = useState<PublicPageView | null>(null);
  const [loadingFan, setLoadingFan] = useState(false);
  const saving = useSaving();
  const { track } = saving;
  const { creatorId } = view;
  const base = `/v1/creators/${creatorId}/page`;

  useEffect(() => {
    document.title =
      mode === 'studio'
        ? studioT('metaTitle', { name: view.name })
        : t('metaTitle', { name: view.name });
  }, [t, studioT, view.name, mode]);

  // ── Saving: one request after the other, in the order of the changes ──
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const request = useCallback(
    <T,>(
      path: string,
      method: Method,
      body?: object,
      options: TrackOptions = {},
    ): Promise<ApiResult<T>> => {
      const job = () =>
        callApi<T>(path, { method, csrfToken, ...(body === undefined ? {} : { body }) });
      const run = queue.current.then(() => track(job, options));
      queue.current = run;
      return run.then((result) => {
        if (result.ok) {
          // Every change can tick off an item of the checklist (MB-6).
          const server = editorIn(result.data);
          if (server !== null) setView((current) => withLaunch(current, server));
        }
        return result;
      });
    },
    [csrfToken, track],
  );

  /**
   * Saves and tells about a failure in a toast; a save on its own that lost
   * the connection is told next to the wordmark instead (F-32).
   */
  const send = useCallback(
    (
      path: string,
      method: Method,
      body?: object,
      options: TrackOptions = {},
    ): Promise<ApiResult<PageEditorView>> =>
      request<PageEditorView>(path, method, body, options).then((result) => {
        if (!result.ok && !(options.autosave !== undefined && isTransient(result))) {
          toast.show(general(result.code));
        }
        return result;
      }),
    [general, request, toast],
  );

  /** Saves page fields; the texts being typed stay as they are on screen. */
  const patch = useCallback(
    async (change: PageChange, options: TrackOptions = {}): Promise<boolean> => {
      const result = await send(base, 'PATCH', change, options);
      if (result.ok) {
        const server = result.data;
        setView((current) => ({
          ...current,
          accentColor: server.accentColor,
          avatar: server.avatar,
          cover: server.cover,
          discovery: server.discovery,
          madeWith: server.madeWith,
          showMemberCount: server.showMemberCount,
          figures: server.figures,
        }));
      }
      return result.ok;
    },
    [base, send],
  );

  // Texts are saved once typing rests, and at once when the field is left.
  const pendingText = useRef<Partial<Record<TextField, string>>>({});
  const textTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flushAgain = useRef<() => void>(() => undefined);
  const flushText = useCallback(() => {
    clearTimeout(textTimer.current);
    const change = pendingText.current;
    pendingText.current = {};
    if (Object.keys(change).length === 0) return;
    void patch(change, {
      autosave: {
        key: 'text',
        // F-32: «Erneut versuchen» sends what failed, under anything typed since.
        retry: () => {
          pendingText.current = { ...change, ...pendingText.current };
          flushAgain.current();
        },
      },
    });
  }, [patch]);
  useEffect(() => {
    flushAgain.current = flushText;
  }, [flushText]);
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

  /** The address follows the mode: /studio/… for the studio, /mein-bereich otherwise. */
  function address(path: string, replace = false) {
    if (window.location.pathname === path) return;
    if (replace) window.history.replaceState(null, '', path);
    else window.history.pushState(null, '', path);
  }

  function changeMode(next: Mode) {
    if (next === mode || loadingFan) return;
    guarded(() => void switchMode(next));
  }

  async function switchMode(next: Mode) {
    if (next === 'page') {
      setMode('page');
      address(MY_AREA_PATH);
      window.scrollTo(0, 0);
      toast.announce(t('modePageAnnounce'));
      return;
    }
    if (next === 'studio') {
      flushText();
      setMode('studio');
      address(placePath({ area: studioArea, post: studioPost }));
      window.scrollTo(0, 0);
      toast.announce(t('modeStudioAnnounce'));
      return;
    }
    // Fans see what the server hands out, after every change is saved.
    flushText();
    setLoadingFan(true);
    await queue.current;
    // Template: the fan view starts as someone who is not a member.
    const result = await fanAs('guest');
    setLoadingFan(false);
    if (result === null) return;
    setViewer('guest');
    setShownAs('guest');
    setFan(result);
    setMode('fan');
    address(MY_AREA_PATH);
    window.scrollTo(0, 0);
    toast.announce(t('modeFanAnnounce'));
  }

  // ── Studio (SN-1): each area has its own address ─────────────────────
  // The editor's address, for coming back to it when leaving waits for an answer.
  const editorPath = useRef<string | null>(null);
  useEffect(() => {
    editorPath.current =
      mode === 'studio' && studioPost !== null ? postEditorPath(studioPost) : null;
  }, [mode, studioPost]);
  const goPlace = useCallback((area: StudioArea, post: EditedPost | null, replace: boolean) => {
    setStudioArea(area);
    setStudioPost(post);
    const path = placePath({ area, post });
    if (window.location.pathname !== path) {
      if (replace) window.history.replaceState(null, '', path);
      else window.history.pushState(null, '', path);
    }
    if (!replace) window.scrollTo(0, 0);
  }, []);
  const goArea = useCallback(
    (next: StudioArea, replace = false) => {
      // Correcting the address leaves the editor alone; going elsewhere asks first.
      if (replace) goPlace(next, next === 'content' ? studioPost : null, true);
      else guarded(() => goPlace(next, null, false));
    },
    [goPlace, guarded, studioPost],
  );
  /** «Beitrag bearbeiten» for a post, or back to «Inhalte» (null). */
  const goPost = useCallback(
    (post: EditedPost | null, replace = false) => {
      // A new post that got its id has nothing to leave.
      if (replace) goPlace('content', post, true);
      else guarded(() => goPlace('content', post, false));
    },
    [goPlace, guarded],
  );

  // Back and forward move between the modes and areas they left.
  useEffect(() => {
    const apply = (pathname: string) => {
      const place = placeOfPath(pathname);
      if (place !== null) {
        setStudioArea(place.area);
        setStudioPost(place.post);
        setMode('studio');
      } else if (pathname === MY_AREA_PATH) {
        setMode((current) => (current === 'studio' ? 'page' : current));
      }
    };
    const onPop = () => {
      const target = window.location.pathname;
      if (!editorDirty.current) {
        apply(target);
        return;
      }
      // The editor stays until its changes may go; the address follows the choice.
      const editor = editorPath.current;
      if (editor !== null) window.history.pushState(null, '', editor);
      setLeaving(() => () => {
        window.history.pushState(null, '', target);
        apply(target);
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // «Ansehen als» (V-5): a guest, or a member of one of the tiers. The choice
  // shows at once; the view it belongs to changes only with the server's answer.
  const [viewer, setViewer] = useState('guest');
  const [shownAs, setShownAs] = useState('guest');
  const lastViewer = useRef(0);

  async function fanAs(as: string): Promise<PublicPageView | null> {
    const query = new URLSearchParams({ as });
    const result = await callApi<PublicPageView>(
      `/v1/pages/${encodeURIComponent(view.address)}?${query.toString()}`,
    );
    if (result.ok) return result.data;
    toast.show(general(result.code));
    return null;
  }

  async function viewAs(next: string) {
    setViewer(next);
    // Only the latest choice counts when the answers cross.
    const call = ++lastViewer.current;
    const result = await fanAs(next);
    if (call !== lastViewer.current) return;
    if (result === null) {
      setViewer(shownAs);
      return;
    }
    setShownAs(next);
    setFan(result);
    const tier = view.tiers.find((one) => one.id === next);
    toast.announce(
      tier === undefined
        ? postT('viewGuestAnnounce')
        : tier.kind === 'free'
          ? postT('viewFollowerAnnounce')
          : postT('viewMemberAnnounce'),
    );
  }

  useLayoutEffect(() => {
    if (mode !== 'fan' || fanbar.current === null) return;
    area.current?.style.setProperty('--fanbar-h', `${fanbar.current.offsetHeight}px`);
  }, [mode]);

  // ── Pictures and colour ─────────────────────────────────────────────
  const problemText = usePictureProblem(view.settings.pictureMaxBytes);
  const attach = useCallback(
    (purpose: PagePicturePurpose, media: MediaRef | null) => {
      setView((current) => ({ ...current, [purpose]: media }));
      const id = media?.id ?? null;
      return patch(
        purpose === 'avatar'
          ? { avatarId: id }
          : purpose === 'cover'
            ? { coverId: id }
            : { logoId: id },
      );
    },
    [patch],
  );
  const checked = useCallback((purpose: PagePicturePurpose, id: string, status: MediaStatus) => {
    setView((current) => {
      const picture = current[purpose];
      return picture?.id === id ? { ...current, [purpose]: { id, status } } : current;
    });
  }, []);
  const onPictureSaved = useCallback(
    (purpose: PagePicturePurpose) => toast.show(t(`${purpose}Saved`)),
    [t, toast],
  );
  const onPictureProblem = useCallback(
    (problem: Parameters<typeof problemText>[0]) => toast.show(problemText(problem)),
    [problemText, toast],
  );
  const pictures = usePagePictures({
    creatorId,
    saved: { avatar: view.avatar, cover: view.cover, logo: view.logo },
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

  /** Font and mode of the page (F-38): saved at once, as the colours are. */
  function chooseLook(change: { font: PageFont } | { mode: PageMode }) {
    setView((current) => ({ ...current, ...change }));
    void patch(change).then((ok) => {
      if (ok) toast.announce(t('lookSaved'));
    });
  }

  /** The studio's card «Entdecken»: the switch moves at once, back if the server refuses. */
  const changeDiscovery = useCallback(
    async (change: DiscoveryChange): Promise<boolean> => {
      const listed = change.discoverable;
      if (listed !== undefined) {
        setView((current) => ({ ...current, discovery: { ...current.discovery, listed } }));
      }
      const ok = await patch(change);
      if (!ok && listed !== undefined) {
        setView((current) => ({
          ...current,
          discovery: { ...current.discovery, listed: !listed },
        }));
      }
      return ok;
    },
    [patch],
  );

  /** «Betrieben mit Aera» on or off (F-12); the switch moves at once. */
  const changeMadeWith = useCallback(
    async (shown: boolean): Promise<boolean> => {
      setView((current) => ({ ...current, madeWith: shown }));
      const ok = await patch({ madeWith: shown });
      if (!ok) setView((current) => ({ ...current, madeWith: !shown }));
      return ok;
    },
    [patch],
  );

  /** The number of members in the head of the page (F-91 point 1); the switch moves at once. */
  const changeMemberCount = useCallback(
    async (shown: boolean): Promise<boolean> => {
      setView((current) => ({ ...current, showMemberCount: shown }));
      const ok = await patch({ showMemberCount: shown });
      if (!ok) setView((current) => ({ ...current, showMemberCount: !shown }));
      return ok;
    },
    [patch],
  );

  // ── Sections (MB-2) ─────────────────────────────────────────────────
  const [flash, setFlash] = useState<PageSection | null>(null);
  /** The part of the page the side column and the dashed frame show (F-91). */
  const [selected, setSelected] = useState<Selected | null>(null);
  /** The preview's width: the page on a large screen or on a phone (F-91). */
  const [device, setDevice] = useState<Device>('desktop');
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

  /**
   * Section changes still on their way, and the order the server holds. The
   * saves go one after the other; the screen shows the newest change until
   * the last of them is answered, so an older answer cannot take it back.
   */
  const sectionSaves = useRef<{ pending: number; held: SectionLayout }>({
    pending: 0,
    held: { sections: [], hiddenSections: [] },
  });

  /**
   * Puts the sections in this order, with these hidden from fans (F-91);
   * undoes it on screen if that fails. Left out, the hidden ones stay as
   * they are, less those no longer on the page.
   */
  async function arrange(
    next: readonly PageSection[],
    hidden: readonly PageSection[] = view.hiddenSections,
  ): Promise<boolean> {
    const saves = sectionSaves.current;
    if (saves.pending === 0) {
      saves.held = { sections: view.sections, hiddenSections: view.hiddenSections };
    }
    saves.pending += 1;
    flip.capture();
    const hiddenSections = [...new Set(hidden)].filter((section) => next.includes(section));
    setView((current) => ({ ...current, sections: next, hiddenSections }));
    const result = await send(`${base}/sections`, 'PUT', {
      sections: next,
      hidden: hiddenSections,
    });
    saves.pending -= 1;
    if (result.ok) {
      saves.held = {
        sections: result.data.sections,
        hiddenSections: result.data.hiddenSections,
      };
    }
    if (saves.pending === 0) setView((current) => ({ ...current, ...saves.held }));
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

  /** Takes a section off the page: its area goes off, its content stays (MB-2). */
  function hide(section: PageSection) {
    const index = view.sections.indexOf(section);
    const hiddenBefore = view.hiddenSections;
    const next = withoutSection(view.sections, section);
    if (selected === section) setSelected(null);
    focusNext.current = ['[data-add-toggle]', '[data-name]'];
    void arrange(next).then((ok) => {
      if (!ok) return;
      toast.show(t('hidden', { name: sectionName(section) }), {
        undo: () => void arrange(withSection(next, section, index), hiddenBefore),
      });
    });
  }

  /** The eye (F-91): fans stop or start seeing a section; it stays on the page. */
  function setHidden(section: PageSection, hidden: boolean) {
    const others = view.hiddenSections.filter((other) => other !== section);
    void arrange(view.sections, hidden ? [...others, section] : others).then((ok) => {
      if (!ok) return;
      toast.announce(toolsT(hidden ? 'hiddenToast' : 'shownToast', { name: sectionName(section) }));
    });
  }

  /** Drag or arrow keys in the side column: the section goes to this place. */
  function moveTo(section: PageSection, index: number) {
    const from = view.sections.indexOf(section);
    if (from === -1 || from === index) return;
    const next = placeSection(view.sections, section, index);
    focusNext.current = [`[data-grip="${section}"]`];
    void arrange(next);
    toast.announce(
      t('moved', { name: sectionName(section), position: index + 1, count: next.length }),
    );
  }

  /** Shows a section in the sheet and puts the focus on it. */
  function selectSection(target: Selected) {
    setSelected(target);
    const node =
      target === 'head'
        ? document.querySelector<HTMLElement>('[data-sheet-head]')
        : document.getElementById(sectionAnchor(target));
    if (node === null) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  function add(section: PageSection) {
    focusNext.current = [`[data-grip="${section}"]`];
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
    // The same whole amounts in the currency of the tips (F-40).
    const amounts = tipSetAmounts(id, view.tips.currency);
    setView((current) => ({
      ...current,
      tips: { ...current.tips, amounts, tipSet: id },
    }));
    void send(`${base}/tips`, 'PUT', { tipSet: id }).then((result) => {
      setView((current) => ({ ...current, tips: result.ok ? result.data.tips : before }));
    });
  }

  /** The studio suggests the currency of the payout account's country (F-39). */
  async function changeMainCurrency(code: string): Promise<boolean> {
    const result = await send(`/v1/creators/${creatorId}/currency`, 'PUT', { currency: code });
    if (!result.ok) return false;
    showOffers(result.data);
    toast.show(offerT('mainCurrencySaved', { currency: code }));
    return true;
  }

  // ── Tiers and products (PRD E-1 to E-6) ───────────────────────────────
  const [dialog, setDialog] = useState<{
    kind: DialogKind;
    id: string | null;
    /** A post the studio's list holds, beyond the page's first ones. */
    post?: PostEditView;
  } | null>(null);
  /** Told once the dialog has closed: the toast would sit behind it. */
  const afterDialog = useRef<{
    message: string;
    /** Flashes once the dialog has closed. */
    section?: PageSection;
    focus?: readonly string[];
    /** Said to screen readers besides the toast. */
    announce?: string;
    /** What the server answered, shown once the dialog has closed over it. */
    apply?: () => void;
    /** Offered with the toast. */
    undo?: () => void;
  } | null>(null);
  const creatorBase = `/v1/creators/${creatorId}`;

  function openDialog(kind: DialogKind, id: string | null, post?: PostEditView) {
    flushText();
    setDialog(post === undefined ? { kind, id } : { kind, id, post });
  }

  /** How many posts are on screen: the routes answer with the first ones only. */
  const shownPosts = useRef(view.posts.posts.length);
  useEffect(() => {
    shownPosts.current = view.posts.posts.length;
  });

  function showOffers(server: PageEditorView) {
    const wanted = shownPosts.current;
    flip.capture();
    setView((current) => withOffers(current, server));
    if (wanted > server.posts.posts.length && server.posts.next !== null) {
      void topUp(server.posts, wanted);
    }
  }

  /** Loads again the posts that were on screen beyond the first ones. */
  async function topUp(first: PostPageView, wanted: number) {
    let posts = [...first.posts];
    let next = first.next;
    while (next !== null && posts.length < wanted) {
      const more = await postsAfter(next);
      if (more === null) break;
      posts = [
        ...posts,
        ...more.posts.filter((post) => !posts.some((entry) => entry.id === post.id)),
      ];
      next = more.next;
    }
    // A later answer of the server wins.
    setView((current) =>
      current.posts === first ? { ...current, posts: { posts, next } } : current,
    );
  }

  async function postsAfter(cursor: string): Promise<PostPageView | null> {
    const query = new URLSearchParams({ cursor });
    const result = await callApi<PostPageView>(`${creatorBase}/posts?${query.toString()}`);
    return result.ok ? result.data : null;
  }

  /** Saves a tier or product from its dialog; null once saved, else the API's code. */
  async function saveOffer(
    kind: OfferKind,
    id: string | null,
    body: TierBody | ProductBody,
    main: string,
  ): Promise<string | null> {
    let message = offerT(kind === 'tier' ? 'tierSaved' : 'productSaved');
    // A new main currency first: the prices are checked against it.
    if (main !== view.currency) {
      const changed = await request<PageEditorView>(`${creatorBase}/currency`, 'PUT', {
        currency: main,
      });
      if (!changed.ok) return changed.code;
      showOffers(changed.data);
      message = `${message} ${offerT('mainCurrencySaved', { currency: main })}`;
    }
    const path = `${creatorBase}/${OFFER_PATHS[kind]}`;
    const result =
      id === null
        ? await request<{ id: string; page: PageEditorView }>(path, 'POST', body).then((created) =>
            created.ok ? { ...created, data: created.data.page } : created,
          )
        : await request<PageEditorView>(`${path}/${id}`, 'PUT', body);
    if (!result.ok) return result.code;
    showOffers(result.data);
    afterDialog.current = { message, section: OFFER_SECTIONS[kind] };
    return null;
  }

  function dialogClosed() {
    setDialog(null);
    const after = afterDialog.current;
    afterDialog.current = null;
    if (after === null) return;
    after.apply?.();
    if (after.focus !== undefined) focusNext.current = after.focus;
    if (after.section !== undefined) setFlash(after.section);
    toast.show(after.message, after.undo === undefined ? undefined : { undo: after.undo });
    if (after.announce !== undefined) toast.announce(after.announce);
  }

  /**
   * Deletes from the dialog, which waits for the answer; null once deleted.
   * A tier with running memberships leaves the page at once, and they end
   * with their paid period (F-63).
   */
  async function deleteOffer(kind: OfferKind, id: string): Promise<string | null> {
    const path = `${creatorBase}/${OFFER_PATHS[kind]}/${id}`;
    // A tier answers with the posts it left without readers: they are drafts
    // again; and with the memberships that end now.
    const result = await request<
      PageEditorView | { page: PageEditorView; demotedPosts: number; endingMemberships: number }
    >(path, 'DELETE');
    if (!result.ok) return result.code;
    const {
      page: server,
      demotedPosts,
      endingMemberships,
    } = 'demotedPosts' in result.data
      ? result.data
      : { page: result.data, demotedPosts: 0, endingMemberships: 0 };
    afterDialog.current = {
      message:
        kind === 'product'
          ? offerT('productDeleted')
          : endingMemberships > 0
            ? offerT('tierDeletedEnding', { count: endingMemberships })
            : demotedPosts > 0
              ? postT('tierDeletedDemoted', { count: demotedPosts })
              : offerT('tierDeleted'),
      // The card with the dialog's button is gone; the focus goes to adding one.
      focus: [`[data-create="${kind}"]`, '[data-name]'],
      apply: () => showOffers(server),
      undo: () =>
        void request<PageEditorView>(`${path}/restore`, 'POST').then((restored) => {
          if (restored.ok) showOffers(restored.data);
          else
            toast.show(
              restored.code === 'free_tier_exists'
                ? offerT('errors.freeTierExists')
                : general(restored.code),
            );
        }),
    };
    return null;
  }

  /** «Stufe behalten»: brings back a tier that runs out, its memberships go on (F-63). */
  async function keepTier(id: string) {
    const result = await request<PageEditorView>(
      `${creatorBase}/${OFFER_PATHS.tier}/${id}/restore`,
      'POST',
    );
    if (!result.ok) {
      toast.show(
        result.code === 'free_tier_exists' ? offerT('errors.freeTierExists') : general(result.code),
      );
      return;
    }
    showOffers(result.data);
    setFlash('membership');
    toast.show(offerT('tierKept'));
  }

  // The worker checks the files of products; the cards say so until it is done.
  useMediaChecks(
    creatorId,
    view.products.flatMap((product) =>
      product.files
        .filter((file) => file.status === 'processing' || file.status === 'awaiting_upload')
        .map((file) => file.id),
    ),
    (id, status) =>
      setView((current) => ({
        ...current,
        products: current.products.map((product) => ({
          ...product,
          files: product.files.map((file) => (file.id === id ? { ...file, status } : file)),
        })),
      })),
  );

  // ── Posts (PRD I-1, I-2, V-1 to V-6) ─────────────────────────────────
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const [bulkIds, setBulkIds] = useState<readonly string[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  /** Saves a post, and the defaults if asked: its id and what to tell, or the API's code. */
  async function storePost(
    id: string | null,
    body: PostBodyToSave,
    defaults: PostDefaultsBody | null,
  ): Promise<EditedPostSaved> {
    const path = `${creatorBase}/posts`;
    const result =
      id === null
        ? await request<{ id: string; page: PageEditorView }>(path, 'POST', body).then((created) =>
            created.ok
              ? { ok: true as const, id: created.data.id, data: created.data.page }
              : created,
          )
        : await request<PageEditorView>(`${path}/${id}`, 'PUT', body).then((saved) =>
            saved.ok ? { ok: true as const, id, data: saved.data } : saved,
          );
    if (!result.ok) return { ok: false, code: result.code };
    showOffers(result.data);
    let message = postT('draftSaved');
    if (body.status === 'published') message = postT('published');
    if (body.status === 'scheduled' && body.publishAt !== null) {
      message = postT('scheduled', {
        date: format.dateTime(new Date(body.publishAt), { dateStyle: 'long', timeStyle: 'short' }),
      });
    }
    // The post is saved either way; a refused default is only told.
    if (defaults !== null) {
      const saved = await request<PageEditorView>(`${creatorBase}/post-defaults`, 'PUT', defaults);
      if (saved.ok) showTemplates(saved.data);
      else message = `${message} ${general(saved.code)}`;
    }
    return { ok: true, id: result.id, message };
  }

  /** Saves a post from its dialog; null once saved. */
  async function savePost(
    id: string | null,
    body: PostBodyToSave,
    defaults: PostDefaultsBody | null,
  ): Promise<string | null> {
    const saved = await storePost(id, body, defaults);
    if (!saved.ok) return saved.code;
    afterDialog.current = { message: saved.message, section: 'posts' };
    return null;
  }

  function showTemplates(server: PageEditorView) {
    setView((current) => ({
      ...current,
      postDefaults: server.postDefaults,
      priceTemplates: server.priceTemplates,
    }));
  }

  const templateActions: TemplateActions = {
    save: async (body) => {
      const result = await request<{ id: string; page: PageEditorView }>(
        `${creatorBase}/price-templates`,
        'POST',
        body,
      );
      if (!result.ok) return { ok: false, code: result.code };
      showTemplates(result.data.page);
      return { ok: true, id: result.data.id };
    },
    remove: async (id) => {
      const result = await request<PageEditorView>(
        `${creatorBase}/price-templates/${id}`,
        'DELETE',
      );
      if (!result.ok) return result.code;
      showTemplates(result.data);
      return null;
    },
  };

  async function deletePost(id: string) {
    const path = `${creatorBase}/posts/${id}`;
    const result = await send(path, 'DELETE');
    if (!result.ok) return;
    focusNext.current = ['[data-create="post"]', '[data-selecting="on"]', '[data-name]'];
    showOffers(result.data);
    toast.show(postT('deleted'), {
      undo: () =>
        void request<PageEditorView>(`${path}/restore`, 'POST').then((restored) => {
          if (restored.ok) showOffers(restored.data);
          else toast.show(general(restored.code));
        }),
    });
  }

  /** Holds a post at the top of «Beiträge» for fans, or lets it go (F-46). */
  async function pinPost(id: string, pinned: boolean) {
    const result = await request<{ pinnedAt: string | null }>(
      `${creatorBase}/posts/${id}/pin`,
      'PUT',
      { pinned },
    );
    if (!result.ok) {
      toast.show(
        result.code === 'pinned_posts_full'
          ? postT('pinnedFull', { max: PINNED_POSTS_MAX })
          : general(result.code),
      );
      return;
    }
    const { pinnedAt } = result.data;
    setView((current) => ({
      ...current,
      posts: {
        ...current.posts,
        posts: current.posts.posts.map((post) => (post.id === id ? { ...post, pinnedAt } : post)),
      },
    }));
    toast.show(postT(pinnedAt === null ? 'unpinnedDone' : 'pinnedDone'));
  }

  async function loadMore() {
    const cursor = view.posts.next;
    if (cursor === null || loadingMore) return;
    setLoadingMore(true);
    const more = await postsAfter(cursor);
    setLoadingMore(false);
    if (more === null) {
      toast.show(general('unknown'));
      return;
    }
    const first = more.posts[0];
    setView((current) =>
      current.posts.next !== cursor
        ? current
        : {
            ...current,
            posts: {
              posts: [
                ...current.posts.posts,
                ...more.posts.filter(
                  (post) => !current.posts.posts.some((entry) => entry.id === post.id),
                ),
              ],
              next: more.next,
            },
          },
    );
    // The first new post takes the focus; «Mehr laden» may be gone.
    if (first !== undefined) focusNext.current = [`[data-post="${first.id}"] button`];
  }

  function selecting(on: boolean) {
    setSelection(on ? new Set() : null);
    focusNext.current = on
      ? ['[data-post] input[type="checkbox"]', '[data-selecting="off"]']
      : ['[data-selecting="on"]'];
  }

  function select(id: string, on: boolean) {
    setSelection((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function openBulk() {
    if (selection === null) return;
    setBulkIds(view.posts.posts.filter((post) => selection.has(post.id)).map((post) => post.id));
    openDialog('bulk', null);
  }

  async function saveBulk(body: BulkBody): Promise<string | null> {
    const result = await request<PageEditorView>(`${creatorBase}/posts/bulk`, 'PUT', {
      postIds: bulkIds,
      ...body,
    });
    if (!result.ok) return result.code;
    showOffers(result.data);
    setSelection(null);
    afterDialog.current = {
      message: postT('bulkSaved', { count: bulkIds.length }),
      section: 'posts',
      focus: ['[data-selecting="on"]'],
    };
    return null;
  }

  /** The page's frosted glass (M-7): how strong, which words, what shows. */
  async function saveGlass(glass: GlassSettings): Promise<string | null> {
    const result = await request<PageEditorView>(`${creatorBase}/page/glass`, 'PUT', glass);
    if (!result.ok) return result.code;
    showOffers(result.data);
    afterDialog.current = {
      message: glassT('saved'),
      section: 'posts',
      focus: ['[data-glass="open"]'],
    };
    return null;
  }

  /** The collections of posts (I-5); each answers the page, as the post routes do. */
  const collectionActions: CollectionActions = {
    create: async (body: CollectionBody) => {
      const result = await request<{ id: string; page: PageEditorView }>(
        `${creatorBase}/collections`,
        'POST',
        body,
      );
      if (!result.ok) return result.code;
      showOffers(result.data.page);
      return null;
    },
    update: async (id, body) => {
      const result = await request<PageEditorView>(`${creatorBase}/collections/${id}`, 'PUT', body);
      if (!result.ok) return result.code;
      showOffers(result.data);
      return null;
    },
    remove: async (id) => {
      const result = await request<PageEditorView>(`${creatorBase}/collections/${id}`, 'DELETE');
      if (!result.ok) return result.code;
      showOffers(result.data);
      return null;
    },
    restore: async (id) => {
      const result = await request<PageEditorView>(
        `${creatorBase}/collections/${id}/restore`,
        'POST',
      );
      if (!result.ok) return result.code;
      showOffers(result.data);
      return null;
    },
    order: async (id, postIds) => {
      const result = await request<PageEditorView>(
        `${creatorBase}/collections/${id}/order`,
        'PUT',
        { postIds },
      );
      if (!result.ok) return result.code;
      showOffers(result.data);
      return null;
    },
  };

  // ── Going live (PRD MB-5 to MB-9, S-6) ────────────────────────────────
  const launchT = useTranslations('page.launch');
  const publishT = useTranslations('page.publish');
  const seoT = useTranslations('page.seo');
  const closureT = useTranslations('page.closure');
  /** On small screens the rail folds; it opens by itself after publishing. */
  const [railOpen, setRailOpen] = useState(false);
  const [beat, setBeat] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  /** What letting the page run out means, as the dialog «Seite offline nehmen?» shows it. */
  const [closureStart, setClosureStart] = useState<ClosureStart | null>(null);
  /**
   * The closure the dialog «Seite online lassen?» was opened for: once taken
   * back, the launch view has none, and the dialog must still close itself.
   */
  const [withdrawing, setWithdrawing] = useState<ClosureView | null>(null);
  const coverInput = useRef<HTMLInputElement>(null);

  function runTask(action: TaskAction) {
    switch (action) {
      case 'look': {
        // Template: the cover comes into view, its picture button gets the focus.
        const input = coverInput.current;
        input?.closest('label')?.scrollIntoView({
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          block: 'center',
        });
        input?.focus({ preventScroll: true });
        toast.show(launchT('lookHint'));
        return;
      }
      case 'post':
        // The studio writes posts in «Beitrag bearbeiten» (F-87).
        if (mode === 'studio') goPost('new');
        else openDialog('post', null);
        return;
      case 'tiers':
        openDialog('tier', view.tiers.find((tier) => tier.benefits.length === 0)?.id ?? null);
        return;
      case 'consent':
        openDialog('consent', null);
        return;
      case 'payout':
        setPayoutProblem(null);
        openDialog('payout', null);
        return;
    }
  }

  // ── Back from the payment provider (ON-10) ──────────────────────────
  const [payoutProblem, setPayoutProblem] = useState<string | null>(null);
  /** Counts the syncs with the provider: the studio's income area reloads after each. */
  const [payoutsSynced, setPayoutsSynced] = useState(0);
  const payoutReturnRef = useRef(payoutReturn);
  // While the page is there, it may keep following the account after the way back.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const backFromProvider = useEffectEvent(() => {
    const back = payoutReturnRef.current;
    payoutReturnRef.current = null;
    if (back === null) return;
    // The address loses `?auszahlung=…`, so a reload does not do it again.
    window.history.replaceState(null, '', withoutPayoutReturn(window.location.href));
    const returnTo = mode === 'studio' ? 'studio' : 'page';
    if (back === 'renew') {
      // The link ran out or was used: a new one leads straight back (Stripe's advice).
      void callApi<PayoutLinkView>(`${creatorBase}/payouts/link`, {
        method: 'POST',
        csrfToken,
        body: { country: null, returnTo },
      }).then((result) => {
        if (result.ok) window.location.assign(result.data.url);
        else {
          setPayoutProblem(result.code);
          openDialog('payout', null);
        }
      });
      return;
    }
    const sync = () =>
      callApi<PayoutsView>(`${creatorBase}/payouts/sync`, { method: 'POST', csrfToken });
    /** The studio's income area and the checklist take over the new state. */
    const showPayouts = async () => {
      setPayoutsSynced((count) => count + 1);
      const fresh = await callApi<PageEditorView['launch']>(`${creatorBase}/launch`);
      if (fresh.ok) setView((current) => ({ ...current, launch: fresh.data }));
    };
    void sync().then(async (result) => {
      if (!result.ok) {
        toast.show(launchT('payoutReturn.failed'));
        return;
      }
      await showPayouts();
      // Stripe may take in the details a few seconds later: the page keeps looking.
      await followReturn(
        {
          read: async () => {
            const again = await sync();
            return again.ok ? again.data : null;
          },
          wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          show: () => void showPayouts(),
          say: (notice) => toast.show(launchT(`payoutReturn.${notice}`)),
          alive: () => mounted.current,
        },
        result.data,
      );
    });
  });
  // Once, with the address the page was opened with; the ref keeps a second run out.
  useEffect(() => backFromProvider(), []);

  /** Null once the page is live, else the API's code. */
  async function publish(): Promise<string | null> {
    flushText();
    const result = await request<PageEditorView>(`${base}/publish`, 'POST');
    if (!result.ok) {
      // Something required went missing meanwhile: the checklist says what.
      if (result.code === 'launch_blocked') {
        const fresh = await callApi<PageEditorView['launch']>(`${creatorBase}/launch`, {
          method: 'GET',
          csrfToken,
        });
        if (fresh.ok) setView((current) => ({ ...current, launch: fresh.data }));
      }
      return result.code;
    }
    setRailOpen(true);
    setBeat(false);
    requestAnimationFrame(() => setBeat(true));
    afterDialog.current = { message: publishT('done'), announce: launchT('liveAnnounce') };
    return null;
  }

  /** Takes over the page's state and checklist as the server has them now. */
  async function reloadLaunch() {
    const fresh = await callApi<PageEditorView>(base, { method: 'GET', csrfToken });
    if (fresh.ok) setView((current) => withLaunch(current, fresh.data));
  }

  /**
   * While fans pay, the page runs out instead of going offline at once
   * (section 20a; F-13): opens «Seite offline nehmen?». False when the page
   * can go offline at once.
   */
  async function askClosure(): Promise<boolean> {
    const state = await callApi<ClosureStateView>(`${base}/closure`, { method: 'GET', csrfToken });
    if (!state.ok) return false;
    if (state.data.closure !== null) {
      // Started meanwhile, in another tab or by someone else of the team.
      await reloadLaunch();
      toast.show(closureT('closingAlready'));
      return true;
    }
    if (state.data.start === null || !state.data.start.payingMembers) return false;
    setClosureStart(state.data.start);
    openDialog('closure', null);
    return true;
  }

  async function unpublish() {
    if (unpublishing) return;
    setUnpublishing(true);
    try {
      if (await askClosure()) return;
      const result = await request<PageEditorView>(`${base}/unpublish`, 'POST');
      if (!result.ok) {
        // Someone joined meanwhile: the page runs out instead.
        if (result.code === 'members_active' && (await askClosure())) return;
        toast.show(
          result.code === 'members_active' ? launchT('membersActive') : general(result.code),
        );
        return;
      }
      toast.show(launchT('unpublished'), { undo: republish });
    } finally {
      setUnpublishing(false);
    }
  }

  function republish() {
    void request<PageEditorView>(`${base}/publish`, 'POST').then((again) => {
      if (!again.ok) toast.show(general(again.code));
    });
  }

  /** Null once the page runs out (or went offline at once), else the API's code. */
  async function startClosure(body: ClosureBody): Promise<string | null> {
    flushText();
    const result = await request<ClosureStateView>(`${base}/closure`, 'POST', body);
    if (result.ok) {
      await reloadLaunch();
      setRailOpen(true);
      afterDialog.current = { message: closureT('started'), announce: closureT('railText') };
      return null;
    }
    if (result.code === 'closing_already') {
      await reloadLaunch();
      afterDialog.current = { message: closureT('closingAlready') };
      return null;
    }
    if (result.code === 'no_paying_members') {
      // The last membership ended meanwhile: the page goes offline at once.
      const offline = await request<PageEditorView>(`${base}/unpublish`, 'POST');
      if (!offline.ok) return offline.code;
      afterDialog.current = { message: closureT('nobodyPays'), undo: republish };
      return null;
    }
    return result.code;
  }

  /** Null once the page stays online (or ran out meanwhile), else the API's code. */
  async function withdrawClosure(): Promise<string | null> {
    const result = await request<ClosureStateView>(`${base}/closure`, 'DELETE');
    if (!result.ok && result.code !== 'not_closing') return result.code;
    await reloadLaunch();
    afterDialog.current = { message: result.ok ? closureT('withdrawn') : closureT('notClosing') };
    return null;
  }

  function copyLink() {
    const link = pageLink(view.address, view.settings.domain, window.location.origin);
    const copied =
      navigator.clipboard?.writeText(link) ?? Promise.reject(new Error('no clipboard'));
    copied.then(
      () => toast.show(launchT('copied')),
      () => toast.show(launchT('copyFailed', { link })),
    );
  }

  /** Null once saved, else the API's code. */
  async function saveSeo(seo: PageEditorView['seo']): Promise<string | null> {
    const result = await request<PageEditorView>(base, 'PATCH', {
      seoTitle: seo.title,
      seoDescription: seo.description,
    });
    if (!result.ok) return result.code;
    const server = result.data;
    setView((current) => ({ ...current, seo: server.seo }));
    afterDialog.current = { message: seoT('saved') };
    return null;
  }

  // The worker checks the uploads of posts; the cards say so until it is done.
  useMediaChecks(
    creatorId,
    view.posts.posts.flatMap((post) =>
      post.media
        .filter((media) => media.status === 'processing' || media.status === 'awaiting_upload')
        .map((media) => media.id),
    ),
    (id, status) =>
      setView((current) => ({
        ...current,
        posts: {
          ...current.posts,
          posts: current.posts.posts.map((post) => ({
            ...post,
            media: post.media.map((media) => (media.id === id ? { ...media, status } : media)),
          })),
        },
      })),
  );

  const editedPost =
    dialog?.kind === 'post'
      ? (dialog.post ?? view.posts.posts.find((post) => post.id === dialog.id))
      : undefined;
  const editedTier = view.tiers.find((tier) => dialog?.kind === 'tier' && tier.id === dialog.id);
  const editedProduct = view.products.find(
    (product) => dialog?.kind === 'product' && product.id === dialog.id,
  );
  // ── The FAQ (S-3, F-05) ──────────────────────────────────────────────
  const faqBase = `${base}/faq`;

  /** Saves a question from its dialog; null once saved, else the API's code. */
  async function saveFaq(id: string | null, question: string, answer: string) {
    const result =
      id === null
        ? await request<{ id: string; page: PageEditorView }>(faqBase, 'POST', {
            question,
            answer,
          }).then((created) => (created.ok ? { ...created, data: created.data.page } : created))
        : await request<PageEditorView>(`${faqBase}/${id}`, 'PUT', { question, answer });
    if (!result.ok) return result.code;
    const faq = result.data.faq;
    afterDialog.current = {
      message: t('faq.saved'),
      section: 'faq',
      apply: () => setView((current) => ({ ...current, faq })),
    };
    return null;
  }

  async function deleteFaq(id: string) {
    const result = await request<PageEditorView>(`${faqBase}/${id}`, 'DELETE');
    if (!result.ok) return result.code;
    const faq = result.data.faq;
    afterDialog.current = {
      message: t('faq.deleted'),
      focus: ['[data-create="faq"]'],
      apply: () => setView((current) => ({ ...current, faq })),
    };
    return null;
  }

  function moveFaq(id: string, delta: -1 | 1) {
    const before = view.faq;
    const from = before.findIndex((entry) => entry.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= before.length) return;
    const next = [...before];
    next.splice(to, 0, ...next.splice(from, 1));
    // At the end the button is gone: the focus moves to the other one.
    const again = to > 0 && to < next.length - 1;
    focusNext.current = [`[data-faq-move="${again ? delta : -delta}"][data-faq="${id}"]`];
    setView((current) => ({ ...current, faq: next }));
    toast.announce(t('faq.moved'));
    void send(`${faqBase}/${id}/move`, 'POST', { delta }).then((result) => {
      setView((current) => ({ ...current, faq: result.ok ? result.data.faq : before }));
    });
  }

  function deleteEdited(kind: OfferKind): Promise<string | null> {
    const id = dialog?.id;
    return id === null || id === undefined ? Promise.resolve(null) : deleteOffer(kind, id);
  }

  // ── Studio: the same dialogs, tasks and settings as the page ─────────
  /** Posts in «Beitrag bearbeiten» (F-87): saved and deleted as from the page's dialog. */
  const postActions: StudioPostActions = {
    save: async (id, body, defaults) => {
      const saved = await storePost(id, body, defaults);
      if (saved.ok) toast.show(saved.message);
      return saved;
    },
    templates: templateActions,
    remove: (id) => {
      editorDirty.current = false;
      goPost(null);
      void deletePost(id);
    },
  };

  function openFromStudio(request: StudioDialog) {
    switch (request.kind) {
      case 'collections':
        openDialog('collections', null);
        return;
      case 'look':
        openDialog('look', null);
        return;
      case 'tier':
      case 'product':
        openDialog(request.kind, request.id);
    }
  }

  // The cover is on the page: that task goes there first (template: runTask).
  const pageTask = useRef<TaskAction | null>(null);
  function taskFromStudio(action: TaskAction) {
    if (action !== 'look') {
      runTask(action);
      return;
    }
    pageTask.current = action;
    setMode('page');
    address(MY_AREA_PATH);
  }
  useEffect(() => {
    const action = pageTask.current;
    if (mode !== 'page' || action === null) return;
    pageTask.current = null;
    runTask(action);
  });

  /** A function was switched in the studio: its section came or went on the page. */
  async function reloadPage() {
    const result = await callApi<PageEditorView>(base);
    if (!result.ok) return;
    const server = result.data;
    setView((current) => withLaunch(withOffers(current, server), server));
  }

  // ── «Als Nächstes» beside the live page (F-91) ──────────────────────
  const [next, setNext] = useState<StudioNext | null>(null);
  const live = view.status === 'live';
  useEffect(() => {
    if (mode !== 'page' || !live) return;
    let gone = false;
    void callApi<StudioView>(`/v1/creators/${creatorId}/studio`).then((result) => {
      if (!gone && result.ok) setNext(studioNext(result.data));
    });
    return () => {
      gone = true;
    };
  }, [mode, live, creatorId]);
  // Paid messages come and go while the page is open (F-73 point 10).
  useLiveInboxTask(creatorId, mode === 'page' && live && next !== null, (open) =>
    setNext((current) => (current === null ? null : { ...current, inbox: open.count })),
  );

  /** «Forenthema» in «Erstellen»: «Thema erstellen» in the studio's forum (F-94). */
  function startTopic() {
    guarded(() => {
      flushText();
      setMode('studio');
      goPlace('community', null, false);
      setTopicWanted(true);
    });
  }

  function openNext(target: NextTarget) {
    guarded(() => {
      flushText();
      setMode('studio');
      if (target.kind === 'post') goPlace('content', { id: target.postId }, false);
      else goPlace(target.kind === 'inbox' ? 'community' : 'start', null, false);
      toast.announce(t('modeStudioAnnounce'));
    });
  }

  /** What «Bearbeiten» on a section offers besides removing it (F-91). */
  function sectionActions(section: PageSection): SectionAction[] {
    switch (section) {
      case 'about':
        return [
          {
            label: toolsT('aboutText'),
            run: () => document.querySelector<HTMLElement>('[data-about]')?.focus(),
          },
        ];
      case 'membership':
        return [{ label: toolsT('addTier'), run: () => openDialog('tier', null) }];
      case 'posts':
        return [{ label: toolsT('writePost'), run: () => openDialog('post', null) }];
      case 'shop':
        return [{ label: toolsT('addProduct'), run: () => openDialog('product', null) }];
      case 'faq':
        return [{ label: toolsT('addFaq'), run: () => openDialog('faq', null) }];
      default:
        return [];
    }
  }

  // ── View ────────────────────────────────────────────────────────────
  const host = pageHost(view.address, view.settings.domain);
  const sheetBar = (
    <div className={page.sheetBar}>
      <p className={page.address}>
        <Icon name="lock" />
        <span>{host}</span>
      </p>
      <p className={page.hint}>{t('sheetHint')}</p>
    </div>
  );

  return (
    <div className={styles.area} data-mode={mode} ref={area} style={accentStyle(view.accentColor)}>
      {/* The switch moves at once; the sheet follows when the fan view has arrived. */}
      <CreatorBar
        mode={loadingFan ? 'fan' : mode}
        onMode={(next) => void changeMode(next)}
        onCreate={(kind) => {
          if (kind === 'topic') startTopic();
          else if (kind === 'post' && mode === 'studio') goPost('new');
          else openDialog(kind, null);
        }}
        forum={view.sections.includes('forum')}
        bell={<Bell csrfToken={csrfToken} platform={platform} tone="dark" />}
        save={saving}
        live={view.status === 'live'}
        // One highlighted action per view: once the page can go live, «Erstellen» steps back.
        quietCreate={view.status === 'draft' && readyToLaunch(view.launch)}
        beat={beat}
      />
      {mode === 'fan' && (
        <div className={styles.fanbar} ref={fanbar}>
          <span>{t('fanbar')}</span>
          <label>
            {postT('viewAs')}
            <select value={viewer} onChange={(event) => void viewAs(event.target.value)}>
              <option value="guest">{postT('viewGuest')}</option>
              {/* A free tier is what followers get (V-5: «als Follower»). */}
              {view.tiers.map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {tier.kind === 'free'
                    ? postT('viewFollower')
                    : postT('viewMember', { name: tier.name })}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.fanbarDevice}>
            <DeviceSwitch device={device} onDevice={setDevice} compact />
          </div>
        </div>
      )}
      <main id="main">
        {mode !== 'fan' && (
          <LockNotices
            creatorId={view.creatorId}
            version={`${view.posts.posts.length}:${view.products.length}`}
          />
        )}
        {mode === 'studio' ? (
          <Studio
            view={view}
            area={studioArea}
            csrfToken={csrfToken}
            secondFactor={secondFactor}
            onArea={goArea}
            onOpen={openFromStudio}
            post={studioPost}
            onPost={goPost}
            postActions={postActions}
            onDirty={onEditorDirty}
            onTask={taskFromStudio}
            onTipSet={chooseTipSet}
            onMainCurrency={changeMainCurrency}
            onColor={chooseColor}
            onDiscovery={changeDiscovery}
            onMadeWith={changeMadeWith}
            onMemberCount={changeMemberCount}
            onCopy={copyLink}
            onPage={() => void changeMode('page')}
            onAreasChanged={() => void reloadPage()}
            payoutsSynced={payoutsSynced}
            startTopic={topicWanted}
            onTopicStarted={() => setTopicWanted(false)}
            openChannels={channelsWanted}
            onChannelsOpened={() => setChannelsWanted(false)}
          />
        ) : (
          <div
            className={styles.work}
            data-rail={mode === 'page' || undefined}
            data-side={mode === 'page' || undefined}
            aria-busy={loadingFan || undefined}
          >
            {mode === 'page' && (
              <PageSide
                name={view.name}
                host={host}
                sections={view.sections}
                hidden={view.hiddenSections}
                selected={selected}
                onSelect={selectSection}
                onMoveTo={moveTo}
                onHidden={setHidden}
                onAdd={add}
                color={view.accentColor}
                onColor={chooseColor}
                coverPresent={view.cover !== null}
                coverBusy={pictures.busy.cover}
                avatarBusy={pictures.busy.avatar}
                onPicture={(purpose, file) => pictures.choose(purpose, file)}
                onLook={() => openDialog('look', null)}
                device={device}
                onDevice={setDevice}
              />
            )}
            {mode === 'fan' && fan !== null ? (
              <FanPage
                page={fan}
                foot={<MadeWith home="/" shown={fan.madeWith} />}
                as={shownAs}
                device={device}
              />
            ) : (
              <article
                className={page.sheet}
                aria-label={t('sheetLabel')}
                data-font={view.font}
                data-device={mode === 'page' ? device : undefined}
              >
                {sheetBar}
                <Cover source={pictures.shown.cover}>
                  <div className={styles.coverTools}>
                    <PictureInput
                      purpose="cover"
                      inputRef={coverInput}
                      busy={pictures.busy.cover}
                      present={view.cover !== null}
                      onFile={(file) => pictures.choose('cover', file)}
                    />
                  </div>
                </Cover>
                <div
                  className={[page.head, styles.editHead].join(' ')}
                  data-sheet-head
                  data-selected={selected === 'head' || undefined}
                  onFocusCapture={() => setSelected('head')}
                >
                  <Avatar name={view.name} src={pictures.shown.avatar?.src ?? null}>
                    <PictureInput
                      purpose="avatar"
                      busy={pictures.busy.avatar}
                      present={view.avatar !== null}
                      onFile={(file) => pictures.choose('avatar', file)}
                    />
                  </Avatar>
                  {pictures.shown.logo !== null && (
                    <img
                      className={[page.logo, styles.headLogo].join(' ')}
                      src={pictures.shown.logo.src}
                      alt={t('logoShown')}
                    />
                  )}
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
                  <div className={page.callsRow}>
                    <Calls calls={editorCalls(view)} />
                    <Figures look="line" {...headFigures(view)} />
                  </div>
                </div>
                <Tabs sections={visibleSections(view)} />
                {view.sections.map((section, index) => (
                  <section
                    key={section}
                    className={[page.sec, styles.editSec, flash === section && styles.flash]
                      .filter(Boolean)
                      .join(' ')}
                    id={sectionAnchor(section)}
                    data-section={section}
                    data-selected={selected === section || undefined}
                    data-hidden={view.hiddenSections.includes(section) || undefined}
                    aria-labelledby={`${sectionAnchor(section)}-h`}
                    onAnimationEnd={() => setFlash(null)}
                    onFocusCapture={() => setSelected(section)}
                    onPointerDown={() => setSelected(section)}
                  >
                    <div className={page.secHead}>
                      <h2 id={`${sectionAnchor(section)}-h`}>{sectionName(section)}</h2>
                      <SectionTools
                        section={section}
                        first={index === 0}
                        last={index === view.sections.length - 1}
                        hidden={view.hiddenSections.includes(section)}
                        onMove={(delta) => move(section, delta)}
                        onHidden={(hidden) => setHidden(section, hidden)}
                        actions={sectionActions(section)}
                        onRemove={section === FIXED_SECTION ? null : () => hide(section)}
                      />
                    </div>
                    {view.hiddenSections.includes(section) && (
                      <p className={styles.hiddenNote}>
                        <Icon name="eyeOff" />
                        {toolsT('hiddenBanner')}
                      </p>
                    )}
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
                      onOffer={openDialog}
                      onKeepTier={(id) => void keepTier(id)}
                      onFaq={(id) => openDialog('faq', id)}
                      onFaqMove={moveFaq}
                      onForum={() =>
                        guarded(() => {
                          flushText();
                          setMode('studio');
                          goPlace('community', null, false);
                          toast.announce(t('modeStudioAnnounce'));
                        })
                      }
                      onChannels={() =>
                        guarded(() => {
                          flushText();
                          setMode('studio');
                          goPlace('community', null, false);
                          setChannelsWanted(true);
                          toast.announce(t('modeStudioAnnounce'));
                        })
                      }
                      posts={
                        <EditorPosts
                          posts={view.posts}
                          main={view.currency}
                          tierNames={new Map(view.tiers.map((tier) => [tier.id, tier.name]))}
                          selection={selection}
                          loadingMore={loadingMore}
                          onWrite={() => openDialog('post', null)}
                          onEdit={(id) => openDialog('post', id)}
                          onSelecting={selecting}
                          onSelect={select}
                          onBulk={openBulk}
                          onGlass={() => openDialog('glass', null)}
                          onCollections={() => openDialog('collections', null)}
                          onPin={(id, pinned) => void pinPost(id, pinned)}
                          onMore={() => void loadMore()}
                        />
                      }
                    />
                  </section>
                ))}
                <MadeWith home="/" shown={madeWithShown(view.plan, view.madeWith)}>
                  <TextButton onClick={() => openDialog('seo', null)}>{seoT('open')}</TextButton>
                </MadeWith>
              </article>
            )}
            {mode === 'page' && (
              <LaunchRail
                next={next}
                onNext={openNext}
                savedAt={saving.savedAt}
                launch={view.launch}
                host={host}
                open={railOpen}
                onToggle={() => setRailOpen((open) => !open)}
                onTask={runTask}
                onPublish={() => openDialog('publish', null)}
                onUnpublish={() => void unpublish()}
                onWithdraw={() => {
                  setWithdrawing(view.launch.closure);
                  openDialog('withdrawClosure', null);
                }}
                onCopy={copyLink}
                unpublishing={unpublishing}
              />
            )}
          </div>
        )}
      </main>
      {dialog?.kind === 'publish' && (
        <PublishDialog
          launch={view.launch}
          host={host}
          secondFactor={secondFactor}
          onPublish={publish}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'closure' && closureStart !== null && (
        <ClosureDialog
          pageName={view.name}
          start={closureStart}
          secondFactor={secondFactor}
          onStart={startClosure}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'withdrawClosure' && withdrawing !== null && (
        <WithdrawClosureDialog
          closure={withdrawing}
          secondFactor={secondFactor}
          onWithdraw={withdrawClosure}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'consent' && <ConsentDialog launch={view.launch} onClosed={dialogClosed} />}
      {leaving !== null && (
        <LeaveEditorDialog
          onStay={() => setLeaving(null)}
          onLeave={() => {
            editorDirty.current = false;
            setLeaving(null);
            leaving();
          }}
        />
      )}
      {dialog?.kind === 'payout' && (
        <PayoutDialog
          creatorId={creatorId}
          launch={view.launch}
          csrfToken={csrfToken}
          secondFactor={secondFactor}
          returnTo={mode === 'studio' ? 'studio' : 'page'}
          problem={payoutProblem}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'seo' && (
        <SeoDialog
          seo={view.seo}
          fallbackTitle={t('publicTitle', { name: view.name })}
          tagline={view.tagline}
          onSave={saveSeo}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'tier' && (
        <TierDialog
          key={dialog.id ?? 'new'}
          offer={editedTier ?? null}
          view={view}
          onSave={(body, main) => saveOffer('tier', dialog.id, body, main)}
          onDelete={() => deleteEdited('tier')}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'post' && (
        <PostDialog
          key={dialog.id ?? 'new'}
          post={editedPost ?? null}
          view={view}
          csrfToken={csrfToken}
          onSave={(body, defaults) => savePost(dialog.id, body, defaults)}
          templates={templateActions}
          onDelete={() => {
            if (dialog.id !== null) void deletePost(dialog.id);
          }}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'bulk' && (
        <BulkDialog count={bulkIds.length} view={view} onSave={saveBulk} onClosed={dialogClosed} />
      )}
      {dialog?.kind === 'glass' && (
        <GlassDialog glass={view.glass} onSave={saveGlass} onClosed={dialogClosed} />
      )}
      {dialog?.kind === 'collections' && (
        <CollectionsDialog
          collections={view.collections}
          actions={collectionActions}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'faq' && (
        <FaqDialog
          key={dialog.id ?? 'new'}
          entry={view.faq.find((entry) => entry.id === dialog.id) ?? null}
          onSave={(question, answer) => saveFaq(dialog.id, question, answer)}
          onDelete={() => (dialog.id === null ? Promise.resolve(null) : deleteFaq(dialog.id))}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'look' && (
        <LookDialog
          font={view.font}
          mode={view.mode}
          logo={pictures.shown.logo?.src ?? null}
          logoBusy={pictures.busy.logo}
          onFont={(font) => chooseLook({ font })}
          onMode={(mode) => chooseLook({ mode })}
          onLogo={(file) => pictures.choose('logo', file)}
          onLogoRemove={() => {
            void attach('logo', null).then((ok) => {
              if (ok) toast.announce(t('logoRemoved'));
            });
          }}
          onClosed={dialogClosed}
        />
      )}
      {dialog?.kind === 'product' && (
        <ProductDialog
          key={dialog.id ?? 'new'}
          offer={editedProduct ?? null}
          view={view}
          csrfToken={csrfToken}
          onSave={(body, main) => saveOffer('product', dialog.id, body, main)}
          onDelete={() => deleteEdited('product')}
          onClosed={dialogClosed}
        />
      )}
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
  onOffer,
  onKeepTier,
  onFaq,
  onFaqMove,
  onForum,
  onChannels,
  posts,
}: {
  section: PageSection;
  view: PageEditorView;
  about: string;
  onAbout: (value: string) => void;
  onAboutLeave: () => void;
  onTipSet: (id: TipSetId) => void;
  /** Opens the dialog of a tier or product; null for a new one. */
  onOffer: (kind: OfferKind, id: string | null) => void;
  /** «Stufe behalten» on a tier that runs out (F-63). */
  onKeepTier: (id: string) => void;
  /** Opens the dialog of a question of the FAQ; null for a new one. */
  onFaq: (id: string | null) => void;
  onFaqMove: (id: string, delta: -1 | 1) => void;
  /** Opens «Community» in the studio, where the forum is kept (F-94). */
  onForum: () => void;
  /** Opens the tab «Kanäle» in the studio, where the channels are kept (F-98). */
  onChannels: () => void;
  /** The section «Beiträge» with its cards. */
  posts: ReactNode;
}) {
  const t = useTranslations('page');
  const offers = useTranslations('offers');
  const forumT = useTranslations('forum');
  const channelsT = useTranslations('channels');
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
    case 'membership': {
      // Deleted tiers whose memberships still run (F-63), after the others.
      const closing = view.closingTiers.map((tier) => (
        <ClosingTierCard key={tier.id} tier={tier} onKeep={() => onKeepTier(tier.id)} />
      ));
      if (view.tiers.length === 0) {
        const empty = (
          <EmptyState
            title={t('empty.tiersTitle')}
            action={
              <Button
                variant="line"
                size="small"
                icon="plus"
                data-create="tier"
                onClick={() => onOffer('tier', null)}
              >
                {t('empty.tiersAction')}
              </Button>
            }
          >
            {t('empty.tiersText')}
          </EmptyState>
        );
        if (closing.length === 0) return empty;
        return (
          <>
            {empty}
            <div className={page.tiers}>{closing}</div>
          </>
        );
      }
      return (
        <div className={page.tiers}>
          {view.tiers.map((tier) => (
            <TierCard
              key={tier.id}
              tier={tier}
              currency={view.currency}
              main={view.currency}
              onEdit={() => onOffer('tier', tier.id)}
              popular={tier.id === view.figures.popularTierId}
            />
          ))}
          {closing}
          <button
            className={page.tierAdd}
            type="button"
            data-create="tier"
            onClick={() => onOffer('tier', null)}
          >
            <span>
              <Icon name="plus" />
            </span>
            {t('addTier')}
          </button>
        </div>
      );
    }
    case 'posts':
      return posts;
    case 'shop':
      if (view.products.length === 0) {
        return (
          <EmptyState
            title={t('empty.productsTitle')}
            action={
              <Button
                variant="line"
                size="small"
                icon="plus"
                data-create="product"
                onClick={() => onOffer('product', null)}
              >
                {t('empty.productsAction')}
              </Button>
            }
          >
            {t('empty.productsText')}
          </EmptyState>
        );
      }
      return (
        <div className={page.products}>
          {view.products.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              creatorId={view.creatorId}
              currency={view.currency}
              main={view.currency}
              onEdit={() => onOffer('product', product.id)}
            />
          ))}
          <button
            className={page.tierAdd}
            type="button"
            data-create="product"
            onClick={() => onOffer('product', null)}
          >
            <span>
              <Icon name="plus" />
            </span>
            {offers('addProduct')}
          </button>
        </div>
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
    case 'faq':
      return <FaqEditor entries={view.faq} onEdit={onFaq} onMove={onFaqMove} />;
    case 'forum':
      // Areas and topics are kept in the studio (F-94).
      return (
        <div className={styles.forumNote}>
          <p>{forumT('editNote')}</p>
          <Button variant="line" size="small" onClick={onForum}>
            {forumT('editAction')}
          </Button>
        </div>
      );
    case 'channels':
      // Channels are kept in the studio (F-98).
      return (
        <div className={styles.forumNote}>
          <p>{channelsT('editNote')}</p>
          <Button variant="line" size="small" onClick={onChannels} data-channels-open="">
            {channelsT('editAction')}
          </Button>
        </div>
      );
    case 'courses':
    case 'events':
      // Neither can be put on the page before its stage (F-03, F-05); the API refuses them.
      return null;
  }
}

/** The questions of the FAQ in edit mode: each opens its dialog and moves (F-05). */
function FaqEditor({
  entries,
  onEdit,
  onMove,
}: {
  entries: PageEditorView['faq'];
  onEdit: (id: string | null) => void;
  onMove: (id: string, delta: -1 | 1) => void;
}) {
  const t = useTranslations('page.faq');
  if (entries.length === 0) {
    return (
      <EmptyState
        title={t('emptyTitle')}
        action={
          <Button
            variant="line"
            size="small"
            icon="plus"
            data-create="faq"
            onClick={() => onEdit(null)}
          >
            {t('emptyAction')}
          </Button>
        }
      >
        {t('emptyText')}
      </EmptyState>
    );
  }
  const full = entries.length >= FAQ_MAX_ENTRIES;
  return (
    <div className={styles.faqEdit}>
      <ol>
        {entries.map((entry, index) => (
          <li key={entry.id}>
            <div className={styles.faqText}>
              {/* The whole row opens the dialog; the name is the question (WCAG 2.5.3). */}
              <button
                type="button"
                className={styles.faqOpen}
                aria-label={t('edit', { question: entry.question })}
                onClick={() => onEdit(entry.id)}
              >
                <strong>{entry.question}</strong>
              </button>
              <p>{singleLine(entry.answer)}</p>
            </div>
            <div className={styles.secTools}>
              <IconButton
                icon="up"
                label={t('moveUp', { question: entry.question })}
                data-faq={entry.id}
                data-faq-move="-1"
                disabled={index === 0}
                onClick={() => onMove(entry.id, -1)}
              />
              <IconButton
                icon="down"
                label={t('moveDown', { question: entry.question })}
                data-faq={entry.id}
                data-faq-move="1"
                disabled={index === entries.length - 1}
                onClick={() => onMove(entry.id, 1)}
              />
            </div>
          </li>
        ))}
      </ol>
      <div className={styles.faqFoot}>
        <Button
          variant="line"
          size="small"
          icon="plus"
          data-create="faq"
          disabled={full}
          onClick={() => onEdit(null)}
        >
          {t('add')}
        </Button>
        <span>
          {full
            ? t('full', { max: FAQ_MAX_ENTRIES })
            : t('limit', { count: entries.length, max: FAQ_MAX_ENTRIES })}
        </span>
      </div>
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
      data-about
      placeholder={t('aboutPlaceholder')}
      value={value}
      onChange={(event) => onChange(clip(event.target.value, PAGE_ABOUT_MAX_LENGTH))}
      onBlur={onLeave}
    />
  );
}

// ── Section tools ───────────────────────────────────────────────────────

interface SectionAction {
  label: string;
  run: () => void;
}

/**
 * The tools of a section in the sheet (image 1 of 17.12.2026): up, down,
 * the eye and «Bearbeiten» with the section's own actions and «Abschnitt
 * entfernen».
 */
function SectionTools({
  section,
  first,
  last,
  hidden,
  onMove,
  onHidden,
  actions,
  onRemove,
}: {
  section: PageSection;
  first: boolean;
  last: boolean;
  hidden: boolean;
  onMove: (delta: -1 | 1) => void;
  onHidden: (hidden: boolean) => void;
  actions: readonly SectionAction[];
  onRemove: (() => void) | null;
}) {
  const t = useTranslations('page');
  const side = useTranslations('page.side');
  const tools = useTranslations('page.tools');
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const name = t(`sections.${section}`);
  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) toggle.current?.focus();
  };
  const choose = (run: () => void) => {
    close(true);
    run();
  };
  const editable = actions.length > 0 || onRemove !== null;
  return (
    <div
      className={styles.secTools}
      role="group"
      aria-label={tools('label', { name })}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          close(true);
        }
      }}
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) close(false);
      }}
    >
      <IconButton
        icon="up"
        label={t('moveUp', { name })}
        data-move="-1"
        data-sec={section}
        disabled={first}
        onClick={() => onMove(-1)}
      />
      <IconButton
        icon="down"
        label={t('moveDown', { name })}
        data-move="1"
        data-sec={section}
        disabled={last}
        onClick={() => onMove(1)}
      />
      <IconButton
        icon={hidden ? 'eyeOff' : 'eye'}
        label={hidden ? side('show', { name }) : side('hide', { name })}
        data-eye={section}
        onClick={() => onHidden(!hidden)}
      />
      {editable && (
        <div className={styles.editTools}>
          <button
            ref={toggle}
            type="button"
            className={styles.editButton}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={tools('editLabel', { name })}
            onClick={() => setOpen((value) => !value)}
          >
            {tools('edit')}
          </button>
          <ul id={listId} className={styles.editList} hidden={!open}>
            {actions.map((action) => (
              <li key={action.label}>
                <button type="button" onClick={() => choose(action.run)}>
                  {action.label}
                </button>
              </li>
            ))}
            {onRemove !== null && (
              <li>
                <button type="button" data-remove={section} onClick={() => choose(onRemove)}>
                  {tools('remove')}
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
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

function PictureInput({
  purpose,
  inputRef,
  busy,
  present,
  onFile,
}: {
  purpose: PicturePurpose;
  /** The file input, for the checklist's «Profilbild und Titelbild hochladen». */
  inputRef?: RefObject<HTMLInputElement | null>;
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
        ref={inputRef}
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
