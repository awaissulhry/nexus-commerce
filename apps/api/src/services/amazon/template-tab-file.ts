import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'
import { readLetters } from '../pim/text-letters.js'
import { findAttrRow, parseTemplateRows, SCAN_ROWS, type AmazonTemplateParse, type SheetRow } from './template-workbook.js'

/**
 * Amazon's template as a tab file (28 December 2026): the product sheet saved as "Text (Tab delimited)", `.txt` or `.tsv`, with the
 * head lines Amazon puts on top (`TemplateType=…` or `settings=…`, the names, the keys). It is read into the same shape as the
 * workbook, so everything after it is the same: what is a price, that stock is never read, which market it belongs to.
 *
 * What only a text file can do wrong, and what happens then: letters that are not UTF-8 are read in the letters of their
 * language; a bar code that Excel shortened (`8,05E+12`) and a letter that was lost before (`\uFFFD`) refuse their cell, never the
 * old value; a cell whose end nobody can tell stops the file, because every column after it would be another one.
 */
export const isTabFile = (filename: string) => /\.(txt|tsv|tab)$/i.test(filename)

const LOST = '\uFFFD'
const MARKER = /^(?:settings\d*|TemplateType)=/
/** Excel's own error words in the languages of our markets, `########`, and a number whose last digits are gone. */
const ERROR_CELL = /^#(?:N\/A|N\/D|NV|REF!|RIF!|BEZUG!|NAME\?|NOME\?|NOM\?|NOMBRE\?|VALUE!|VALORE!|WERT!|VALEUR!|VALOR!|¡VALOR!|DIV\/0!|NUM!|ZAHL!|NOMBRE!|NULL!|#+)$|^\d(?:[.,]\d+)?E\+\d{2,}$/i
/** The line of the old Nexus page under the keys. */
const NEED_WORD = /^(?:required|optional|conditional(?:ly required)?|preferred|recommended)$/i
const REPORT_COLUMNS = ['item-name', 'item-description', 'listing-id', 'seller-sku', 'asin1', 'product-id', 'open-date', 'fulfillment-channel', 'merchant-shipping-group', 'quantity', 'price', 'afn-fulfillable-quantity']

/**
 * Text → rows of cells, as Excel writes them: a cell stands in quotation marks when it holds one, a line break or a tab, and each mark
 * inside is doubled. A cell that only begins with a mark (`"Pro" jacket`, written by another program) is taken as it is.
 */
export function tabRows(text: string, filename: string): SheetRow[] {
  const rows: SheetRow[] = [], end = (c: string | undefined) => c === undefined || c === '\t' || c === '\n' || c === '\r'
  let at = 0, cells = new Map<number, string>(), col = 1, rowNum = 1
  while (at <= text.length) {
    let value: string, next: number
    let close = -1
    if (text[at] === '"') {
      close = at + 1
      for (;;) { close = text.indexOf('"', close); if (close === -1 || text[close + 1] !== '"') break; close += 2 }
      if (close !== -1 && !end(text[close + 1])) close = -1
    }
    if (close !== -1) {
      value = text.slice(at + 1, close).replace(/""/g, '"'); next = close + 1
      if (value.includes('\t')) throw new Error(`${filename}, row ${rowNum}: a cell begins with a quotation mark, and Nexus cannot tell where it ends. Open the file in Excel, save it as .xlsx and upload that.`)
    } else { next = at; while (!end(text[next])) next++; value = text.slice(at, next) }
    if (value.trim() !== '') cells.set(col, value)
    if (text[next] === '\t') { col++; at = next + 1; continue }
    rows.push({ rowNum, cells }); rowNum++
    if (next >= text.length) break
    at = next + (text[next] === '\r' && text[next + 1] === '\n' ? 2 : 1); cells = new Map(); col = 1
  }
  return rows
}

const words = (row: SheetRow) => [...row.cells.values()].map(v => v.trim())
/** The key row: the rule of the workbook, and with Amazon's marker on top also a file of a few columns. */
function keyRow(head: SheetRow[]): ReturnType<typeof findAttrRow> {
  const dense = findAttrRow(head)
  if (dense || !words(head[0] ?? { rowNum: 1, cells: new Map() }).some(v => MARKER.test(v))) return dense
  for (const attrRow of head.slice(1)) { const own = words(attrRow); if (own.includes('item_sku')) return { attrRow, grammar: 'legacy' }; if (own.some(v => v.startsWith('contribution_sku'))) return { attrRow, grammar: 'v2' } }
  return null
}

/** Reads the tab file, or says in one sentence what it is and where it belongs. Pure; runs in the parse worker. */
export function readAmazonTabFile(bytes: Uint8Array, filename: string): AmazonTemplateParse {
  const { text, charset } = readLetters(bytes, head => /contentLanguageTag=([a-z]{2})/i.exec(head)?.[1])
  const all = tabRows(text, filename).map(row => ({ ...row, cells: new Map([...row.cells].map(([col, v]) => [col, row.rowNum <= SCAN_ROWS ? v.trim() : v])) }))
  const head = all.filter(r => r.rowNum <= SCAN_ROWS), found = keyRow(head)
  if (!found) {
    const first = all.find(r => r.cells.size), top = first ? words(first).map(v => v.toLowerCase()) : []
    const reported = REPORT_COLUMNS.filter(c => top.includes(c))
    if (reported.length >= 3) throw new Error(`${filename} is a listing report of Amazon, not a template. Prices and stock in it are not read from a file: Nexus reads them from Amazon by itself. To take other columns, choose File type "Supplier or other file".`)
    if (first && words(first).some(v => MARKER.test(v))) throw new Error(`${filename} begins like a file of Amazon, but its row of column keys (item_sku or contribution_sku) was not found. It may be a price and stock file, which Nexus does not read. For products download the template again in Seller Central.`)
    throw new Error(`${filename} is not Amazon's tab file: it has no head lines of Amazon and no row of column keys (item_sku or contribution_sku). For another tab file choose File type "Supplier or other file" and say where its columns go.`)
  }
  const { attrRow } = found, under = all.find(r => r.rowNum > attrRow.rowNum && r.cells.size), need = under && words(under).every(v => NEED_WORD.test(v)) ? under : null
  let lost = 0
  for (const row of all) if (row.rowNum > attrRow.rowNum) for (const [col, v] of row.cells) {
    const gone = v.includes(LOST)
    if (gone) lost++
    if (gone || ERROR_CELL.test(v.trim())) (row.errors ??= new Set()).add(col)
  }
  const parsed = parseTemplateRows({ name: filename, head, eachRow: onRow => { for (const row of all) if (row.cells.size && row !== need && onRow(row) === false) return } }, found, { strict: true })
  // The old Nexus page wrote the market in a cell of its own.
  const own = words(head[0]).find(v => /^Marketplace=/.test(v))?.slice('Marketplace='.length).toUpperCase()
  if (!parsed.meta.marketplace && own && Object.values(MARKETPLACE_ID_TO_CODE).includes(own)) parsed.meta.marketplace = own
  const notes = [
    ...(charset === 'utf-8' || charset.startsWith('utf-16') ? [] : [`${filename} is not in UTF-8. Nexus read its letters as ${charset.replace('windows-', 'Windows-').replace('shift_jis', 'Shift JIS')}. Look at words with letters like è, ü or ß in the review.`]),
    ...(lost ? [`${lost} ${lost === 1 ? 'cell has' : 'cells have'} letters that were lost before the file came here (they show as ${LOST}). ${lost === 1 ? 'It is' : 'They are'} not imported. Save the file again from Excel as .xlsx.`] : []),
  ]
  if (notes.length) parsed.meta.notes = notes
  return parsed
}

/** A supplier's tab file is mapped column by column; Amazon's own has its own door and is never mapped by hand. */
export function refuseAmazonTabFile(bytes: Uint8Array, filename: string): void {
  const { text } = readLetters(bytes), first = text.slice(0, 200)
  if (MARKER.test(first.replace(/^"/, ''))) throw new Error(`${filename} is Amazon's own tab file. Import it as File type "Amazon template": its columns are known already.`)
}
