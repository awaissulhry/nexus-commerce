import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { fitText } from '@nexus/factory-domain/labels/zpl'
import { writeExport } from '../exports/writer'
import { printableText } from './fonts'

/**
 * A code that looks like a pair is no size: a lot, a customer's order, a serial number, an article and a colour leave the app exactly as they came in,
 * through everything that prints or writes. A size is said as the shop writes it only where the field IS a size (factory-domain product/sizes/shown).
 */
const CODES = ['24_118', '100_22', '004_117', 'IT_300', 'FR_12', 'M_L', 'UK_4', 'Lot 24_118', 'Your order 100_22']

describe('what is no size stays as it came in', () => {
  it('on a printed page and on a label', () => {
    expect(CODES.map((code) => printableText(code))).toEqual(CODES)
    expect(CODES.map((code) => fitText(code, 2000, 20))).toEqual(CODES)
  })
  it('in a file that somebody takes away', async () => {
    const file = Buffer.from(await writeExport({ format: 'CSV', locale: 'en', title: 'Lots', note: null, headings: ['Code'], rows: CODES.map((code) => [code]) })).toString('utf8')
    for (const code of CODES) expect(file).toContain(code)
  })
})

describe('a size in a file that somebody takes away', () => {
  const sheet = { locale: 'en' as const, title: 'Sizes', note: null, headings: ['Size', 'Lot'], rows: [[{ size: '6-8' }, '6-8']] }
  it('CSV: no spreadsheet makes the 6th of August of a size; a lot that looks the same is not touched', async () => {
    expect(Buffer.from(await writeExport({ ...sheet, format: 'CSV' })).toString('utf8')).toContain('6–8,6-8')
  })
  it('Excel: the cell says that it is text', async () => {
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await writeExport({ ...sheet, format: 'XLSX' })) as never)
    const cell = workbook.worksheets[0]!.getCell('A2')
    expect([cell.value, cell.numFmt]).toEqual(['6-8', '@'])
  })
})

