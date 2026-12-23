import type { ComplianceCheck, DocumentKind } from '../../product/compliance/rules'
import { DOCUMENT_KINDS } from '../../product/compliance/rules'

/**
 * A signed paper is missing and somebody can add it now: which papers of the product, and in which languages (pure). The compliance step's
 * own checks say what is open; this turns them into what a person chooses in the window. No rule of its own.
 */

/**
 * The languages people read the user's papers in, by country (Reg. (EU) 2016/425 art. 8(7)(8): a language the users of the country where
 * it is sold understand, as that country says). Only to offer a choice: any language may be added on the product's own page.
 */
const LANGUAGES_OF: Readonly<Record<string, readonly string[]>> = Object.freeze({
  AT: ['de'], BE: ['nl', 'fr', 'de'], BG: ['bg'], HR: ['hr'], CY: ['el'], CZ: ['cs'], DK: ['da'], EE: ['et'], FI: ['fi', 'sv'], FR: ['fr'], DE: ['de'], GR: ['el'], HU: ['hu'],
  IE: ['en'], IT: ['it'], LV: ['lv'], LT: ['lt'], LU: ['fr', 'de'], MT: ['mt', 'en'], NL: ['nl'], PL: ['pl'], PT: ['pt'], RO: ['ro'], SK: ['sk'], SI: ['sl'], ES: ['es'], SE: ['sv'],
  IS: ['is'], LI: ['de'], NO: ['no'], CH: ['de', 'fr', 'it'], GB: ['en'], US: ['en'], CA: ['en', 'fr'], AU: ['en'], NZ: ['en'], PK: ['en', 'ur'],
})
export const languagesOf = (country: string | null | undefined): readonly string[] => LANGUAGES_OF[country?.trim().toUpperCase() ?? ''] ?? []

export interface OpenPaper {
  readonly kind: DocumentKind
  /** The languages it is missing in, each one needed; empty: none is asked by name, one signed paper is enough. */
  readonly needed: string[]
  /** To choose from while none is needed by name: the likely one first. */
  readonly choices: string[]
}

const LANGUAGE = /^[a-z]{2}$/

/** What is open of the two signed papers. `likely`: the order's language, then the languages of where it goes, then the company's own. */
export function openPapers(checks: readonly Pick<ComplianceCheck, 'code' | 'state' | 'problems'>[], likely: readonly (string | null | undefined)[]): OpenPaper[] {
  const choices = [...new Set([...likely, 'en', 'it'].flatMap((language) => (language ? [language.trim().toLowerCase()] : [])).filter((language) => LANGUAGE.test(language)))]
  return DOCUMENT_KINDS.flatMap((kind) => {
    const check = checks.find((entry) => entry.code === kind)
    if (check?.state !== 'BLOCKED') return []
    const needed = [...new Set(check.problems.map((problem) => problem.path.split('/')[2] ?? '').filter((language) => LANGUAGE.test(language)))]
    return [{ kind, needed, choices: needed.length > 0 ? [] : choices }]
  })
}
