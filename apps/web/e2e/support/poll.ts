import type { APIRequestContext, APIResponse } from '@playwright/test';

/**
 * A GET inside `expect.poll`. The dev server now and then drops a
 * kept-alive connection just as the next request goes out on it; that
 * request then fails without an answer. Inside a poll this counts as «no
 * answer yet» (null), so the poll asks again instead of failing at once.
 * Any other error is thrown, and every answer, even an error status, is
 * returned as it came.
 */
export async function pollGet(
  request: APIRequestContext,
  url: string,
): Promise<APIResponse | null> {
  try {
    return await request.get(url);
  } catch (error) {
    if (error instanceof Error && DROPPED.test(error.message)) return null;
    throw error;
  }
}

/** How a dropped connection reads in Playwright's error. */
const DROPPED = /\b(?:ECONNRESET|EPIPE)\b|socket hang up/;
