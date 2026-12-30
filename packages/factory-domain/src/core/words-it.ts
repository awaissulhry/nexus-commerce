import { bothOf, said } from './errors'

/** The Italian beside a sentence of a good answer (a page's check, a source): `{ words, ...italianOf(words) }`; nothing where it is not known. */
export function italianOf(words: string): { readonly wordsIt?: string } {
  const it = bothOf(words)?.it
  return it === undefined ? {} : { wordsIt: it }
}

/** A sentence of a good answer in both languages: `{ opened: false, ...wordsBoth(en, it) }`. */
export const wordsBoth = (en: string, it: string): { readonly words: string; readonly wordsIt: string } => ({ words: said(en, it), wordsIt: it })
