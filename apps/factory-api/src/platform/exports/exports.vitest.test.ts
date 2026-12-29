import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { ReportColumn } from '@nexus/factory-domain/insights/reports/definition'
import { loadReports } from '../../modules/insights/reports/registry'
import { processImporters } from '../imports/registry'
import { exportFormatsFor, exportSourceOf, processExportSources } from './registry'
import { formatsOf, pageOf, titleText } from './source'
import { lacksColumnRight, withColumnRights } from './source' // B-SA-020
import { pickColumns } from '@nexus/factory-domain/views/exports' // B-SA-020
import { EXPORT_SOURCES } from './sources'
import { REPORT_CODE_WORDS, reportCell, reportListKey } from './sources/reports'
import { moves } from './sources/moves' // N33
import { salesOrders } from './sources/sales-orders' // B-TH-008
import { styles } from './sources/styles' // N33
import { transfers } from './sources/transfers' // N33
import { sheetName } from './writer' // B-TH-008
import { withCustomFields } from '../fields/exports' // fix wave 2: the wrapped source keeps the column rights

/**
 * The export sources (B-W2a-23, B-W2b-11): every list source names a real Office list page, its words in both
 * languages, and an importer that exists when it offers the file for re-import; every report of the pack is a dynamic
 * source whose code words are the web catalogue's (apps/factory-web messages home-reports.json `code.*`: the API cannot
 * read the web's catalogue at run time, so the words are copied and this test holds them equal).
 */

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const WEB = fileURLToPath(new URL('../../../../factory-web', import.meta.url))

type Tree = { [key: string]: string | Tree }
const flatten = (tree: Tree, prefix = ''): Record<string, string> =>
  Object.entries(tree).reduce<Record<string, string>>((all, [key, value]) => (typeof value === 'string' ? { ...all, [`${prefix}${key}`]: value } : { ...all, ...flatten(value, `${prefix}${key}.`) }), {})
const reportWords = (locale: 'it' | 'en') => flatten(JSON.parse(readFileSync(`${WEB}/messages/${locale}/home-reports.json`, 'utf8')) as Tree)

describe('the list sources', () => {
  it('one per list key, each a real Office list page, with its own view permission', () => {
    expect(processExportSources().size).toBe(EXPORT_SOURCES.length)
    for (const source of EXPORT_SOURCES) {
      expect(existsSync(`${WEB}/src/app/(office)/w/[company]${pageOf(source)}/page.tsx`), `${source.listKey}: no page at ${pageOf(source)}`).toBe(true)
      expect(FACTORY_PERMISSIONS.isDeclared(source.permission as Permission), source.listKey).toBe(true)
      expect(Object.keys(source.columns).length, source.listKey).toBeGreaterThan(0)
    }
  })

  it('the same words in Italian and English', () => {
    for (const source of EXPORT_SOURCES) {
      if (!source.words) continue
      expect(Object.keys(source.words.it).sort(), source.listKey).toEqual(Object.keys(source.words.en).sort())
    }
  })

  it('"Full file for re-import" only where the importer exists, named by its key columns', () => {
    const offering = EXPORT_SOURCES.filter((source) => source.reimport)
    expect(offering.map((source) => source.listKey).sort()).toEqual(['products.materials', 'products.operations', 'purchasing.suppliers', 'sales.customers', 'warehouse.locations'])
    for (const source of EXPORT_SOURCES) {
      const formats = formatsOf(source)
      if (!source.reimport) {
        expect(formats, source.listKey).toEqual(['CSV', 'XLSX'])
        continue
      }
      expect(formats, source.listKey).toEqual(['CSV', 'XLSX', 'XLSX_REIMPORT'])
      expect(processImporters().get(source.reimport.importer), `${source.listKey}: importer ${source.reimport.importer}`).toBeDefined()
    }
  })
})

describe('every report is a source (XLSX of a report)', () => {
  it('home.reports.<key>: CSV and Excel, the report page as its address, the report’s columns with their grains', async () => {
    const reports = await loadReports(SRC)
    for (const report of reports) {
      const source = exportSourceOf(reportListKey(report.key))
      expect(source, report.key).toBeDefined()
      expect(exportFormatsFor(reportListKey(report.key))).toEqual(['CSV', 'XLSX'])
      expect(pageOf(source!)).toBe(`/home/reports/${report.key}`)
      expect(Object.keys(source!.columns)).toEqual(report.columns.map((column) => column.key))
      for (const column of report.columns) expect(source!.columns[column.key]!.grain, `${report.key}.${column.key}`).toBe(column.grain)
    }
    expect(exportSourceOf('home.reports.nothing.here')).toBeUndefined()
  })

  it('the code words are the web catalogue’s, and every code a report can show has them', async () => {
    for (const locale of ['it', 'en'] as const) {
      const web = Object.fromEntries(Object.entries(reportWords(locale)).filter(([key]) => key.startsWith('code.')))
      expect(REPORT_CODE_WORDS[locale], locale).toEqual(web)
    }
    for (const report of await loadReports(SRC)) {
      for (const column of report.columns.filter((entry) => entry.kind === 'code')) {
        for (const code of column.codes ?? []) expect(REPORT_CODE_WORDS.en[`code.${code}`], `${report.key}.${column.key}: ${code}`).toBeDefined()
      }
    }
  })

  it('a cell by its column’s kind: money in the row’s currency, codes in words, decimals as decimals', () => {
    const row = { id: 'r', record: null, currency: 'EUR', cells: { a: 'LATE', b: 123450, c: '18.5', d: '2026-10-31', e: 7, f: 'Rossi', g: null } }
    const words = (code: string) => REPORT_CODE_WORDS.it[code] ?? code
    const column = (key: string, kind: ReportColumn['kind']): ReportColumn => ({ key, label: key, kind })
    expect(reportCell(column('a', 'code'), row, words)).toBe('In ritardo')
    expect(reportCell(column('b', 'money'), row, words)).toEqual({ minor: 123450, currency: 'EUR' })
    expect(reportCell(column('c', 'percent'), row, words)).toEqual({ decimal: '18.5' })
    expect(reportCell(column('d', 'day'), row, words)).toEqual({ day: '2026-10-31' })
    expect(reportCell(column('e', 'number'), row, words)).toBe(7)
    expect(reportCell(column('f', 'text'), row, words)).toBe('Rossi')
    expect(reportCell(column('g', 'text'), row, words)).toBeNull()
  })
})

// ── B-TH-008 (WALL-G01, SHEET-G14): screen = file on Sales › Orders ────────────────────────────────────────────────────
describe('the orders file reads every term the screen reads (B-TH-008)', () => {
  const A = '0190a1b2-0000-7000-8000-00000000000a'
  const C = '0190a1b2-0000-7000-8000-0000000000c1'
  const query = (address: string) => salesOrders.query(new URLSearchParams(address)) as Record<string, unknown>

  it('keeps the customer, the company and the promise range with every rows view; Waiting for the customer is its own', () => {
    expect(query(`party=${A}`)).toEqual({ partyId: A, open: 'true', q: undefined })
    expect(query(`partyId=${A}&rows=all`)).toEqual({ partyId: A, q: undefined })
    expect(query(`party=${A}&late=true&q=SO-1`)).toEqual({ partyId: A, late: 'true', q: 'SO-1' })
    expect(query(`party=${A}&company=${C}&status=READY`)).toEqual({ partyId: A, companyId: C, status: 'READY', q: undefined })
    expect(query(`companyId=${C}&promiseFrom=2026-11-16&promiseTo=2026-11-22&rows=all`)).toEqual({ companyId: C, promiseFrom: '2026-11-16', promiseTo: '2026-11-22', q: undefined })
    expect(query(`reaccept=true&party=${A}`)).toEqual({ partyId: A, reaccept: 'true', q: undefined })
    expect(query('')).toEqual({ open: 'true', q: undefined })
  })

  it('refuses a malformed customer, company or day: never a file of every customer for one customer’s sheet', () => {
    expect(() => query('party=DEMO-C1')).toThrow(/Not a customer/)
    expect(() => query('company=nope')).toThrow(/Not a company/)
    expect(() => query('promiseFrom=2026-13-40')).toThrow(/Not a day/)
    expect(() => query('promiseFrom=2026-11-22&promiseTo=2026-11-16')).toThrow(/ends before it starts/)
  })

  it('says every status in both languages (a waiting or delivered order is never a raw code)', () => {
    // Round 5 (R9): the English word stays the catalogue's "Waiting for a yes", as the pill, the lane and the tile.
    expect(salesOrders.words?.it['status.PENDING_APPROVAL']).toMatch(/approv/)
    expect(salesOrders.words?.en['status.PENDING_APPROVAL']).toBe('Waiting for a yes')
    for (const locale of ['it', 'en'] as const) expect(salesOrders.words?.[locale]['status.DELIVERED']).toBeTruthy()
  })

  it('names the file after what it holds; the Excel tab keeps the rows it holds whole', () => {
    expect(titleText({ name: 'Orders - Brand Alpha S.r.l.', rows: '42 orders' }, 'Sales orders')).toBe('Orders - Brand Alpha S.r.l. - 42 orders')
    expect(titleText(null, 'Sales orders')).toBe('Sales orders')
    expect(sheetName('Orders - Brand Alpha - 3 orders', '3 orders')).toBe('Orders - Brand Alpha - 3 orders')
    const long = sheetName('Ordini - Brand Alpha Abbigliamento Tecnico S.r.l. - 1250 ordini', '1250 ordini')
    expect(long.length).toBeLessThanOrEqual(31)
    expect(long.endsWith(' - 1250 ordini')).toBe(true)
    expect(long.startsWith('Ordini - Brand')).toBe(true)
    expect(sheetName('Ordini di vendita: tutte le righe / [archivio] della stagione')).toBe('Ordini di vendita  tutte le rig')
  })
})
// ── end B-TH-008 ──

// ── B-TH-018 (ORD-G01, N22): the file writes what the sheet shows ─────────────────────────────────────────────────────────
describe('the orders file writes the sheet’s columns and reads its Brand term (B-TH-018)', () => {
  const B = '0190a1b2-0000-7000-8000-0000000000b1'
  const query = (address: string) => salesOrders.query(new URLSearchParams(address)) as Record<string, unknown>

  it('keeps the brand (a party or our own collection) with every rows view; a malformed one is refused', () => {
    expect(query(`brand=${B}`)).toEqual({ brand: B, open: 'true', q: undefined })
    expect(query('brand=own&rows=all')).toEqual({ brand: 'own', q: undefined })
    expect(query(`brand=${B}&status=READY`)).toEqual({ brand: B, status: 'READY', q: undefined })
    expect(() => query('brand=OWN')).toThrow(/Not a brand/)
    expect(() => query('brand=Brand Alpha')).toThrow(/Not a brand/)
  })

  it('has a column for every column of the sheet, money only with the price grain', () => {
    for (const key of ['picture', 'customerRef', 'company', 'brand', 'invoiced', 'invoicedAmount', 'requested', 'gross', 'daysLate', 'priority', 'season']) expect(salesOrders.columns[key], key).toBeDefined()
    expect(salesOrders.columns.invoicedAmount!.grain).toBe('price')
    expect(salesOrders.columns.gross!.grain).toBe('price')
    expect(salesOrders.columns.invoiced!.grain).toBeUndefined()
  })

  it('says Invoiced, the label words and every priority in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = salesOrders.words![locale]
      for (const code of ['invoiced.NONE', 'invoiced.PART', 'invoiced.ALL', 'brand.own', 'brand.hidden', 'priority.LOW', 'priority.NORMAL', 'priority.HIGH', 'priority.URGENT']) expect(words[code], `${locale} ${code}`).toBeTruthy()
    }
    expect(salesOrders.words!.it['invoiced.PART']).toBe('In parte')
    expect(salesOrders.words!.en['brand.own']).toBe('Own collection')
  })

  // F-SA-216 (sales page plan P15, P25): one meaning per word — the list rule ORDER_LATE_RISK is "Close to promise" ("At risk /
  // Late" is order health); the office's top priority level is "Top" ("Urgent" is the factory rush).
  it('writes the list rule as "Close to promise" and the office\'s top level as "Top", in both languages', () => {
    const row = { atRisk: { daysLeft: 3, daysBeforePromise: 5 }, priority: { level: 'URGENT' } } as never
    const say = (locale: 'it' | 'en') => (code: string) => salesOrders.words![locale][code] ?? code
    expect(salesOrders.columns.atRisk!.value(row, say('en'))).toBe('Close to promise (3 days left)')
    expect(salesOrders.columns.atRisk!.value(row, say('it'))).toBe('Vicino alla data promessa (mancano 3 giorni)')
    expect(salesOrders.columns.priority!.value(row, say('en'))).toBe('Top')
    expect(salesOrders.columns.priority!.value(row, say('it'))).toBe('Massima')
    // "At risk" is order health only (P15, kept): B-SA-070's Where it is cell says it as health.AT_RISK, and no other word does.
    for (const locale of ['it', 'en'] as const) {
      const saying = Object.entries(salesOrders.words![locale]).filter(([, text]) => /At risk|A rischio/.test(text)).map(([code]) => code)
      expect(saying, locale).toEqual(['health.AT_RISK'])
    }
  })
})
// ── end B-TH-018 ──

// ── B-SA-020 (sales page plan N7, pick P12; 17-review F-4: screen = file): made-to-measure on the orders file ──────────────────────
describe('the orders file reads kind=mtm and writes Made to measure and Riders, the riders only for a reader of measurements (B-SA-020)', () => {
  const query = (address: string) => salesOrders.query(new URLSearchParams(address)) as Record<string, unknown>
  const say = (code: string) => code
  const actor = (permissions: Permission[]) => ({ audience: 'office' as const, tenantId: '0190a1b2-0000-7000-8000-0000000000a1', grants: [{ permissions, companies: 'all' as const, sites: 'all' as const, parties: 'all' as const }] })

  it('keeps kind=mtm with every rows view; another kind is refused in words (a file of every order otherwise)', () => {
    expect(query('kind=mtm')).toEqual({ kind: 'mtm', open: 'true', q: undefined })
    expect(query('kind=mtm&rows=all')).toEqual({ kind: 'mtm', q: undefined })
    expect(query('kind=mtm&status=READY')).toEqual({ kind: 'mtm', status: 'READY', q: undefined })
    expect(() => query('kind=MTM')).toThrow('Not a kind: the file would hold more than the screen.')
    expect(() => query('kind=all')).toThrow('Not a kind: the file would hold more than the screen.')
  })

  it('Made to measure writes the units (0 is an answer); Riders the names and how many more, and needs sales.measurements.view', () => {
    expect(salesOrders.columns.madeToMeasure!.value({ madeToMeasure: null } as never, say)).toBe(0)
    expect(salesOrders.columns.madeToMeasure!.value({ madeToMeasure: { units: 3, waitingReview: 1, riders: null } } as never, say)).toBe(3)
    expect(salesOrders.columns.riders!.value({ madeToMeasure: { units: 3, waitingReview: 0, riders: { names: ['Rider A', 'Rider B'], count: 3 } } } as never, say)).toBe('Rider A, Rider B (+1)')
    expect(salesOrders.columns.riders!.value({ madeToMeasure: { units: 1, waitingReview: 0, riders: { names: ['Rider A'], count: 1 } } } as never, say)).toBe('Rider A')
    expect(salesOrders.columns.riders!.value({ madeToMeasure: null } as never, say)).toBeNull()
    expect(salesOrders.columns.riders!.permission).toBe('sales.measurements.view')
    expect(salesOrders.columns.madeToMeasure!.permission).toBeUndefined()
  })

  it('a person without the right gets no Riders column: left out and named, never an empty column', () => {
    const asked = [{ key: 'number', label: 'Number' }, { key: 'riders', label: 'Riders' }, { key: 'madeToMeasure', label: 'Made to measure' }]
    const picked = pickColumns(salesOrders.columns, asked, new Set())
    const without = withColumnRights(salesOrders, picked, actor(['orders.view', 'views.export']), {})
    expect(without.columns.map((column) => column.key)).toEqual(['number', 'madeToMeasure'])
    expect(without.omitted).toEqual([{ key: 'riders', label: 'Riders' }])
    const holder = withColumnRights(salesOrders, picked, actor(['orders.view', 'views.export', 'sales.measurements.view']), {})
    expect(holder.columns.map((column) => column.key)).toEqual(['number', 'riders', 'madeToMeasure'])
    expect(holder.omitted).toEqual([])
    expect(lacksColumnRight(salesOrders, 'riders', actor(['orders.view']), {})).toBe(true)
    expect(lacksColumnRight(salesOrders, 'number', actor(['orders.view']), {})).toBe(false)
    expect(lacksColumnRight(salesOrders, 'not-a-column', actor(['orders.view']), {})).toBe(false)
  })

  // Fix wave 2: the routes and the worker hold the list with its custom fields (platform/fields withCustomFields, B-TH-057): the
  // wrapper keeps each column's own right and reads the refusal on the view's own query, never its { inner, cf } wrapper.
  it('the wrapped source the routes use keeps the Riders and Supervisor rights and the rider-term refusal', () => {
    const wrapped = withCustomFields(salesOrders)
    expect(wrapped).not.toBe(salesOrders)
    expect(wrapped.columns.riders!.permission).toBe('sales.measurements.view')
    expect(wrapped.columns.supervisor!.permission).toBe('workorders.view')
    expect(lacksColumnRight(wrapped, 'riders', actor(['orders.view']), {})).toBe(true)
    expect(lacksColumnRight(wrapped, 'supervisor', actor(['orders.view']), {})).toBe(true)
    expect(lacksColumnRight(wrapped, 'supervisor', actor(['orders.view', 'workorders.view']), {})).toBe(false)
    const query = wrapped.query(new URLSearchParams('profile=0190a1b2-0000-7000-8000-0000000000c1'))
    expect(wrapped.refusal?.(actor(['orders.view']), query)).toBe('You may not narrow orders by rider.')
    expect(wrapped.refusal?.(actor(['orders.view', 'sales.measurements.view']), query)).toBeNull()
  })
})
// ── end B-SA-020 ──

describe('N33: the movements file reads the bar and every older term of its screen', () => {
  const query = (address: string) => (moves.query(new URLSearchParams(address)) as unknown as { ledger: Record<string, unknown>; keyed: boolean; postedSince: Date | null })
  const [item, lot, other] = ['01980000-0000-7000-8000-0000000000a1', '01980000-0000-7000-8000-0000000000b1', '01980000-0000-7000-8000-0000000000a2']

  it('an older stock key and the same key in the bar are one file; several materials are no key', () => {
    expect(query(`item=${item}&lot=${lot}`)).toEqual(query(`f=${encodeURIComponent(`material:${item};lot:${lot}`)}`))
    expect(query(`item=${item}`)).toMatchObject({ keyed: true, ledger: { f: `material:${item}` } })
    const several = query(`f=${encodeURIComponent(`material:${item},${other}`)}`)
    expect([several.keyed, typeof several.ledger.from]).toEqual([false, 'string'])
    // Days asked open the whole ledger, as on the screen.
    expect(query('f=date%3Athis-month').ledger.from).toBeUndefined()
  })

  it('the period by posting day and the moves dated apart reach the file', () => {
    const books = query('by=posting&period=7d&dated=back&reasons=SCRAP,NOPE')
    expect(books.ledger).toMatchObject({ f: 'dated:back', reasons: ['SCRAP'] })
    // The first day of the books is the company's day of this moment, worked out when the file is written.
    expect(books.postedSince).toBeInstanceOf(Date)
    expect([books.ledger.from, books.ledger.postedFrom]).toEqual([undefined, undefined])
    expect(query('period=7d').postedSince).toBeNull()
    expect(() => query('item=not-an-id')).toThrow()
  })
})

describe('N33: the transfers file reads an older link as its screen does', () => {
  const query = (address: string) => transfers.query(new URLSearchParams(address))

  it('a received transfer of an older link is one with a difference open or with none; the bar’s own state stays as it is', () => {
    expect(query('status=RECEIVED')).toMatchObject({ f: 'status:RECEIVED,CLOSED' })
    expect(query('status=SHIPPED&f=differences:true')).toMatchObject({ f: 'differences:true;status:IN_TRANSIT' })
    expect(query('status=RECEIVED&f=status:CLOSED')).toMatchObject({ f: 'status:CLOSED' })
    expect(query('status=NOPE')).not.toHaveProperty('f', expect.anything())
  })

  it('a term the file cannot follow is refused in words, beside an older status too', () => {
    expect(() => query('status=RECEIVED&f=wrong:1')).toThrow('one of its filters is not known')
    expect(() => query('status=RECEIVED&f=;;nonsense')).toThrow('one of its filters is not known')
  })
})

describe('N33: the products file reads its screen', () => {
  const query = (address: string) => styles.query(new URLSearchParams(address))
  const [type, customer] = ['01980000-0000-7000-8000-0000000000a1', '01980000-0000-7000-8000-0000000000b1']

  it('the chips, the product type, the customer and the family of an older link, and the bar’s own term', () => {
    expect(query('')).toMatchObject({ status: 'OPEN', f: undefined })
    expect(query(`view=waiting&type=${type}&brand=${customer}&q=race`)).toMatchObject({ status: 'ALL', q: 'race', f: `customer:${customer};type:${type};status:READY` })
    expect(query('family=OUR_RANGE&f=season:FW27')).toMatchObject({ status: 'OPEN', f: 'season:FW27;family:OUR_RANGE' })
    expect(query('f=status:ARCHIVED')).toMatchObject({ status: 'ALL', f: 'status:ARCHIVED' })
    expect(() => query('f=brand:1')).toThrow('one of its filters is not known')
  })

  it('a column per column of the table, the money ones with their grain', () => {
    expect(Object.keys(styles.columns)).toEqual(['product', 'type', 'status', 'revision', 'sizes', 'protection', 'orders', 'price', 'margin'])
    expect([styles.columns.price?.grain, styles.columns.margin?.grain]).toEqual(['price', 'margin'])
  })
})
