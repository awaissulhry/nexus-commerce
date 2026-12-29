import { said } from '@nexus/factory-domain/core/errors'
import { productNamesIn } from '../portal/product-name'
import type { FactoryClient } from '@nexus/factory-db'
import type { ApprovalLocale, Words } from '@nexus/factory-domain/approvals-out/kinds'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { PURCHASING_MANAGE, PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { PURCHASING_SUBCONTRACT_MANAGE } from '@nexus/factory-domain/purchasing/subcontracting/permissions'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_MANAGE, QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
// B-TH-071: a project's approvals.
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { PROJECTS_MANAGE } from '@nexus/factory-domain/projects/permissions'
import type { CommandTx } from '../../core/command'
import { orderOwnFileRecords } from '../../modules/sales/orders/picture-set' // owr-s2-fl8
import { orderEndedWords, sameWords, words, type ApprovalRecord, type RecordAdapter, type RequestRef } from './adapter'

/**
 * Samples, colours, leathers, artworks (B-W2b-184) and, B-PR-29, fabrics and trims (COL-064 "approval requests to partners (samples)"; design
 * links.approve "Sample, colour, leather, artwork: photos and spec, comments with photo markup"; products.samples ›
 * Approval): asked on a record that has a thread and a partner — a brand's style, a quote or an order of a customer, a
 * purchase order of a supplier (a lab dip, a leather), a subcontract order of a workshop. The office sends the photos and
 * files of the record with it (copied onto the request); the answer is kept on the record's thread (the partner's own
 * message, signed) and its marks on the request's photo. No money on any of them.
 */

type Client = FactoryClient | CommandTx

interface Basics {
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
  readonly label: string | Words
  /** Why the record takes no request now (closed, cancelled), or null. */
  readonly closed: string | null
}

/** The records whose files go with a request: the record itself, unless the adapter names more (owr-s2-fl8: an order's own records). */
type FileRecords = (client: Client, recordId: string) => Promise<ReadonlyArray<{ readonly type: string; readonly id: string }>>

function sampleAdapter(recordType: string, view: Permission, ask: Permission, basics: (client: Client, id: string) => Promise<Basics | null>, labelWords: { it: string; en: string }, fileRecords?: FileRecords): RecordAdapter {
  return Object.freeze<RecordAdapter>({
    recordType,
    // B-PR-29 (08-backend §4.4): a fabric or a trim asked on the record's thread too (factory-domain approvals-out KIND_RULES).
    kinds: ['SAMPLE', 'COLOUR', 'LEATHER', 'ARTWORK', 'FABRIC', 'TRIM'],
    view,
    ask,
    async read(client, recordId): Promise<ApprovalRecord | null> {
      const row = await basics(client, recordId)
      if (!row) return null
      const label = typeof row.label === 'string' ? sameWords(row.label) : row.label
      const held =
        row.companyId === null
          ? said(`${label.en} is shared by every company: ask on a quote or an order of the customer.`, 'Questo campione è di tutte le società: chiedi su un’offerta o un ordine del cliente.')
          : row.partyId === null
            ? said(`${label.en} is made for no customer or supplier: ask on its quote or order.`, 'Questo campione non è di un cliente o fornitore: chiedi sulla sua offerta o sul suo ordine.')
            : row.closed
      return { companyId: row.companyId ?? '', siteId: row.siteId, partyId: row.partyId, label, held, thread: { type: recordType, id: recordId } }
    },
    async fileRecords(client, recordId) {
      return fileRecords ? fileRecords(client, recordId) : [{ type: recordType, id: recordId }]
    },
    async content(client, request, locale: ApprovalLocale) {
      const row = await basics(client, request.recordId)
      return { facts: row ? [{ label: words(locale, labelWords.it, labelWords.en), value: typeof row.label === 'string' ? row.label : row.label[locale] }] : [], revisedOrder: null }
    },
    // owr-s3-asks (N14 item 6): asked on an order that ended: no answer any more (its ask is withdrawn by sales.asksEndWithOrder).
    ...(recordType === 'SalesOrder' ? { answerHeld: async (client: Client, request: RequestRef, locale: ApprovalLocale) => orderEndedWords((await client.salesOrder.findUnique({ where: { id: request.recordId }, select: { status: true } }))?.status, locale) } : {}),
  })
}

const ended = (status: string, label: string, final: readonly string[]): string | null => (final.includes(status) ? `${label} is ${status.toLowerCase()}.` : null)

export const SAMPLE_ADAPTERS: readonly RecordAdapter[] = Object.freeze([
  sampleAdapter(
    'Style',
    PRODUCT_STYLES_VIEW,
    PRODUCT_STYLES_MANAGE,
    async (client, id) => {
      const row = await client.style.findUnique({ where: { id }, select: { companyId: true, brandPartyId: true, code: true, name: true } })
      if (!row) return null
      // Asked of its brand: each reader reads the product by the name it knows it by.
      const nameIn = async (locale: 'it' | 'en') => `${row.code} ${(await productNamesIn(client, [id], locale)).get(id) ?? row.name}`
      return { companyId: row.companyId, siteId: null, partyId: row.brandPartyId, label: { it: await nameIn('it'), en: await nameIn('en') }, closed: null }
    },
    { it: 'Modello', en: 'Style' },
  ),
  sampleAdapter(
    'Quote',
    QUOTES_VIEW,
    QUOTES_MANAGE,
    async (client, id) => {
      const row = await client.quote.findUnique({ where: { id }, select: { companyId: true, partyId: true, number: true, status: true } })
      return row ? { companyId: row.companyId, siteId: null, partyId: row.partyId, label: row.number, closed: ended(row.status, row.number, ['DECLINED', 'EXPIRED', 'CANCELLED']) } : null
    },
    { it: 'Offerta', en: 'Quote' },
  ),
  sampleAdapter(
    'SalesOrder',
    ORDERS_VIEW,
    ORDERS_MANAGE,
    async (client, id) => {
      const row = await client.salesOrder.findUnique({ where: { id }, select: { companyId: true, partyId: true, number: true, status: true } })
      return row ? { companyId: row.companyId, siteId: null, partyId: row.partyId, label: row.number, closed: ended(row.status, row.number, ['CLOSED', 'CANCELLED']) } : null
    },
    { it: 'Ordine', en: 'Order' },
    // owr-s2-fl8: the files of the order's OWN records (the picture's ONE rule, sales/orders/picture-set orderOwnFileRecords) — the
    // band's "Send the design for approval" sends the order's picture, often a line's design page (it was refused: "Not a file of this
    // record"). The request's own walls still hold per file (office.ts: priced, measurement sheets).
    (client, id) => orderOwnFileRecords(client, id),
  ),
  sampleAdapter(
    'PurchaseOrder',
    PURCHASING_VIEW,
    PURCHASING_MANAGE,
    async (client, id) => {
      const row = await client.purchaseOrder.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true, number: true, status: true } })
      return row ? { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId, label: row.number, closed: ended(row.status, row.number, ['CLOSED', 'CANCELLED']) } : null
    },
    { it: "Ordine d'acquisto", en: 'Purchase order' },
  ),
  sampleAdapter(
    'SubcontractOrder',
    PURCHASING_VIEW,
    PURCHASING_SUBCONTRACT_MANAGE,
    async (client, id) => {
      const row = await client.subcontractOrder.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true, number: true, status: true } })
      return row ? { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId, label: row.number, closed: ended(row.status, row.number, ['CLOSED', 'CANCELLED']) } : null
    },
    { it: 'Lavorazione', en: 'Subcontract order' },
  ),
  // ---- B-TH-071 (threads plan TH-5, PROJ-G15, PROJ.record-F10): asked of a project's outside company on the project's thread
  // (reading it is threads.read, asking is keeping it: projects.manage); an office-only project is held (nobody outside), a closed
  // one takes no request.
  sampleAdapter(
    'Project',
    THREADS_READ,
    PROJECTS_MANAGE,
    async (client, id) => {
      const row = await client.project.findUnique({ where: { id }, select: { companyId: true, partyId: true, number: true, name: true, status: true } })
      return row ? { companyId: row.companyId, siteId: null, partyId: row.partyId, label: `${row.number} ${row.name}`, closed: ended(row.status, row.number, ['CLOSED']) } : null
    },
    { it: 'Progetto', en: 'Project' },
  ),
  // ---- end B-TH-071
])
