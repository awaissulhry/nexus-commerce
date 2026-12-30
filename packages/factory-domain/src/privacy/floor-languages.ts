import { inWords, type Issue } from '../core/errors'

/**
 * The floor languages of a site (B-W2a-41; PLT-128; design admin.languages "Floor languages"; GDPR art. 12 and 13):
 * the languages its tablets offer workers, kept in Site.floorLocales (default Italian and English). Pure; the API
 * (platform/admin/org/floor-languages.ts) gathers the facts.
 *
 *   - a language is its ISO 639 code, lower case (`it`, `en`, `ro`), once, and a site keeps at least one;
 *   - a language is ADDED only when the worker notice of the site's company is in force (published) with that language
 *     (its text or its PDF): a worker reads what the floor records about them in a language they understand. No notice
 *     in force, or none in that language: refused in words, with where to add it (Admin › Privacy);
 *   - a language is REMOVED only when no active worker of the site reads it: change their language first;
 *   - the floor screens have their own words for Italian, English and Urdu (factory-web's messages); another language
 *     the notice has is offered, and the screens say they show Italian or English until its words exist (each new
 *     language needs the Owner's list, Q23, and the privacy consultant's notice text: GATE-PRIVACY);
 *   - a language a worker reads comes on BY ITSELF (languageOfWorker): with the worker, when the notice in force has it; else with the
 *     notice, on the day it is published in that language. So nobody has to find the page of the languages for it.
 */

const CODE = /^[a-z]{2,3}$/
export const MAX_FLOOR_LANGUAGES = 12

export interface FloorLanguageFacts {
  /** The site's languages now. */
  readonly current: readonly string[]
  /** The languages of the company's worker notice in force; null: no worker notice is in force. */
  readonly noticeLanguages: readonly string[] | null
  /** Active workers of the site per language they read. */
  readonly workersByLanguage: Readonly<Record<string, number>>
}

export interface FloorLanguagePlan {
  readonly locales: readonly string[]
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly problems: readonly Issue[]
}

/** What the change does, and what stops it (issues at `body/locales/<i>` or `body/locales`). */
export function planFloorLanguages(wanted: readonly string[], facts: FloorLanguageFacts): FloorLanguagePlan {
  const problems: Issue[] = []
  const locales = wanted.map((code) => code.trim().toLowerCase())
  locales.forEach((code, index) => {
    if (!CODE.test(code)) problems.push({ path: `body/locales/${index}`, ...inWords('A language is its ISO 639 code in lower case, for example it, en or ro.', 'Scegli la lingua dall’elenco, per esempio it, en o ro.') })
    else if (locales.indexOf(code) !== index) problems.push({ path: `body/locales/${index}`, ...inWords(`${code} is listed twice.`, `${code} c’è due volte.`) })
  })
  if (locales.length === 0) problems.push({ path: 'body/locales', ...inWords('A site keeps at least one floor language.', 'Uno stabilimento tiene almeno una lingua di reparto.') })
  if (locales.length > MAX_FLOOR_LANGUAGES) problems.push({ path: 'body/locales', ...inWords(`A site offers at most ${MAX_FLOOR_LANGUAGES} floor languages.`, `Uno stabilimento ha al massimo ${MAX_FLOOR_LANGUAGES} lingue di reparto.`) })
  const added = locales.filter((code, index) => CODE.test(code) && locales.indexOf(code) === index && !facts.current.includes(code))
  const removed = facts.current.filter((code) => !locales.includes(code))
  for (const code of added) {
    const index = locales.indexOf(code)
    if (facts.noticeLanguages === null) {
      problems.push({ path: `body/locales/${index}`, ...inWords(`No worker notice is in force for this company: publish it in ${code} first (Admin › Privacy), then add the language.`, `Questa società non ha un’informativa ai lavoratori in vigore: prima pubblicala in ${code} (Sistema › Privacy e informative), poi aggiungi la lingua.`) })
    } else if (!facts.noticeLanguages.includes(code)) {
      problems.push({ path: `body/locales/${index}`, ...inWords(`The worker notice in force has no ${code} text or PDF: add it to the notice (Admin › Privacy), then add the language.`, `L’informativa ai lavoratori in vigore non ha un testo o un PDF in ${code}: aggiungilo (Sistema › Privacy e informative), poi aggiungi la lingua.`) })
    }
  }
  for (const code of removed) {
    const workers = facts.workersByLanguage[code] ?? 0
    if (workers > 0) problems.push({ path: `remove/${code}`, ...inWords(`${workers} active worker${workers === 1 ? '' : 's'} of the site read${workers === 1 ? 's' : ''} ${code}: give them another language first (Admin › Users › Floor workers).`, workers === 1 ? `Un lavoratore attivo dello stabilimento legge ${code}: prima dagli un’altra lingua (Sistema › Utenti › Operatori di reparto).` : `${workers} lavoratori attivi dello stabilimento leggono ${code}: prima da’ loro un’altra lingua (Sistema › Utenti › Operatori di reparto).`) })
  }
  return { locales, added, removed, problems }
}

/** The languages the floor screens have their own words in: only these come on by themselves. */
export const SPOKEN_ON_THE_FLOOR = ['it', 'en', 'ur'] as const

export const LANGUAGE_STATES = ['THERE', 'ON', 'WAITS', 'NO_WORDS'] as const
/**
 * What becomes of a worker's language at their site: THERE (its tablets offer it already), ON (it comes on now), WAITS (the worker notice in
 * force does not have it, or none is in force: it comes on when one with it is published), NO_WORDS (the floor screens do not speak it).
 */
export type LanguageState = (typeof LANGUAGE_STATES)[number]

export function languageOfWorker(locale: string, facts: Pick<FloorLanguageFacts, 'current' | 'noticeLanguages'>): LanguageState {
  const code = locale.trim().toLowerCase()
  if (facts.current.includes(code)) return 'THERE'
  if (!(SPOKEN_ON_THE_FLOOR as readonly string[]).includes(code)) return 'NO_WORDS'
  if (facts.current.length >= MAX_FLOOR_LANGUAGES) return 'WAITS'
  return facts.noticeLanguages?.includes(code) ? 'ON' : 'WAITS'
}

/**
 * The language a shared screen of the site speaks while nobody is signed in: the one most of its active workers read, of those its tablets
 * offer (at a tie, the site's own order); with no worker yet the business's language when the site offers it, else the site's first.
 */
export function mainFloorLanguage(facts: Pick<FloorLanguageFacts, 'current' | 'workersByLanguage'>, usual: string): string {
  const usualCode = usual.trim().toLowerCase().split(/[-_]/)[0]!
  const read = (code: string) => facts.workersByLanguage[code] ?? 0
  const most = facts.current.reduce<string | null>((best, code) => (read(code) > (best === null ? 0 : read(best)) ? code : best), null)
  if (most !== null) return most
  return facts.current.length === 0 || facts.current.includes(usualCode) ? usualCode : facts.current[0]!
}
