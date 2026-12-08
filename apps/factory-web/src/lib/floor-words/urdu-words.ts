import { catalogueFor, createTranslator, URDU, type Reader, type Translate } from '../i18n/messages'

/**
 * owr-a-gh-floor-words-3 (glitch hunt, the Urdu walk's named shared words; lead 43) — a SHARED catalogue's words on the floor in Urdu:
 * its Urdu (the catalogue is a floor catalogue with an Urdu file) over its English, with English's plural rules, as the floor app reads
 * its own. The shared parts' readers (the window frame, the record picture, the order cells' life words) read the page's locale, which
 * on the floor in Urdu is its base, English; on the floor in Urdu they take this instead. Built once per catalogue and reader.
 */

const CACHE = new Map<string, Translate>()

export function urduWordsFor(namespace: string, reader: Reader = 'office'): Translate {
  const key = `${namespace}:${reader}`
  let t = CACHE.get(key)
  if (!t) {
    t = createTranslator('en', { ...catalogueFor('en', namespace, reader), ...(URDU[namespace] ?? {}) })
    CACHE.set(key, t)
  }
  return t
}
