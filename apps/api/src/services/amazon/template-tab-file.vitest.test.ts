import { describe, expect, it } from 'vitest'
import { amazonTemplateSheets, oldAmazonFlatFileSheets, ooxmlWorkbook, type FixtureSheet } from '../pim/catalog-transfer-test/channel-file-fixtures.js'
import { mapAmazonWorkbook, checkLedger, excelDate } from '../pim/catalog-amazon-workbook.js'
import { amazonSpecFromDefinition } from '../pim/channel-specs/amazon.js'
import { readCsvDialect } from '../pim/catalog-csv-dialect.js'
import { readSourceFile } from '../pim/catalog-source-file.js'
import { readLetters } from '../pim/text-letters.js'
import { readAmazonTabFile, tabRows } from './template-tab-file.js'
import { detectAmazonTemplate } from './template-workbook.js'

/** Amazon's template as a tab file. Every file here is made up. */
const cell = (v: string) => /["\t\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
/** As Excel saves "Text (Tab delimited)": every row up to the last one, empty rows too. */
const asText = (sheet: FixtureSheet, eol = '\r\n') => { const last = Math.max(...Object.keys(sheet.rows).map(Number)); return Array.from({ length: last }, (_, i) => (sheet.rows[i + 1] ?? []).map(cell).join('\t')).join(eol) + eol }
const read = (text: string | Buffer, name = 'products.txt') => readAmazonTabFile(typeof text === 'string' ? Buffer.from(text) : text, name)
const latin = (text: string) => Buffer.from(text, 'latin1')
const KEYS = ['item_sku', 'feed_product_type', 'item_name', 'standard_price', 'quantity', 'fulfillment_center_id', 'update_delete']
/** A small file with Amazon's marker: few columns, market and language in a cell of row 1. */
const small = (rows: string[][], keys = KEYS, language = 'it_IT') => [['TemplateType=fptcustom', 'Version=2021.0101', `settings=contentLanguageTag=${language}&primaryMarketplaceId=amzn1.mp.o.APJ6JRA9NG5V4`], keys.map(k => k.toUpperCase()), keys, ...rows].map(r => r.map(cell).join('\t')).join('\r\n')

describe('the same as the workbook', () => {
  it('reads the new template and the old flat file into exactly what the workbook gives', async () => {
    for (const sheets of [amazonTemplateSheets(), oldAmazonFlatFileSheets()]) {
      const book = (await detectAmazonTemplate(await ooxmlWorkbook({ sheets }), { strict: true }))!, text = read(asText(sheets.at(-1)!), 'Modello')
      expect(text).toEqual(book)
      expect(book.rows.length).toBeGreaterThan(0)
    }
  })
  it('line ends of Windows, Linux and an old Mac; cells with a line break, a quotation mark or an open end', () => {
    for (const eol of ['\r\n', '\n', '\r']) expect(tabRows(['a\tb', '', '"two\nlines"\t"5"" wide"', '"Pro" jacket\t6" wide'].join(eol), 'x').map(r => [r.rowNum, [...r.cells]])).toEqual([[1, [[1, 'a'], [2, 'b']]], [2, []], [3, [[1, 'two\nlines'], [2, '5" wide']]], [4, [[1, '"Pro" jacket'], [2, '6" wide']]]])
  })
  it('a cell whose end nobody can tell stops the file: every column after it would be another one', () => {
    expect(() => tabRows('a\tb\n"Best jacket\t12\t5"\tx', 'list.txt')).toThrow('list.txt, row 2: a cell begins with a quotation mark, and Nexus cannot tell where it ends.')
  })
  it('takes a file of a few columns when Amazon\'s head line stands on top', () => {
    const parsed = read(small([['A-1', 'coat', 'Giacca', '99,90', '7', 'AMAZON_EU', '']]))
    expect(parsed.meta).toMatchObject({ grammar: 'legacy', marketplace: 'IT', contentLanguageTag: 'it_IT', attrRow: 3, sheet: 'products.txt' })
    expect(parsed.rows).toEqual([expect.objectContaining({ item_sku: 'A-1', quantity: '7', __action: 'replace' })])
  })
  it('the file of the old Nexus page: its market, and no product called "Required"', () => {
    const parsed = read([['TemplateType=customizable', 'Version=2025.0', 'ProductType=COAT', 'Marketplace=DE'], ['SKU', 'Type'], ['SKU', 'Typ'], ['contribution_sku#1.value', 'product_type#1.value'], ['Required', 'Optional'], ['A-1', 'COAT']].map(r => r.join('\t')).join('\r\n'))
    expect(parsed.meta.marketplace).toBe('DE'); expect(parsed.rows.map(r => r['contribution_sku#1.value'])).toEqual(['A-1'])
  })
})

describe('letters', () => {
  const words = 'Più leggera, für Männer, größer, d’été'
  it('reads è, ü and ß in a file that is not UTF-8, and says so', () => {
    const bytes = Buffer.concat([latin(small([])), latin('\r\nA-1\tcoat\tPi\xf9 leggera, f\xfcr M\xe4nner, gr\xf6\xdfer, d'), Buffer.from([0x92]), latin('\xe9t\xe9\t\t\t\t')])
    const parsed = read(bytes)
    expect(parsed.rows[0].item_name).toBe(words)
    expect(parsed.meta.notes).toEqual(['products.txt is not in UTF-8. Nexus read its letters as Windows-1252. Look at words with letters like è, ü or ß in the review.'])
  })
  it('reads UTF-8 with and without its mark, and "Unicode text" of Excel, without a word', () => {
    const text = small([['A-1', 'coat', words]])
    for (const bytes of [Buffer.from(text), Buffer.from(`\ufeff${text}`), Buffer.from(`\ufeff${text}`, 'utf16le'), Buffer.from(text, 'utf16le'), Buffer.from(`\ufeff${text}`, 'utf16le').swap16()]) {
      const parsed = read(bytes)
      expect(parsed.rows[0].item_name).toBe(words); expect(parsed.meta.notes).toBeUndefined()
    }
  })
  it('takes the letters of the language the file names: ł and ż are not £ and ¿', () => {
    const parsed = read(Buffer.concat([latin(small([], KEYS, 'pl_PL')), latin('\r\nA-1\tcoat\t'), Buffer.from([0xb3, 0xbf, 0xea])]))
    expect(parsed.rows[0].item_name).toBe('łżę')
  })
  it('a letter that was lost before, a shortened bar code and an Excel error refuse their cell, not the row', () => {
    const parsed = read(small([['A-1', 'coat', 'Pi\ufffd leggera', '#RIF!', '8,02346E+12', 'x', '']]))
    expect(parsed.meta.errorCells).toEqual({ 4: ['item_name', 'standard_price', 'quantity'] })
    expect(parsed.meta.notes).toEqual([expect.stringMatching(/^1 cell has letters that were lost before the file came here/)])
  })
  it('a CSV of Excel is read in its letters too, for a supplier file and for the Nexus CSV', async () => {
    const csv = latin('SKU;Name\r\nA-1;Pi\xf9 leggera\r\n')
    expect(readCsvDialect(csv).body.toString('utf8')).toContain('Più leggera')
    expect((await readSourceFile(csv, 'supplier.csv')).records).toEqual([{ SKU: 'A-1', Name: 'Più leggera' }])
    expect((await readSourceFile(latin('SKU\tName\r\nA-1\tM\xe4nner\r\n'), 'supplier.txt')).records).toEqual([{ SKU: 'A-1', Name: 'Männer' }])
    const good = Buffer.from('SKU;Name\nA-1;è\n'); expect(readCsvDialect(good).body).toBe(good)
    expect(readLetters(Buffer.from('')).text).toBe('')
    // One damaged letter in a UTF-8 file: only that one is lost, the others are not read as Windows letters.
    const hurt = Buffer.concat([Buffer.from('Qualità e città, più comodità, '), Buffer.from([0xe8]), Buffer.from(' così')])
    expect(readLetters(hurt)).toEqual({ text: 'Qualità e città, più comodità, \uFFFD così', charset: 'utf-8' })
    expect(readLetters(latin('Qualità, città, più, così, è'))).toEqual({ text: 'Qualità, città, più, così, è', charset: 'windows-1252' })
  })
})

describe('what it is not', () => {
  it('a listing report is refused: its prices and stock are never read from a file', () => {
    expect(() => read('item-name\tlisting-id\tseller-sku\tprice\tquantity\tasin1\nJacket\t1\tA-1\t99\t5\tB0'))
      .toThrow('products.txt is a listing report of Amazon, not a template. Prices and stock in it are not read from a file')
  })
  it('a price and stock file, another tab file and an empty file say what to do', () => {
    expect(() => read('TemplateType=PriceInventory\tVersion=2018\nsku\tprice\tquantity\nA-1\t9\t5')).toThrow(/row of column keys \(item_sku or contribution_sku\) was not found\. It may be a price and stock file, which Nexus does not read/)
    expect(() => read('Artikel\tName\n1\tJacke')).toThrow(/is not Amazon's tab file/); expect(() => read('')).toThrow(/is not Amazon's tab file/)
  })
  it('Amazon\'s own file is not mapped by hand', async () => {
    await expect(readSourceFile(Buffer.from(small([['A-1', 'coat']])), 'products.txt')).rejects.toThrow(/Import it as File type "Amazon template"/)
  })
})

describe('what it may change', () => {
  const attr = (properties: object) => ({ type: 'array', maxItems: 1, items: { type: 'object', properties } }), text = { value: { type: 'string' }, language_tag: { type: 'string' }, marketplace_id: { type: 'string' } }
  const specs = new Map([['COAT', amazonSpecFromDefinition({ marketplace: 'IT', productType: 'COAT', schemaDefinition: { required: [], properties: { item_name: attr(text) } } } as never)]])
  const map = (rows: string[][], keys?: string[]) => { const parsed = read(small(rows, keys)), out = mapAmazonWorkbook(parsed, specs, { accountId: 'a', marketplace: 'IT', language: 'it' }); expect(checkLedger(parsed, out)).toEqual({ unaccounted: [], duplicated: [], danglingRows: [] }); return out }
  it('🔴 never a stock number, of a warehouse or of FBA: the cell is named and kept out', () => {
    const out = map([['A-1', 'coat', 'Giacca', '99,90', '7', 'AMAZON_EU', 'PartialUpdate'], ['A-2', 'coat', 'Giacca', '', '12', 'DEFAULT', 'PartialUpdate']])
    expect(out.rows.map(r => r.field).filter(f => /quantity|stock|fulfil/i.test(f))).toEqual([])
    expect(out.exclusions.filter(e => e.field === 'quantity').map(e => e.message)).toEqual([expect.stringContaining('FBA stock is Amazon\'s (file value 7)'), expect.stringContaining('(file value 12)')])
    expect(out.rows.filter(r => r.field === 'price').map(r => [r.sku, r.value])).toEqual([['A-1', 99.9]])
  })
  it('"1.200" is asked, a shortened bar code and lost letters are refused, in words', () => {
    const out = map([['A-1', 'coat', 'Pi\ufffd', '1.200', '', '', 'PartialUpdate'], ['A-2', 'coat', '8,02E+12', '', '', '', 'PartialUpdate']])
    expect(out.rows.map(r => r.field)).toEqual(['productType', 'productType'])
    expect(out.issues.map(i => i.message)).toEqual([expect.stringMatching(/Letters of this text were lost/), expect.stringMatching(/1\.200 can be 1200 or 1,2/), expect.stringMatching(/Excel shortened this number \(8,02E\+12\)/)])
    expect(out.warnings.some(w => /letters that were lost/.test(w))).toBe(true)
  })
  it('🔴 a row whose SKU Excel shortened is refused: it never becomes a new product of that name', () => {
    const out = map([['8,02346E+12', 'coat', 'Giacca', '99', '', '', '']])
    expect([out.rows, out.issues.map(i => i.message)]).toEqual([[], [expect.stringMatching(/This SKU was damaged before the file came here \(8,02346E\+12\)/)]])
  })
  it('a date is read when it reads one way, and asked when it reads two ways', () => {
    expect(['31/12/2026', '31.12.2026', '03.04.2026', '12/31/2026', '05/05/2026', '2026-12-31', '46387', '1-12-2026 10:00'].map(d => { try { return excelDate(d) } catch (e) { return (e as Error).message } })).toEqual(['2026-12-31', '2026-12-31', '2026-04-03', '2026-12-31', '2026-05-05', '2026-12-31', '2026-12-31', '1-12-2026 10:00 can be 2026-12-01 or 2026-01-12. Write it like that in the file.'])
    expect(() => excelDate('31/02/2026')).toThrow(/is not a date/); expect(() => excelDate('12.31.2026')).toThrow(/is not a date/)
    const out = map([['A-1', 'coat', 'Giacca', '99', 'PartialUpdate', '79', '03/04/2026', '31/12/2026']], ['item_sku', 'feed_product_type', 'item_name', 'standard_price', 'update_delete', 'sale_price', 'sale_from_date', 'sale_end_date'])
    expect(out.rows.some(r => r.field === 'sale')).toBe(false); expect(out.issues.map(i => i.message)).toEqual([expect.stringMatching(/03\/04\/2026 can be 2026-04-03 or 2026-03-04/)])
  })
})
