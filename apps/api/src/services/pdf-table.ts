/**
 * What every PDF drawn with pdfkit needs so that nothing lies on anything: how high words are, whether a part still fits on the
 * page, letters small enough for the longest word, and a table whose rows are never cut and whose heads stand on every page.
 *
 * pdfkit starts a new page by itself in the middle of a row, for each single cell that is too low. So a table asks for its room
 * BEFORE it draws, and never after.
 */
type Doc = PDFKit.PDFDocument
export interface PdfColumn { width: number; align?: 'left' | 'center' | 'right'; bold?: boolean }
export interface PdfTable {
  x: number
  columns: readonly PdfColumn[]
  heads: readonly string[]
  rows: ReadonlyArray<readonly string[]>
  /** The last row, in bold on a grey ground; it stays with the row before it. */
  foot?: readonly string[]
  size?: number
  /** Space above and below the words of a row; `side` = beside them. */
  pad?: number
  side?: number
  /** Lines around every cell; without: one line under the heads. */
  grid?: boolean
  colour?: string
}

const LINE = '#cbd5e1'
const NUMBER = /^[\d.,−–\- ]+$/
export const lowest = (doc: Doc): number => doc.page.height - doc.page.margins.bottom
/** A new page when `height` does not fit any more. True = there is one. */
export function room(doc: Doc, height: number): boolean {
  if (doc.y + height <= lowest(doc) || doc.y <= doc.page.margins.top) return false
  doc.addPage()
  return true
}
/** How wide the longest word is that cannot be broken: a line may end after a space, a "/" or a "-" (not before a digit). */
export function longestWord(doc: Doc, words: string, size: number): number {
  doc.fontSize(size)
  return Math.max(0, ...words.split(/\s+|(?<=[/-])(?!\d)/).map((word) => doc.widthOfString(word)))
}
/** The size at which the longest word fits into the width, in the font of now: a word gets smaller before it is broken. */
export function fitWords(doc: Doc, words: string, width: number, size: number, least = 6): number {
  const longest = longestWord(doc, words, size)
  return longest <= width ? size : Math.max(least, Math.floor((size * width * 10) / longest) / 10)
}

export function pdfTable(doc: Doc, table: PdfTable): void {
  const { x, columns, heads, rows, foot, size = 9, pad = 4, side = 3, grid = false, colour = '#0f172a' } = table
  const width = columns.reduce((sum, c) => sum + c.width, 0)
  const inner = (i: number) => columns[i].width - side * 2
  const font = (bold: boolean) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica')
  font(true)
  // One size for all heads, so that no word of them is broken. A number keeps its size, or gets smaller as a whole.
  const headSize = Math.min(size, ...heads.map((words, i) => fitWords(doc, words, inner(i), size)))
  type Look = 'head' | 'row' | 'foot'
  /** Font and size of one cell, set on the page. */
  const set = (words: string, i: number, look: Look) => {
    font(look !== 'row' || !!columns[i].bold)
    doc.fontSize(look === 'head' ? headSize : NUMBER.test(words) ? fitWords(doc, words.replace(/ /g, ''), inner(i), size) : size)
  }
  const heightOf = (cells: readonly string[], look: Look): number =>
    pad * 2 + Math.max(...columns.map((c, i) => { set(cells[i] ?? '', i, look); return doc.heightOfString(cells[i] || ' ', { width: inner(i), align: c.align }) }))
  const draw = (cells: readonly string[], height: number, look: Look, short = false): void => {
    const top = doc.y
    if (look === 'foot') doc.save().rect(x, top, width, height).fill('#f1f5f9').restore()
    let left = x
    columns.forEach((c, i) => {
      set(cells[i] ?? '', i, look)
      doc.fillColor(colour).text(cells[i] ?? '', left + side, top + pad, { width: inner(i), align: c.align, ...(short ? { height: height - pad * 2, ellipsis: '…' } : {}) })
      if (grid && i) doc.save().strokeColor(LINE).lineWidth(0.3).moveTo(left, top).lineTo(left, top + height).stroke().restore()
      left += c.width
    })
    if (grid) doc.save().strokeColor(LINE).lineWidth(0.5).rect(x, top, width, height).stroke().restore()
    else if (look === 'head') doc.save().strokeColor(LINE).lineWidth(0.5).moveTo(x, top + height).lineTo(x + width, top + height).stroke().restore()
    doc.y = top + height
  }
  const headHeight = heightOf(heads, 'head'), footHeight = foot ? heightOf(foot, 'foot') : 0
  // A row higher than a whole page ends with "…": it says that there is more.
  const most = lowest(doc) - doc.page.margins.top - headHeight - footHeight
  const full = rows.map((row) => heightOf(row, 'row')), heights = full.map((height) => Math.min(height, most))
  // The heads never stand alone at the foot of a page, and the sums never without the last row.
  room(doc, headHeight + (heights[0] ?? 0) + (rows.length === 1 ? footHeight : 0))
  draw(heads, headHeight, 'head')
  rows.forEach((row, i) => {
    if (i && room(doc, heights[i] + (i === rows.length - 1 ? footHeight : 0))) draw(heads, headHeight, 'head')
    draw(row, heights[i], 'row', heights[i] < full[i])
  })
  if (foot) draw(foot, footHeight, 'foot')
  font(false).fontSize(size)
}
