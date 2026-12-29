import type { ApiClient } from '../../../../lib/api/client'
import { lookBefore, type Asked, type Goods, type InvoiceAsk } from './api'

/**
 * Several invoices with one press: first the question whether this company is linked to the tax office, then the press with its answer. A question
 * that was refused or got no answer says nothing about the link: then nothing goes (UNASKED) and the page says so. Taken for "not linked", the
 * customers would have their invoices and the tax office none, and nobody would hear of it.
 */
export async function sendInvoices(api: ApiClient, invoices: InvoiceAsk['items'], press: (body: InvoiceAsk) => Promise<Asked>): Promise<Asked | 'UNASKED'> {
  let way: Awaited<ReturnType<typeof lookBefore>>['taxOffice']
  try {
    way = (await lookBefore(api, invoices[0] as Goods)).taxOffice
  } catch {
    return 'UNASKED'
  }
  return press({ items: invoices, mail: true, taxOffice: way === 'linked' || way === 'practice' })
}
