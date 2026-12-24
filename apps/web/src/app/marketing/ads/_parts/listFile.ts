/**
 * A list as a file: what stands in the list now (its rows after filter, search and sort), with the columns that are shown or
 * with all of them. CSV holds the words of the cells; Excel holds numbers as numbers, so a person can add them up.
 */
import type { GridApi } from 'ag-grid-community'
import { downloadBlob } from '@/design-system/lib/download'
import { csvFileName, exportGridCsv, gridCsvSourceFromApi } from '@/design-system/grid'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function saveCsv<T>(api: GridApi<T>, name: string, narrowed: boolean): void {
  exportGridCsv(api, name, { narrowed })
}
export async function saveExcel<T>(api: GridApi<T>, name: string, narrowed: boolean, all: boolean): Promise<void> {
  const { Workbook } = (await import('exceljs')).default
  const source = gridCsvSourceFromApi(api, { columns: all ? 'all' : 'displayed' })
  const columns = source.columns.filter((c) => c.header.trim() && !c.colId.startsWith('ag-Grid') && c.colId !== 'actions')
  const rows = new Map<string, ReturnType<typeof api.getRowNode>>()
  api.forEachNodeAfterFilterAndSort((n) => { if (n.id) rows.set(n.id, n) })
  const book = new Workbook(), sheet = book.addWorksheet(name.slice(0, 30))
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.colId, width: c.colId === 'name' ? 44 : 18 }))
  sheet.getRow(1).font = { bold: true }
  for (const r of source.rows) if (r.isData) {
    const node = rows.get(r.key)
    sheet.addRow(columns.map((c) => {
      const raw = node ? api.getCellValue({ rowNode: node, colKey: c.colId, useFormatter: false }) : null
      return typeof raw === 'number' ? Math.round(raw * 100) / 100 : source.cell(r.key, c.colId) ?? ''
    }))
  }
  downloadBlob(new Blob([await book.xlsx.writeBuffer()], { type: XLSX }), csvFileName(name, { filtered: narrowed, ...(all ? { suffix: 'all' } : {}) }).replace(/\.csv$/, '.xlsx'))
}
