import { suggestPartyCode } from '@nexus/factory-domain/parties/new-customer'
import type { ApiClient } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { createParty } from '../../parties/_shared/api'
import type { SupplierRow } from './api'

const TURNS = 9
/**
 * A supplier from its name alone, where a page asks for one that nobody wrote down yet. It opens as every new one (approved before the first order);
 * the rest is typed on its own page. Its code is taken: the same with a number.
 */
export async function supplierByName(api: ApiClient, name: string, at: { readonly language: 'en' | 'it'; /** The factory's own country, until its page says another. */ readonly country: string }): Promise<SupplierRow> {
  const words = name.trim()
  const code = suggestPartyCode(words) || 'SUPPLIER'
  for (let turn = 1; ; turn += 1) {
    try {
      const made = await createParty(api, { code: turn > 1 ? `${code.slice(0, 21)}-${turn}` : code, kind: 'ORGANISATION', legalName: words, roles: ['SUPPLIER'], country: at.country, currency: 'EUR', language: at.language, status: 'PROSPECT' })
      return { id: made.id, code: made.code, legalName: made.legalName, tradeName: made.tradeName, status: made.status }
    } catch (error) {
      const taken = isApiError(error) && error.kind === 'conflict' && error.issues.some((issue) => /(^|[/.])code$/.test(issuePath(issue)))
      if (!taken || turn >= TURNS) throw error
    }
  }
}
