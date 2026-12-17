import { COUNTRY_CODES } from '@nexus/factory-domain/parties/geo'
import { isEuMemberState } from '@nexus/factory-domain/tax/eu'

/**
 * Countries in the reader's language (Intl), for both doors: a name for a code, and the choices of a Country list. (Session 2 PR 2 —
 * moved out of the office's parties model so the order draft, which the portal draws too, names countries without an office file.)
 */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/** The countries a form offers, by their name in the page's language; Italy and the EU first. */
export function countryOptions(locale: string): Array<{ value: string; label: string }> {
  const all = COUNTRY_CODES.map((code) => ({ value: code, label: countryName(code, locale) }))
  const rank = (code: string) => (code === 'IT' ? 0 : isEuMemberState(code) ? 1 : 2)
  return all.sort((a, b) => rank(a.value) - rank(b.value) || a.label.localeCompare(b.label, locale))
}
