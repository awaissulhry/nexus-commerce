import { linesWordedFor } from '../../../platform/portal/product-name'
import type { FactoryClient } from '@nexus/factory-db'
import { addressLine } from '@nexus/factory-domain/documents/legal'
import type { DocumentLanguage, PostalAddress } from '@nexus/factory-domain/documents/model'
import { sendBackWords } from '@nexus/factory-domain/sales/portal-returns/label'
import { expectsGoods } from '@nexus/factory-domain/sales/returns/rules'
import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import type { CommandTx } from '../../../core/command'

/**
 * Where the goods of a return go back to, and what goes in the parcel: said on the customer's page, on the paper to print (./files.ts) and in
 * the mail of our yes. Read in the tenant's scope (the partner role reads no site).
 */

type Client = FactoryClient | CommandTx

/** A site's address as the papers write it; null: not kept, ask us. */
export const asAddress = (value: unknown): PostalAddress | null => {
  if (value === null || typeof value !== 'object') return null
  const entry = value as Record<string, unknown>
  return typeof entry.line1 === 'string' && typeof entry.postalCode === 'string' && typeof entry.city === 'string' && typeof entry.country === 'string'
    ? { line1: entry.line1, line2: typeof entry.line2 === 'string' ? entry.line2 : null, postalCode: entry.postalCode, city: entry.city, province: typeof entry.province === 'string' ? entry.province : null, country: entry.country }
    : null
}

/** The site a return goes back to, with its address in one line. */
export async function sendToOf(db: Client, siteId: string, language: DocumentLanguage): Promise<{ readonly name: string; readonly address: string | null } | null> {
  const site = await db.site.findUnique({ where: { id: siteId }, select: { name: true, address: true } })
  const address = asAddress(site?.address)
  return site ? { name: site.name, address: address ? addressLine(address, language) : null } : null
}

/** What our yes says in its mail beside the day: what goes in the parcel, where to, what to write on it. Null: nothing comes back (any more). */
export async function sendBackMailWords(db: Client, returnId: string, language: DocumentLanguage): Promise<string | null> {
  const rma = await db.returnAuthorisation.findUnique({ where: { id: returnId }, select: { status: true, siteId: true, customerSeq: true } })
  if (rma?.status !== 'AUTHORISED') return null
  const lines = (await linesWordedFor(db, await db.returnLine.findMany({ where: { returnId, removedAt: null }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { salesOrderLineId: true, description: true, size: true, quantity: true, outcomeWanted: true, creditWithoutReturn: true } }), language)).filter((line) => expectsGoods(line) && !line.creditWithoutReturn)
  const sendTo = await sendToOf(db, rma.siteId, language)
  return lines.length > 0 && sendTo ? sendBackWords({ language, number: customerRefOrDash('RETURN', rma.customerSeq), sendTo, lines }) : null
}
