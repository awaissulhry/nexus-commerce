import { CERTIFIED_CATEGORIES } from '../../compliance/cert-gate/gate'
import type { CheckResult } from '../../core/overrides'
import type { PpeCategory } from './rules'

/**
 * From protective to not protective, once a piece of the product was made or sold (or an order for it is confirmed). Everything that asks if a
 * garment protects somebody reads the product of today: one edit would make every piece out there harmless at once, a used one that comes back
 * as well as one with an accident. So it is a declaration, no edit: the right for the declarations of conformity, and a reason that is kept.
 * The same for a step down to category I: the certificate gate lets it through, so everything of it would be made and sold without one.
 * Before the first piece it stays a plain edit for other goods, never for riding clothing (`ridingWear`): it asks the same after a "yes", and when a
 * product is made with "no" from the start. The other way round it is always a plain edit.
 */
export const PROTECTION_GOES = 'PROTECTION_GOES'

/** What the change takes away: all of the protection, or (from category II or III down to I) the certificate that everything of it needs. */
export type ProtectionLost = 'ALL' | 'CERTIFICATE'
export function protectionLost(from: PpeCategory, to: PpeCategory): ProtectionLost | null {
  if (from !== 'NOT_PPE' && to === 'NOT_PPE') return 'ALL'
  return CERTIFIED_CATEGORIES.includes(from) && !CERTIFIED_CATEGORIES.includes(to) ? 'CERTIFICATE' : null
}

const OUT_THERE = { en: 'Pieces of this product are made, sold or ordered as protective', it: 'Ci sono capi di questo prodotto fatti, venduti o ordinati come protettivi' }
const LOST: Readonly<Record<ProtectionLost, { readonly en: string; readonly it: string }>> = {
  ALL: {
    en: 'From now on none of them counts as protective any more: not in a return, not in the warehouse, not after an accident.',
    it: 'Da ora nessuno di loro vale più come protettivo: né in un reso, né in magazzino, né dopo un incidente.',
  },
  CERTIFICATE: {
    en: 'From now on nobody asks for its certificate any more: it is made and sold without one.',
    it: 'Da ora nessuno chiede più il suo certificato: si fa e si vende senza.',
  },
}
const NO_RIGHT: Readonly<Record<ProtectionLost, { readonly en: string; readonly it: string }>> = {
  ALL: { en: 'only a person who keeps the declarations of conformity says that it is not protective any more.', it: 'solo chi tiene le dichiarazioni di conformità dice che non è più protettivo.' },
  CERTIFICATE: { en: 'only a person who keeps the declarations of conformity says that it needs no certificate any more.', it: 'solo chi tiene le dichiarazioni di conformità dice che non serve più il certificato.' },
}

/** `mayDeclare`: this person holds the right for the declarations of the product's company. */
export function protectionCheck(lost: ProtectionLost, mayDeclare: boolean): CheckResult {
  const said = mayDeclare ? { en: `${OUT_THERE.en}. ${LOST[lost].en}`, it: `${OUT_THERE.it}. ${LOST[lost].it}` } : { en: `${OUT_THERE.en}: ${NO_RIGHT[lost].en}`, it: `${OUT_THERE.it}: ${NO_RIGHT[lost].it}` }
  return { code: PROTECTION_GOES, words: said.en, said, overridable: mayDeclare }
}

/** Riding clothing: it usually protects, so "it does not" is always a declaration, also before the first piece. */
export const ridingWear = (productType: string): boolean => productType !== 'OTHER'
/** What a new product of this type says less than riding clothing does; null: nothing to declare (other goods, or it protects). */
export const declaredNo = (productType: string, category: PpeCategory): ProtectionLost | null => (ridingWear(productType) ? protectionLost('CATEGORY_II', category) : null)

/**
 * Its type becomes riding clothing, and "it does not protect" was said about other goods: that is no answer for a jacket. An edit that does not
 * say it again leaves the question open; one that does is asked as riding clothing is. Category I still counts as protective: it stays said.
 */
export const asksAgain = (current: { readonly productType: string; readonly ppeCategory: PpeCategory; readonly protectionSaid: boolean }, productType: string): boolean =>
  current.protectionSaid && current.ppeCategory === 'NOT_PPE' && !ridingWear(current.productType) && ridingWear(productType)

const NAMED = 3
const listed = (names: readonly string[], more: (count: number) => string): string => (names.length <= NAMED ? names.join(', ') : `${names.slice(0, NAMED).join(', ')} ${more(names.length - NAMED)}`)

/**
 * The first answer of products nobody spoke about yet, where it takes something away: what is out there already (`out`), and riding clothing
 * (`riding`), each by name. The same right and the same kept reason as for a product that was protective.
 */
export function answerCheck(facts: { readonly out: readonly string[]; readonly riding: readonly string[]; readonly lost: ProtectionLost; readonly mayDeclare: boolean }): CheckResult {
  const about = {
    en: [...(facts.out.length > 0 ? [`Pieces are ordered, made or sold already: ${listed(facts.out, (count) => `and ${count} more`)}.`] : []), ...(facts.riding.length > 0 ? [`Riding clothing usually protects: ${listed(facts.riding, (count) => `and ${count} more`)}.`] : [])].join(' '),
    it: [...(facts.out.length > 0 ? [`Ci sono già capi ordinati, fatti o venduti: ${listed(facts.out, (count) => `e altri ${count}`)}.`] : []), ...(facts.riding.length > 0 ? [`L’abbigliamento da moto di solito protegge: ${listed(facts.riding, (count) => `e altri ${count}`)}.`] : [])].join(' '),
  }
  const said = facts.mayDeclare
    ? { en: `${about.en} ${LOST[facts.lost].en} Write how you know it.`, it: `${about.it} ${LOST[facts.lost].it} Scrivi come lo sai.` }
    : { en: `${about.en} Only a person who keeps the declarations of conformity gives this answer.`, it: `${about.it} Questa risposta la dà solo chi tiene le dichiarazioni di conformità.` }
  return { code: PROTECTION_GOES, words: said.en, said, overridable: facts.mayDeclare }
}
