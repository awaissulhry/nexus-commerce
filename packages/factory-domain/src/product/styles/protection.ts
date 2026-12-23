import { CERTIFIED_CATEGORIES } from '../../compliance/cert-gate/gate'
import type { CheckResult } from '../../core/overrides'
import type { PpeCategory } from './rules'

/**
 * From protective to not protective, once a piece of the product was made or sold (or an order for it is confirmed). Everything that asks if a
 * garment protects somebody reads the product of today: one edit would make every piece out there harmless at once, a used one that comes back
 * as well as one with an accident. So it is a declaration, no edit: the right for the declarations of conformity, and a reason that is kept.
 * The same for a step down to category I: the certificate gate lets it through, so everything of it would be made and sold without one.
 * Before the first piece it stays a plain edit; the other way round it is always one.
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
