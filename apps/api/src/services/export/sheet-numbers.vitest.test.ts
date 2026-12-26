/** 2026-12-26 — an XLSX export held every price as the text `"76.32"` with quotation marks: Excel could not add them up. */
import { Prisma } from '@prisma/client'
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { renderExport } from './renderers.js'

describe('the XLSX file of an export', () => {
  it('🔴 a price is a number, a piece count too, an empty cost stays empty', async () => {
    const { bytes } = await renderExport({
      format: 'xlsx', filename: 'Products',
      columns: [{ id: 'sku', label: 'SKU' }, { id: 'costPrice', label: 'Cost price', format: 'currency' }, { id: 'stock', label: 'Stock', format: 'number' }],
      rows: [{ sku: '00123', costPrice: new Prisma.Decimal('76.32'), stock: 4 }, { sku: 'A-2', costPrice: null, stock: 0 }],
    } as never)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bytes.buffer as ArrayBuffer)
    const row = (n: number) => [1, 2, 3].map((c) => book.worksheets[0].getRow(n).getCell(c).value)
    expect(row(2)).toEqual(['00123', 76.32, 4])
    expect(row(3)).toEqual(['A-2', '', 0])
  })
})
