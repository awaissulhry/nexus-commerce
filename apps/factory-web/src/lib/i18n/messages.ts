import { oneDay } from '@nexus/factory-domain/alerts/one-day'
import { DEFAULT_LOCALE, INTL_LOCALE, LOCALES, type FloorLocale, type Locale } from './locales'
// B-W2b-F51: a right in words, never its code (rights.ts).
import { rightOf, wordsOfRight } from './rights'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'
import { isSaidLater, sayLater } from './say-later'
import { isList, listsOf, listsReady, loadLists, noteOfList, readList } from '#word-lists'

/**
 * The UI text catalogues (A1 §6.2, PLAN §4.6): one JSON file per area and language, `messages/<locale>/<area>.json`
 * (`shell`, later `sales`, `products` …). They are found by themselves (word-lists.ts: `import.meta.glob`, which Turbopack and
 * Vitest both read), so an area adds its file without editing this one. The server and the tests hold all of them, the browser
 * only those a page names (word-lists.browser.ts). `scripts/factory/check-i18n.mjs` requires every key in
 * every language, with the same `{placeholders}`.
 *
 * A file is a tree of objects whose leaves are strings; a key is its path, `nav.admin.users`. A key ending in `_one` /
 * `_other` is a plural form: `t('results', { count })` picks the form `Intl.PluralRules` names for the language.
 */

export type Dictionary = Readonly<Record<string, string>>
/** The catalogues of one language: namespace → its keys. */
export type LocaleMessages = Readonly<Record<string, Dictionary>>
export type Params = Readonly<Record<string, string | number>>
export type Translate = (key: string, params?: Params) => string

export { flattenMessages } from './flatten'

/**
 * A language's lists by name, read when they are asked for. In the browser a list comes with the page that names it (word-lists.browser.ts), so
 * looping over all of them is for the server and the tests only.
 */
function byName(language: string): LocaleMessages {
  return new Proxy({} as Record<string, Dictionary>, {
    get: (_none, list) => (typeof list === 'string' ? readList(language, list) : undefined),
    has: (_none, list) => typeof list === 'string' && isList(language, list),
    ownKeys: () => listsOf(language),
    getOwnPropertyDescriptor: (_none, list) => (typeof list === 'string' && isList(language, list) ? { configurable: true, enumerable: true, value: readList(language, list) } : undefined),
  })
}

/** Every catalogue, by language and namespace. */
export const CATALOGUE: Readonly<Record<Locale, LocaleMessages>> = Object.freeze(Object.fromEntries(LOCALES.map((locale) => [locale, byName(locale)]))) as Readonly<Record<Locale, LocaleMessages>>

/**
 * owb-fl7 (pick J): the Urdu drafts of the floor's catalogues (`messages/ur/<floor namespace>.json`; scripts/factory/check-i18n.mjs
 * allows `ur` for the floor's namespaces only). A key Urdu lacks shows in English (`messagesFor('ur', …)`).
 */
export const URDU: LocaleMessages = byName('ur')

// ---- fix-voi-2: the words a reader outside the office reads -------------------------------------------------------

/**
 * Who reads a page: the office's own people (`office`), or someone outside it (`outside`) — a partner in the portal, or
 * whoever holds a link. The portal and the link pages say "voi" (a business writes to a business, #1618), but a few
 * catalogues are read by office screens too and say "tu" there. Their outside words live in ONE catalogue,
 * `messages/<locale>/outside-words.json`, under the namespace they belong to (`ds-words.stepUp.codeHint` is the
 * outside word for `ds-words:stepUp.codeHint`): for an outside reader each one wins over the shared catalogue's text,
 * key by key; the office reads the shared text unchanged. The portal's and the links' route groups say who reads
 * (provider.tsx `ReaderProvider`), the design index by the screen's folder. A key only portal or link pages read is
 * written in voi in its own catalogue: this file holds only what the office says otherwise.
 *
 * The office of a company outside Italy (`abroad`) reads the shared text too, but where that names an Italian thing (VAT, TD01, a courtesy
 * copy) its own words of `messages/<locale>/abroad-words.json` win, the same way. The office's shell says it (OfficeShell).
 */
export type Reader = 'office' | 'outside' | 'abroad'
export const OUTSIDE_WORDS = 'outside-words'
export const ABROAD_WORDS = 'abroad-words'

/** The words that win for a reader, by language and namespace (the file's first level names the namespace), split once per language. */
const OVER: Readonly<Record<Exclude<Reader, 'office'>, string>> = { outside: OUTSIDE_WORDS, abroad: ABROAD_WORDS }
const SPLIT = new Map<string, Readonly<Record<string, Dictionary>>>()
function wordsOver(locale: Locale, file: string): Readonly<Record<string, Dictionary>> {
  const words = readList(locale, file) ?? {}
  const name = `${locale}/${file}`
  const known = SPLIT.get(name)
  if (known) return known
  const byNamespace: Record<string, Record<string, string>> = {}
  for (const [path, text] of Object.entries(words)) {
    const dot = path.indexOf('.')
    ;(byNamespace[path.slice(0, dot)] ??= {})[path.slice(dot + 1)] = text
  }
  const split = Object.freeze(Object.fromEntries(Object.entries(byNamespace).map(([namespace, own]) => [namespace, Object.freeze(own)])))
  if (listsReady([name])) SPLIT.set(name, split)
  return split
}

/** One namespace's outside words in a language (empty when the office and the outside say it the same way). */
export function outsideWordsOf(locale: Locale, namespace: string): Dictionary {
  return wordsOver(locale, OUTSIDE_WORDS)[namespace] ?? {}
}

/** One namespace's words of a company outside Italy (empty when nothing in it is Italian). */
export function abroadWordsOf(locale: Locale, namespace: string): Dictionary {
  return wordsOver(locale, ABROAD_WORDS)[namespace] ?? {}
}

/** A namespace's dictionary as `reader` reads it: outside, or in the office of a company outside Italy, their words over the shared ones, key by key. */
export function dictionaryFor(locale: Locale, namespace: string, dictionary: Dictionary, reader: Reader): Dictionary {
  if (reader === 'office') return dictionary
  const file = OVER[reader]
  const own = wordsOver(locale, file)[namespace]
  // Read in a press before they came: looked up when a word is said (word-lists.browser.ts), so nobody keeps the shared word for good.
  if (!listsReady([`${locale}/${file}`]) || isSaidLater(dictionary)) return sayLater((key) => wordsOver(locale, file)[namespace]?.[key] ?? dictionary[key])
  if (!own) return dictionary
  const said = { ...dictionary, ...own }
  noteOfList(said, dictionary)
  return said
}

/** A namespace straight from the catalogue, as `reader` reads it (for parts that need no provider: ds-parts). */
export function catalogueFor(locale: Locale, namespace: string, reader: Reader): Dictionary {
  return dictionaryFor(locale, namespace, (CATALOGUE[locale] ?? CATALOGUE[DEFAULT_LOCALE])[namespace] ?? {}, reader)
}

/** One list's words over another's, key by key. */
const over = (own: Dictionary, base: Dictionary): Dictionary => (isSaidLater(own) || isSaidLater(base) ? sayLater((key) => own[key] ?? base[key]) : { ...base, ...own })

/** The catalogues a page needs, for one language: the provider passes only these to the browser. */
export function messagesFor(locale: Locale | FloorLocale, namespaces: readonly string[]): LocaleMessages {
  // All of them are asked for together, before the first one is read (and waited for).
  void loadLists(namespaces.flatMap((namespace) => (locale === 'ur' ? [`en/${namespace}`, `ur/${namespace}`] : [`${locale}/${namespace}`])))?.catch(() => undefined)
  // owb-fl7: Urdu (the floor only) = its drafts over the English words, key by key.
  if (locale === 'ur') return Object.fromEntries(namespaces.map((namespace) => [namespace, over(URDU[namespace] ?? {}, CATALOGUE.en[namespace] ?? {})]))
  const own = CATALOGUE[locale] ?? CATALOGUE[DEFAULT_LOCALE]
  return Object.fromEntries(namespaces.map((namespace) => [namespace, own[namespace] ?? {}]))
}

const PLACEHOLDER = /\{(\w+)\}/g

/** The names a sentence has for a size. Only they are said as the shop writes a size: a lot, an order's number or an article may look like a pair too (24_118). */
const A_SIZE = /^(?:size|sizes|baseSize)$/

/** A size in a sentence as the shop writes it: "39-42", never the code 39_42. */
const withSizes = (locale: Locale | FloorLocale, params: Params | undefined): Params | undefined => {
  if (!params || !Object.values(params).some((value) => typeof value === 'string' && value.includes('_'))) return params
  return Object.fromEntries(Object.entries(params).map(([name, value]) => [name, typeof value === 'string' && A_SIZE.test(name) ? sizeShown(value, locale) : value]))
}

/** `{name}` → its value; one day is said as one ("1 day late"). A placeholder with no value is left as it is, so a missing parameter shows. */
export function interpolate(text: string, params?: Params): string {
  if (!params) return text
  return oneDay(text, params.days).replace(PLACEHOLDER, (whole, name: string, at: number, all: string) => {
    if (!(name in params)) return whole
    const value = String(params[name])
    // "… by Made-up Works S.r.l." at the end of a sentence: the name's own dot is the sentence's.
    const next = all.slice(at + whole.length)
    return value.endsWith('.') && !value.endsWith('..') && /^\.(?!\.)/.test(next) ? value.slice(0, -1) : value
  })
}

/** The placeholders a text uses, sorted: the i18n check compares them across languages. */
export function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort()
}

// ---- B-W2b-F51: a right in words, never its code -------------------------------------------------------------------

/** A right's words in a language (the role screens' own words, admin.json `perm.*`, said short: rights.ts headlineOf): never the permission code. */
export function rightWords(locale: Locale, permission: string): string {
  // The default language's list only for a right that has no words in this one.
  return wordsOfRight(permission, CATALOGUE[locale]?.admin, undefined) || wordsOfRight(permission, undefined, CATALOGUE[DEFAULT_LOCALE]?.admin)
}

/** The parameters with every `rightRef(permission)` said as the right's words in the language. */
function withRights(locale: Locale, params: Params | undefined): Params | undefined {
  if (!params || !Object.values(params).some((value) => rightOf(value) !== null)) return params
  return Object.fromEntries(Object.entries(params).map(([name, value]) => {
    const permission = rightOf(value)
    return [name, permission === null ? value : rightWords(locale, permission)]
  }))
}

/**
 * A translator for one namespace. A missing key answers the key itself (visible on screen, caught by the i18n test);
 * `count` picks a plural form when `<key>_one` / `<key>_other` exist. A parameter made with `rightRef(permission)`
 * (rights.ts) is said as the right's words in this language (B-W2b-F51).
 */
export function createTranslator(locale: Locale, dictionary: Dictionary): Translate {
  const plurals = new Intl.PluralRules(INTL_LOCALE[locale])
  const note = noteOfList(dictionary)
  return (key, params) => {
    note?.()
    let text = dictionary[key]
    if (text === undefined && params && typeof params.count === 'number') {
      text = dictionary[`${key}_${plurals.select(params.count)}`] ?? dictionary[`${key}_other`]
    }
    return text === undefined ? key : interpolate(text, withRights(locale, withSizes(locale, params)))
  }
}

/** A translator over `namespace:key` keys, for code that holds keys of several namespaces (navigation labels); fix-voi-2: as `reader` reads them. */
export function createScopedTranslator(locale: Locale, messages: LocaleMessages, fallbackNamespace: string, reader: Reader = 'office'): Translate {
  const cache = new Map<string, Translate>()
  const forNamespace = (namespace: string) => {
    let t = cache.get(namespace)
    if (!t) {
      t = createTranslator(locale, dictionaryFor(locale, namespace, messages[namespace] ?? {}, reader))
      cache.set(namespace, t)
    }
    return t
  }
  return (key, params) => {
    const colon = key.indexOf(':')
    return colon > 0 ? forNamespace(key.slice(0, colon))(key.slice(colon + 1), params) : forNamespace(fallbackNamespace)(key, params)
  }
}
