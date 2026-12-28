import { downloadBlob } from '@/design-system/lib/download'
import { csvFileName } from '@/design-system/grid'
import { columnsOf, csvOf, fileName, firstLines, type FileOf } from './file'

/** Writes the file of a list (`file.ts`) as CSV or as Excel; numbers stay numbers in Excel. */
export async function saveFile(f: FileOf, kind: 'csv' | 'xlsx', lines: boolean): Promise<void> {
  const name = csvFileName(fileName(f), {})
  if (kind === 'csv') { downloadBlob(new Blob([csvOf(f, lines)], { type: 'text/csv;charset=utf-8' }), name); return }
  const { Workbook } = (await import('exceljs')).default, book = new Workbook(), sheet = book.addWorksheet('Rank & share'), cols = columnsOf(f)
  if (lines) { for (const l of firstLines(f)) sheet.addRow([l]); sheet.addRow([]) }
  sheet.addRow(cols.map((c) => c.head)).font = { bold: true }
  for (const r of f.rows) sheet.addRow(cols.map((c) => c.of(r)))
  sheet.columns.forEach((c, i) => { c.width = i ? 18 : 44 })
  downloadBlob(new Blob([await book.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name.replace(/\.csv$/, '.xlsx'))
}
