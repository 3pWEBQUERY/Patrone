import deCH from '../messages/de-CH.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import type { Locale } from './locale';

export * from './locale';

export type Messages = typeof deCH;

export const messages: Record<Locale, Messages> = { 'de-CH': deCH, en };
