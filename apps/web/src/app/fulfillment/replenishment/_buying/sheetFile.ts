/** Buying — a file with lines (Excel or CSV) to plain cells. Only read, nothing in it is run. */
export const SHEET_TYPES = '.csv,.tsv,.txt,.xlsx'
export const SHEET_MAX = 5 * 1024 * 1024

export async function readSheet(file: File): Promise<string[][]> {
  if (file.size > SHEET_MAX) throw new Error('The file is over 5 MB. Keep only the columns with SKU, pieces and price.')
  if (!/\.xlsx$/i.test(file.name)) return readCsv(await file.text())
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  try { await book.xlsx.load(await file.arrayBuffer()) } catch { throw new Error('This file does not open. Save it again as Excel (.xlsx) or CSV.') }
  const rows: string[][] = []
  book.worksheets[0]?.eachRow({ includeEmpty: false }, (row) => {
    if (rows.length >= 20_000) return
    const cells: string[] = []
    for (let i = 1; i <= Math.min(row.cellCount, 60); i++) {
      const v = row.getCell(i).value
      // A formula gives its result; a number is written the plain way, so "1200.5" never becomes 12005.
      const plain = v && typeof v === 'object' && 'result' in v ? (v as { result?: unknown }).result : v
      cells.push(plain == null ? '' : typeof plain === 'number' ? String(plain) : plain instanceof Date ? plain.toISOString().slice(0, 10) : typeof plain === 'object' ? row.getCell(i).text : String(plain))
    }
    rows.push(cells)
  })
  return rows
}

/** A CSV or tab text to cells; quotes keep a comma. */
export function readCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, ''); const first = body.split('\n', 1)[0]
  const sep = [';', '\t', ','].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = [[]]; let cell = ''; let quoted = false
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (quoted) { if (c !== '"') cell += c; else if (body[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (c === '"' && !cell) quoted = true
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = '' }
    else if (c === '\n') { rows[rows.length - 1].push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) }
    else cell += c
  }
  rows[rows.length - 1].push(cell.replace(/\r$/, ''))
  return rows.filter((r) => r.some((c) => c.trim()))
}
