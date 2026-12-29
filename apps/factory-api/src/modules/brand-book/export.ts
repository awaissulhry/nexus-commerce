import type { FastifyInstance, FastifyRequest } from 'fastify'
import { BRAND_CUSTOMER_KINDS, CHANGE_KEYS, addressLineOf, deliveryAddressOf, type BrandCustomerKind } from '@nexus/factory-domain/brand-book/rules'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { appClock } from '../../platform/portal/tasks/clock'
import type { ExportCell, ExportLocale } from '@nexus/factory-domain/views/exports'
import { writeExport } from '../../platform/exports/writer'
import { bookWrite, openBook } from './access'
import { moneyOfCustomer, readCustomers } from './views'
import { asksAnything, bookTerms, keptRows } from './bar' // N33 F2
import { portalTimeZone } from '../../platform/portal/clock'

/**
 * Export of the brand's book (owr-s3-1, step 3; plan/S3-book-contract.md § 6; R3 § 3A "export and erasure per brand"; crm.js bulk
 * Export): ONE file per brand — its customers (the selected ones, or every customer in use) with their main contact, delivery address
 * and the number of orders linked, and with `payments=1`, only for a person with the price grain, Sold · Received · Remaining. Written
 * here in the partner scope and handed to the person's browser: never the office's export job, never a stored file the factory could
 * read. The brand's own history keeps that the book went out (who, when, how many). N33 F2: the file holds the rows of the screen — the
 * bars' terms (`f` Your customers, `f2` Payments) keep them as the book's read does (./bar.ts, over the views), the selected ones too.
 *
 *   GET /portal/brand-book/export?ids=<id,id…>&payments=0|1&format=CSV|XLSX&locale&f=&f2=
 */

const HEADINGS = Object.freeze({
  name: { it: 'Cliente', en: 'Customer' },
  kind: { it: 'Tipo', en: 'Kind' },
  contact: { it: 'Persona di contatto', en: 'Contact person' },
  phone: { it: 'Telefono (WhatsApp)', en: 'Phone (WhatsApp)' },
  email: { it: 'E-mail', en: 'E-mail' },
  address: { it: 'Indirizzo di consegna', en: 'Delivery address' },
  orders: { it: 'I suoi ordini', en: 'Its orders' },
  sold: { it: 'Venduto', en: 'Sold' },
  received: { it: 'Ricevuto', en: 'Received' },
  remaining: { it: 'Da ricevere', en: 'Remaining' },
  archived: { it: 'Archivio', en: 'Archive' },
})
const KIND_WORDS: Readonly<Record<BrandCustomerKind, { it: string; en: string }>> = Object.freeze({
  RIDER: { it: 'Pilota', en: 'Rider' },
  TEAM: { it: 'Team', en: 'Team' },
  SHOP: { it: 'Negozio', en: 'Shop' },
  COMPANY: { it: 'Azienda', en: 'Company' },
})
const YES = { it: 'Sì', en: 'Yes' }
const TITLE = { it: 'I vostri clienti', en: 'Your customers' }
const NO_PRICES = { it: 'Gli importi non fanno parte del vostro accesso: le colonne del denaro sono escluse.', en: 'Amounts are not part of your access: the money columns are left out.' }
const ROWS = (n: number) => ({ it: `${n} ${n === 1 ? 'cliente' : 'clienti'}`, en: `${n} ${n === 1 ? 'customer' : 'customers'}` })

export interface ExportQuery {
  readonly ids?: string | undefined
  readonly payments: '0' | '1'
  readonly format: 'XLSX' | 'CSV'
  readonly locale?: ExportLocale | undefined
  /** N33 F2: the bars' terms of the screen. */
  readonly f?: string | undefined
  readonly f2?: string | undefined
}

/** GET /portal/brand-customers/export (see the module's head): the file's bytes, name and type. */
export async function exportBook(app: FastifyInstance, request: FastifyRequest, query: ExportQuery): Promise<{ bytes: Uint8Array; fileName: string; contentType: string }> {
  const reader = await openBook(app, request)
  const locale: ExportLocale = query.locale ?? reader.locale
  const say = (words: { it: string; en: string }) => words[locale]
  const picked = new Set((query.ids ?? '').split(',').map((value) => value.trim()).filter(isUuid))
  const prices = reader.seesPrices && query.payments === '1'
  const details = reader.seesEndCustomers // N22 (session 6): a designer's file has no contact details
  // N33 F2: the bars' terms first (400 / 403 in words, before anything is read or written).
  const terms = bookTerms(reader.actor, query)
  const zone = await portalTimeZone(request)
  const today = businessDate(appClock(app).now(), zone)
  return bookWrite(reader, async (book) => {
    // The selected ones (in use or archived), else every customer in use.
    const all = await readCustomers(book.tx)
    const listed = (picked.size > 0 ? all.filter((row) => picked.has(row.id)) : all.filter((row) => row.archivedAt === null)).filter((row) => BRAND_CUSTOMER_KINDS.includes(row.kind as BrandCustomerKind))
    // The bars keep the views, as the screen's read (every wall first); no term: every row listed.
    const rows = asksAnything(terms) ? await keptRows(book.tx, reader, { listed, all }, terms, today) : listed
    const headings = [
      say(HEADINGS.name),
      say(HEADINGS.kind),
      ...(details ? [say(HEADINGS.contact), say(HEADINGS.phone), say(HEADINGS.email), say(HEADINGS.address)] : []),
      say(HEADINGS.orders),
      ...(prices ? [say(HEADINGS.sold), say(HEADINGS.received), say(HEADINGS.remaining)] : []),
      say(HEADINGS.archived),
    ]
    const body: ExportCell[][] = rows.map((row) => {
      const main = row.contacts[0] ?? null
      const address = deliveryAddressOf(row.addresses)
      const money = moneyOfCustomer(row)
      const currency = row.orders[0]?.currency ?? 'EUR'
      return [
        row.name,
        say(KIND_WORDS[row.kind as BrandCustomerKind]),
        ...(details ? [main?.name ?? null, main?.phone ?? null, main?.email ?? null, address ? addressLineOf(address) || null : null] : []),
        row.orders.length,
        ...(prices ? [{ minor: money.sold, currency }, { minor: money.received, currency }, { minor: money.open, currency }] : []),
        row.archivedAt ? say(YES) : null,
      ]
    })
    const bytes = await writeExport({ format: query.format, locale, title: say(TITLE), note: query.payments === '1' && !prices ? say(NO_PRICES) : null, headings, rows: body, tail: say(ROWS(body.length)) })
    // The brand's own history: the book went out (the book as a whole; how many customers).
    await book.change({ customerId: null, what: CHANGE_KEYS.exported, before: null, after: body.length })
    const extension = query.format === 'CSV' ? 'csv' : 'xlsx'
    return {
      bytes,
      fileName: `${say(TITLE).toLowerCase().replace(/\s+/g, '-')}-${businessDate(book.now, zone)}.${extension}`,
      contentType: query.format === 'CSV' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }
  })
}
