/**
 * Invoices and credit notes at the change of the year: each year counts from 1 again, so what is made of the number alone must
 * still tell two years apart. An invented shop on PostgreSQL (PGlite).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, paperShop, TEST_ISSUER, words } from '../test-support/paper-shop.js'
import { assignCreditNoteNumber } from './credit-note.service.js'
import { fileMark, generateCreditNoteXml, generateFatturaPaXml } from './fattura-pa.service.js'
import { assignInvoiceNumber } from './fiscal-invoice.service.js'
import { invoiceHtml } from './fiscal-pdf.service.js'
import { asked } from './insights/tabs.js'
import { taxPack } from './insights/tax-pack.js'
import { taxPapers } from './numbers/tax.js'

const { order, refund } = paperShop(() => database.client as any)
/** One minute before midnight in Rome, and twenty minutes after it: then the server (UTC) still says 31 December 2026. */
const OLD = new Date('2026-12-31T22:59:00Z'), NEW = new Date('2026-12-31T23:20:00Z')
const sold = async (at: Date) => { const o = await order('EBAY', '122.00', [{ quantity: 1, price: '122.00' }]); return { id: o.id, number: (await inside(() => assignInvoiceNumber(o.id, { at }))).invoiceNumber } }
const paidBack = async (orderId: string, at: Date) => { const r = await refund(orderId, 12_200); return { id: r.id, number: (await inside(() => assignCreditNoteNumber(r.id, { at }))).creditNoteNumber } }

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

describe('the papers of two years', () => {
  let first: { id: string; number: string }, second: typeof first, noteOld: typeof first, noteNew: typeof first
  beforeAll(async () => {
    first = await sold(OLD); second = await sold(NEW)
    noteOld = await paidBack(first.id, OLD); noteNew = await paidBack((await sold(OLD)).id, NEW)
  })

  it('the numbers begin at 1 again, and the day on the paper is of the same year as its number', async () => {
    expect([first.number, second.number, noteOld.number, noteNew.number]).toEqual(['00001/2026', '00001/2027', 'NC-00001/2026', 'NC-00001/2027'])
    const { xml } = await inside(() => generateFatturaPaXml(second.id))
    expect([words(xml, 'Data')[0], words(xml, 'Numero')[0]]).toEqual(['2027-01-01', '00001/2027'])
  })

  it('the same day stands on the page to print', async () => {
    const day = async (id: string) => (await inside(() => invoiceHtml(id))).match(/Documento generato il ([\d/]+)/)![1]
    expect([await day(first.id), await day(second.id)]).toEqual(['31/12/2026', '01/01/2027'])
  })

  it('a paper that an older version numbered in that hour keeps its number and its day', async () => {
    const o = await order('EBAY', '122.00', [{ quantity: 1, price: '122.00' }])
    await inside(() => (database.client as any).fiscalInvoice.create({ data: { orderId: o.id, issuer: 'TEST-OLD', fiscalYear: 2026, sequenceNumber: 77, invoiceNumber: '00077/2026', issuedAt: NEW } }))
    const { xml } = await inside(() => generateFatturaPaXml(o.id))
    expect([words(xml, 'Data')[0], words(xml, 'Numero')[0]]).toEqual(['2026-12-31', '00077/2026'])
    const of = async (first: string, last: string) => (await inside(() => taxPapers({ firstDay: first, lastDay: last }))).invoices.map((i) => `${i.number} ${i.day}`).sort()
    expect(await of('2027-01-01', '2027-03-31')).toEqual(['00001/2027 2027-01-01'])
    expect((await of('2026-10-01', '2026-12-31')).filter((n) => n.startsWith('00077'))).toEqual(['00077/2026 2026-12-31'])
    await inside(() => (database.client as any).fiscalInvoice.deleteMany({ where: { orderId: o.id } }))
  })

  it('a credit note of January names its invoice of December by its own number and day', async () => {
    const { xml } = await inside(() => generateCreditNoteXml(noteNew.id))
    expect([words(xml, 'Numero')[0], words(xml, 'IdDocumento'), words(xml, 'Data')]).toEqual(['00001/2027', ['00002/2026'], ['2027-01-01', '2026-12-31']])
  })

  it('no two electronic files have the same name, and those of 2026 keep theirs', async () => {
    const files = await inside(async () => [await generateFatturaPaXml(first.id), await generateFatturaPaXml(second.id), await generateCreditNoteXml(noteOld.id), await generateCreditNoteXml(noteNew.id)])
    expect([files[0].filename, files[2].filename]).toEqual(['IT11111111111_00001.xml', 'IT11111111111_C0001.xml'])
    expect(new Set(files.map((f) => f.filename)).size).toBe(4)
    for (const f of files) expect(f.filename).toBe(`IT11111111111_${words(f.xml, 'ProgressivoInvio')[0]}.xml`)
  })

  it('the ZIP for the accountant over both years holds every file', async () => {
    const pack = await inside(async () => taxPack(await asked({ period: 'custom', first: '2026-12-01', last: '2027-01-31' }, new Date('2027-02-10T10:00:00Z'))))
    const names = Object.keys((await JSZip.loadAsync(pack.content)).files)
    expect([names.filter((n) => /^invoices\/.*\.xml$/.test(n)).length, names.filter((n) => /^credit-notes\/.*\.xml$/.test(n)).length]).toEqual([3, 2])
  })
})

describe('the first numbers of the new year', () => {
  it('count on by the day they are made, whatever the day of the order, and two at once get two numbers', async () => {
    // The orders of this shop are of 10 December.
    const at = (iso: string) => sold(new Date(iso))
    expect((await at('2027-01-02T10:00:00Z')).number).toBe('00002/2027')
    expect((await Promise.all([at('2027-01-02T10:00:00Z'), at('2027-01-02T10:00:00Z')])).map((x) => x.number).sort()).toEqual(['00003/2027', '00004/2027'])
    // No hole and no number twice, on both sides of midnight.
    const rows = await inside(() => (database.client as any).fiscalInvoice.findMany({ select: { fiscalYear: true, sequenceNumber: true }, orderBy: [{ fiscalYear: 'asc' }, { sequenceNumber: 'asc' }] })) as Array<{ fiscalYear: number; sequenceNumber: number }>
    expect(rows.map((r) => `${r.sequenceNumber}/${r.fiscalYear}`)).toEqual(['1/2026', '2/2026', '1/2027', '2/2027', '3/2027', '4/2027'])
  })
})

describe('the five signs in the name of an electronic file', () => {
  const LAST_INVOICE = 1_399_679, LAST_NOTE = 279_935

  it('a paper of 2026 or before keeps its name', () => {
    expect([fileMark('INVOICE', 2026, 1), fileMark('INVOICE', 2026, 1295), fileMark('INVOICE', 2025, 7), fileMark('CREDIT_NOTE', 2026, 36)]).toEqual(['00001', '000ZZ', '00007', 'C0010'])
  })

  it('from 2027 on: a letter of the year that is not C, and no name twice in 25 years, for an invoice or a credit note', () => {
    expect([fileMark('INVOICE', 2027, 1), fileMark('CREDIT_NOTE', 2027, 1), fileMark('INVOICE', 2028, 1), fileMark('INVOICE', 2029, 1), fileMark('INVOICE', 2051, LAST_INVOICE), fileMark('CREDIT_NOTE', 2051, LAST_NOTE)])
      .toEqual(['A0001', 'AU001', 'B0001', 'D0001', 'ZTZZZ', 'ZZZZZ'])
    const years = Array.from({ length: 26 }, (_, i) => 2026 + i)
    const names = years.flatMap((year) => [1, 2, 36, 9_999, 10_000, 99_999, LAST_NOTE].flatMap((n) => [fileMark('INVOICE', year, n), fileMark('CREDIT_NOTE', year, n)]))
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/^[0-9A-Z]{5}$/)
    for (const name of names.slice(14)) expect(name).toMatch(/^[ABD-Z]/)
  })

  it('a number without a place is refused, never cut', () => {
    expect(() => fileMark('INVOICE', 2027, LAST_INVOICE + 1)).toThrow('no file name for invoice 1399680 of 2027')
    expect(() => fileMark('CREDIT_NOTE', 2027, LAST_NOTE + 1)).toThrow('no file name for credit note 279936 of 2027')
    for (const [year, n] of [[2052, 1], [2027, 0], [2026, 36 ** 5]] as const) expect(() => fileMark('INVOICE', year, n)).toThrow('no file name')
  })
})
