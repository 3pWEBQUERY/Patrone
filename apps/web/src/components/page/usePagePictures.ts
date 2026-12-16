'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../auth/api';
import type { MediaRef, MediaStatus } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import {
  rejectionProblem,
  uploadPicture,
  type PagePicturePurpose as PicturePurpose,
  type UploadProblem,
} from '../onboarding/upload';
import { avatarSource, coverSources, logoSource } from './model';

/** How often and how long the page asks whether an uploaded picture is checked. */
const POLL_MS = 1500;
const POLL_TRIES = 120;

const PURPOSES: readonly PicturePurpose[] = ['avatar', 'cover', 'logo'];

export interface PictureSource {
  readonly src: string;
  readonly srcSet?: string;
}

export interface PagePictures {
  /** An upload of this kind is running. */
  readonly busy: Readonly<Record<PicturePurpose, boolean>>;
  /** What the editor shows: the file as chosen, or the checked picture. */
  readonly shown: Readonly<Record<PicturePurpose, PictureSource | null>>;
  readonly choose: (purpose: PicturePurpose, file: File) => void;
}

interface LocalPicture {
  readonly id: string;
  /** An object URL of the file as chosen. */
  readonly url: string;
}

/**
 * Profile and cover picture and logo (F-38) in «Mein Bereich»: upload (BAUPLAN section 4),
 * put on the page, and wait for the worker's check. A refused picture comes
 * off the page again.
 */
export function usePagePictures(options: {
  creatorId: string;
  saved: Readonly<Record<PicturePurpose, MediaRef | null>>;
  maxBytes: number;
  csrfToken: string;
  /** Puts the picture on the page (or takes it off); resolves true once saved. */
  attach: (purpose: PicturePurpose, media: MediaRef | null) => Promise<boolean>;
  /** The worker finished its check of a picture on the page. */
  checked: (purpose: PicturePurpose, id: string, status: MediaStatus) => void;
  /** A picture was put on the page. */
  onSaved: (purpose: PicturePurpose) => void;
  onProblem: (problem: UploadProblem) => void;
}): PagePictures {
  const { creatorId, saved, maxBytes, csrfToken, attach, checked, onSaved, onProblem } = options;
  const [busy, setBusy] = useState<Record<PicturePurpose, boolean>>({
    avatar: false,
    cover: false,
    logo: false,
  });
  const [local, setLocal] = useState<Record<PicturePurpose, LocalPicture | null>>({
    avatar: null,
    cover: null,
    logo: null,
  });

  const setLocalUrl = useCallback((purpose: PicturePurpose, entry: LocalPicture | null) => {
    setLocal((previous) => {
      const old = previous[purpose];
      if (old !== null && old.url !== entry?.url) URL.revokeObjectURL(old.url);
      return { ...previous, [purpose]: entry };
    });
  }, []);

  const choose = useCallback(
    (purpose: PicturePurpose, file: File) => {
      setBusy((previous) => ({ ...previous, [purpose]: true }));
      void (async () => {
        const result = await uploadPicture({ creatorId, purpose, file, maxBytes, csrfToken });
        if (!result.ok) {
          setBusy((previous) => ({ ...previous, [purpose]: false }));
          onProblem(result.problem);
          return;
        }
        setLocalUrl(purpose, { id: result.media.id, url: URL.createObjectURL(file) });
        const done = await attach(purpose, result.media);
        setBusy((previous) => ({ ...previous, [purpose]: false }));
        if (done) onSaved(purpose);
      })();
    },
    [attach, creatorId, csrfToken, maxBytes, onProblem, onSaved, setLocalUrl],
  );

  // The worker checks an upload in the background; ask until it is done.
  const pending = PURPOSES.flatMap((purpose) => {
    const picture = saved[purpose];
    return picture !== null &&
      (picture.status === 'processing' || picture.status === 'awaiting_upload')
      ? [{ purpose, id: picture.id }]
      : [];
  });
  const pendingKey = pending.map((entry) => `${entry.purpose}:${entry.id}`).join(',');
  const latest = useRef({ attach, checked, onProblem, pending });
  useEffect(() => {
    latest.current = { attach, checked, onProblem, pending };
  });
  useEffect(() => {
    if (pendingKey === '') return;
    let tries = 0;
    let stopped = false;
    const timer = setInterval(() => {
      tries += 1;
      if (tries > POLL_TRIES) clearInterval(timer);
      for (const { purpose, id } of latest.current.pending) {
        void callApi<{ status: MediaStatus; rejection: string | null }>(
          `/v1/creators/${creatorId}/media/${id}`,
        ).then((result) => {
          if (stopped || !result.ok) return;
          const { status, rejection } = result.data;
          if (status === 'processing' || status === 'awaiting_upload') return;
          latest.current.checked(purpose, id, status);
          if (status === 'rejected') {
            setLocalUrl(purpose, null);
            latest.current.onProblem(rejectionProblem(rejection));
            void latest.current.attach(purpose, null);
          }
        });
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [creatorId, pendingKey, setLocalUrl]);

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

  const shownFor = (purpose: PicturePurpose): PictureSource | null => {
    const picture = saved[purpose];
    if (picture === null || picture.status === 'rejected') return null;
    const mine = local[purpose];
    if (mine !== null && mine.id === picture.id) return { src: mine.url };
    if (picture.status !== 'ready') return null;
    switch (purpose) {
      case 'avatar':
        return { src: avatarSource(creatorId, picture.id) };
      case 'cover':
        return coverSources(creatorId, picture.id);
      case 'logo':
        return { src: logoSource(creatorId, picture.id) };
    }
  };

  return {
    busy,
    shown: { avatar: shownFor('avatar'), cover: shownFor('cover'), logo: shownFor('logo') },
    choose,
  };
}

/** Why a picture was not taken, in the words of the onboarding (step 4). */
export function usePictureProblem(maxBytes: number): (problem: UploadProblem) => string {
  const t = useTranslations('onboarding.look');
  const format = useFormatter();
  const general = useGeneralError();
  return (problem) => {
    switch (problem) {
      case 'wrong_type':
        return t('wrongType');
      case 'too_large':
        return t('tooLarge', {
          size: format.number(maxBytes / (1024 * 1024), { maximumFractionDigits: 0 }) + ' MB',
        });
      case 'unreadable':
        return t('unreadable');
      case 'rejected':
        return t('rejected');
      case 'network':
      case 'unknown':
        return general(problem);
    }
  };
}
