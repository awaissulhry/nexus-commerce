/**
 * A line the app itself writes in an office conversation (messages are append-only, so it holds both of the office's languages): each reader
 * reads the one of their own language. An invisible mark stands between the two, so a reader that knows nothing of it still reads both, and a
 * text somebody typed with a "·" in it is never cut. Pure.
 */
export type TwoLanguages = { readonly it: string; readonly en: string }
const BETWEEN = ' \u2063· '

export const twoLanguages = (words: TwoLanguages): string => `${words.it}${BETWEEN}${words.en}`
export const hasTwoLanguages = (text: string): boolean => text.includes(BETWEEN)

/** The text in this language; one that holds no two languages as it is. */
export function inLanguage(text: string, locale: 'it' | 'en'): string {
  const parts = text.split(BETWEEN)
  return parts.length === 2 ? parts[locale === 'it' ? 0 : 1]! : text
}
