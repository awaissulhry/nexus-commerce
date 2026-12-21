'use client'

import { CATALOGUE, URDU } from '../i18n/messages'
import { useLocale } from '../i18n/provider'
import { useFloorLanguage } from './provider'

/**
 * owr-a-gh-floor-data-labels (glitch hunt, the Urdu walk W1; lead 43 picked A) — a company DATA row (a reason, a help-call type, a
 * machine class or symptom: `code`, `labelIt`, `labelEn`, `labelI18n`) in a language. The floor asked these in the page's locale, which
 * under Urdu is its base, English: the help page's call buttons, the reason tiles and the machine problems spoke English.
 *
 *   - Italian / English: the row's own words, as before (the office and an Italian or English floor see no change) — but in Italian a
 *     standard row still in RETIRED_ITALIAN's old words says the new standard words (fix round 21 Dec, below);
 *   - another language (Urdu): the office's own words for it (`labelI18n[language]`) first;
 *   - else, when the row is still the STANDARD one (its English is the standard English of its code in that family — nobody renamed
 *     it), the floor catalogue's words for that standard code (`floor-data`: the factory-domain lists, in it / en / ur); a renamed row
 *     NEVER gets the standard words (they would say something the office did not write);
 *   - else its English.
 *
 * `family` names the list the code belongs to (the same code means different things in different lists: MACHINE is "Machine stopped" in
 * PAUSE, "Machine problem" in HELP_CALL); several families are tried in order; none ('' or []): no standard words.
 */

export const FLOOR_DATA_NS = 'floor-data'

export interface DataRow {
  readonly code?: string | null
  readonly labelIt: string
  readonly labelEn: string
  readonly labelI18n?: Readonly<Record<string, string>> | null
}

export function dataWords(row: DataRow, family: string | readonly string[], language: string): string {
  if (language === 'it') return renewedItalian(row, family) ?? (row.labelIt || row.labelEn || row.code || '')
  if (language === 'en') return row.labelEn || row.code || ''
  const own = row.labelI18n?.[language]?.trim()
  if (own) return own
  const standard = standardWords(row, family, language)
  return standard ?? (row.labelEn || row.code || '')
}

/** The floor catalogue's words for a standard row nobody renamed, in a floor language; null: not standard, renamed, or no words. */
export function standardWords(row: DataRow, family: string | readonly string[], language: string): string | null {
  if (!row.code) return null
  const words = language === 'ur' ? URDU[FLOOR_DATA_NS] : null
  if (!words) return null
  for (const name of typeof family === 'string' ? [family] : family) {
    if (!name) continue
    const key = `${name}.${row.code}`
    const english = CATALOGUE.en[FLOOR_DATA_NS]?.[key]
    if (english !== undefined && row.labelEn.trim() === english) return words[key] ?? null
  }
  return null
}

/**
 * Fix round 21 Dec (FR-4, R3 F1): standard Italian words changed after rows were made with them. The help call TEAM_LEADER was made
 * "Capo reparto" — the Floor supervisor's own name, which the SUPERVISOR call says too: an Italian worker could not tell the two calls
 * apart. A row that still holds the OLD standard words (its Italian and its English as first made: nobody renamed it) says the floor
 * catalogue's new Italian ("Capo squadra", the team leader role's own name); a row a business renamed keeps its own words.
 */
export const RETIRED_ITALIAN: Readonly<Record<string, { readonly it: string; readonly en: string }>> = Object.freeze({
  'HELP_CALL.TEAM_LEADER': Object.freeze({ it: 'Capo reparto', en: 'Team leader' }),
})

/** The floor catalogue's Italian for a standard row still in its old standard words; null: renamed, another row, or no family. */
export function renewedItalian(row: DataRow, family: string | readonly string[]): string | null {
  if (!row.code) return null
  for (const name of typeof family === 'string' ? [family] : family) {
    if (!name) continue
    const key = `${name}.${row.code}`
    const retired = RETIRED_ITALIAN[key]
    if (retired && row.labelIt.trim() === retired.it && row.labelEn.trim() === retired.en) return CATALOGUE.it[FLOOR_DATA_NS]?.[key] ?? null
  }
  return null
}

/** The language a data row is said in here: the floor's own (Urdu included), else the page's. */
export function useDataLanguage(): string {
  const floor = useFloorLanguage()
  const page = useLocale()
  return floor ?? page
}
