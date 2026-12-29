import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import type { CommandCaller } from '../../../core/command'
import { askHolder } from '../../../platform/tasks/ask-holder'
import { readStyle } from '../styles/store'

/**
 * POST /product/new-product/:styleId/ask — one card, due today, for the person who may do what the asker may not:
 *   RELEASE       "Look and release": the production manager puts a designer's product into use (product.bom.release)
 *   CERTIFICATE   "Does the certificate cover it too?": Quality, then the Owner (compliance.certificates.manage)
 * The asker sees the product (product.styles.view) and keeps tasks; nobody gets a right by it.
 */
const ASK: Readonly<Record<'RELEASE' | 'CERTIFICATE', { readonly permission: Permission; readonly roleFirst: string }>> = {
  RELEASE: { permission: PRODUCT_BOM_RELEASE, roleFirst: 'production_manager' },
  CERTIFICATE: { permission: CERTIFICATES_MANAGE, roleFirst: 'quality_inspector' },
}

export interface ProductAsk {
  readonly what: 'RELEASE' | 'CERTIFICATE'
  /** In the asker's own language. */
  readonly title: string
}
export interface Asked {
  readonly asked: { readonly what: ProductAsk['what']; readonly name: string | null }[]
  readonly askFailed: boolean
}

/**
 * The cards of "Make it", written right after the product is made. A card is the platform's own task (its own command): when one cannot be
 * written the product stays made, and the answer says that nobody was asked, so the page can offer it again.
 */
export async function askInTheSamePress(caller: CommandCaller, styleId: string, asks: readonly ProductAsk[], idempotencyKey?: string): Promise<Asked> {
  const asked: { what: ProductAsk['what']; name: string | null }[] = []
  for (const one of asks) {
    try {
      asked.push({ what: one.what, name: (await askAboutProduct(caller, styleId, one, idempotencyKey ? `${idempotencyKey}.${one.what}` : undefined)).asked })
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      return { asked, askFailed: true }
    }
  }
  return { asked, askFailed: false }
}

export async function askAboutProduct(caller: CommandCaller, styleId: string, body: ProductAsk, idempotencyKey?: string) {
  const style = await readStyle(caller, styleId)
  const companyId = style.companyId ?? (await caller.withClient((db) => db.company.findFirst({ orderBy: { code: 'asc' }, select: { id: true } })))?.id ?? null
  if (companyId === null) throw new NotFoundError('Company not found.', 'Questa società non si trova.')
  return askHolder(caller, { ...ASK[body.what], first: [], scope: { companyId, siteId: null, partyId: style.brandPartyId }, record: { type: 'Style', id: style.id }, title: body.title }, idempotencyKey)
}
