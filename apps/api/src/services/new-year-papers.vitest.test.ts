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
import { asked } from './insights/tabs.js'
import { taxPack } from './insights/tax-pack.js'

const { order, refund } = paperShop(() => database.client as any)
/** The year of a number, and the day on the paper, change at midnight UTC: 01:00 in Rome. So the hour after midnight in Rome still belongs to 2026. */
const OLD = new Date('2026-12-31T23:30:00Z'), NEW = new Date('2027-01-01T00:00:00Z')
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
