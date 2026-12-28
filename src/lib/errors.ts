import { ApiError } from './api';
import { dict, translate, type Lang } from './i18n';

/** Translate an API error code when we have a localized entry, otherwise fall back to the server message. */
export function errMsg(e: unknown, lang: Lang): string {
  if (e instanceof ApiError) {
    const key = `err.${e.code}`;
    const entry = dict[key];
    if (entry) return entry[lang];
    return e.message;
  }
  return translate(lang, 'err.generic');
}
