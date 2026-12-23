import { isFloorLocale, type FloorLocale } from '../lib/i18n/locales'

/**
 * The languages this phone holds the words of: those of the last people who signed in on it, two at most. So when two people of two languages share a
 * phone, each reads their own, also when the network is gone at the change of the shift. Kept on the phone, no person's name with it.
 */
const KEY = 'fw-floor-languages'
export const LANGUAGES_KEPT = 2
type Store = Pick<Storage, 'getItem' | 'setItem'>

export const phoneStore = (): Store | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function languagesKept(store: Store | null): readonly FloorLocale[] {
  try {
    return (store?.getItem(KEY) ?? '').split(',').filter(isFloorLocale).slice(0, LANGUAGES_KEPT)
  } catch {
    return [] // a browser that keeps nothing
  }
}

/** Somebody signed in who reads this language: it stands first, and the oldest goes. */
export function keepLanguage(store: Store | null, language: FloorLocale): readonly FloorLocale[] {
  const kept = [language, ...languagesKept(store).filter((one) => one !== language)].slice(0, LANGUAGES_KEPT)
  try {
    store?.setItem(KEY, kept.join(','))
  } catch {
    // The words are held while the app is open all the same.
  }
  return kept
}
