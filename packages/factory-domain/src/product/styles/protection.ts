import type { CheckResult } from '../../core/overrides'

/**
 * From protective to not protective, once a piece of the product was made or sold (or an order for it is confirmed). Everything that asks if a
 * garment protects somebody reads the product of today: one edit would make every piece out there harmless at once, a used one that comes back
 * as well as one with an accident. So it is a declaration, no edit: the right for the declarations of conformity, and a reason that is kept.
 * Before the first piece it stays a plain edit; the other way round it is always one.
 */
export const PROTECTION_GOES = 'PROTECTION_GOES'

export const protectionGoes = (from: string, to: string): boolean => from !== 'NOT_PPE' && to === 'NOT_PPE'

/** `mayDeclare`: this person holds the right for the declarations of the product's company. */
export function protectionCheck(mayDeclare: boolean): CheckResult {
  const said = mayDeclare
    ? {
        en: 'Pieces of this product are made, sold or ordered as protective. From now on none of them counts as protective any more: not in a return, not in the warehouse, not after an accident.',
        it: 'Ci sono capi di questo prodotto fatti, venduti o ordinati come protettivi. Da ora nessuno di loro vale più come protettivo: né in un reso, né in magazzino, né dopo un incidente.',
      }
    : {
        en: 'Pieces of this product are made, sold or ordered as protective: only a person who keeps the declarations of conformity says that it is not protective any more.',
        it: 'Ci sono capi di questo prodotto fatti, venduti o ordinati come protettivi: solo chi tiene le dichiarazioni di conformità dice che non è più protettivo.',
      }
  return { code: PROTECTION_GOES, words: said.en, said, overridable: mayDeclare }
}
