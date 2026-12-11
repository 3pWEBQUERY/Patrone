'use client';

import { useEffect, useRef } from 'react';
import { callApi } from '../../auth/api';
import type { MediaStatus } from '../onboarding/model';

/** How often and how long to ask whether an upload is checked (as for pictures). */
const POLL_MS = 1500;
const POLL_TRIES = 120;

/**
 * Asks the API about uploads the worker is still checking until each is
 * ready or refused, and reports the outcome once per upload.
 */
export function useMediaChecks(
  creatorId: string,
  pending: readonly string[],
  onDone: (id: string, status: MediaStatus, rejection: string | null) => void,
): void {
  const key = [...new Set(pending)].sort().join(',');
  const latest = useRef(onDone);
  useEffect(() => {
    latest.current = onDone;
  });
  useEffect(() => {
    if (key === '') return;
    const ids = key.split(',');
    const open = new Set(ids);
    let tries = 0;
    let stopped = false;
    const timer = setInterval(() => {
      tries += 1;
      if (tries > POLL_TRIES) clearInterval(timer);
      for (const id of open) {
        void callApi<{ status: MediaStatus; rejection: string | null }>(
          `/v1/creators/${creatorId}/media/${id}`,
        ).then((result) => {
          if (stopped || !result.ok || !open.has(id)) return;
          const { status, rejection } = result.data;
          if (status === 'processing' || status === 'awaiting_upload') return;
          open.delete(id);
          latest.current(id, status, rejection);
        });
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [creatorId, key]);
}
