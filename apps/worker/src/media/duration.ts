import { parseFromTokenizer } from 'music-metadata';
import { fromFile } from 'strtok3';

/** The largest length the database keeps (an int column, in milliseconds). */
const MAX_DURATION_MS = 2_147_483_647;

/**
 * How long an audio or video runs (PRD M-4), as its container says. Only the
 * headers are read; nothing is decoded. A file that does not tell, or that
 * the reader cannot follow, has no length: the type check and the virus scan
 * already passed, so that alone refuses nothing.
 */
export async function readDurationMs(path: string, contentType: string): Promise<number | null> {
  try {
    // The stored file has no extension: the type the check found tells the
    // reader which container it is.
    const tokenizer = await fromFile(path, { fileInfo: { mimeType: contentType } });
    try {
      const { format } = await parseFromTokenizer(tokenizer, { skipCovers: true });
      const seconds = format.duration;
      if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return null;
      return Math.min(MAX_DURATION_MS, Math.max(1, Math.round(seconds * 1000)));
    } finally {
      await tokenizer.close();
    }
  } catch {
    return null;
  }
}
