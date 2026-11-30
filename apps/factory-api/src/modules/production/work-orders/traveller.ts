import PDFDocument from 'pdfkit'
import { create as createQr } from 'qrcode'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { businessDate } from '@nexus/factory-domain/core/time'
import { pageLabel } from '@nexus/factory-domain/documents/compose'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { travellerPaper, type TravellerPaper, type TravellerTable } from '@nexus/factory-domain/production/work-orders/traveller'
import { floorCustomer } from '@nexus/factory-domain/production/floor-customer' // B-PR-11
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
// B-W2b-GF2 (G076): embedded fonts, so every European letter prints (the standard fonts printed "?").
import { FONT, printableText, useFonts } from '../../../platform/documents/fonts'
import { assertMay, officeContextOf } from './access'
import { readBasics } from './facts'
import { readWorkOrder, type Header, type Reader } from './store'
import { workOrderView } from './views'
// B-W2b-374: the options to make on the traveller.
import { groupCellsByOptions } from '@nexus/factory-domain/documents/options-block'
import { cellsPrinted } from '../../sales/configurator/printed'

/**
 * The work order traveller (B-W2b-51; MES-014 "Printable traveller (paper fallback)"; design production.workorders tab
 * wo-tab-traveller "Traveller PDF with QR", h.more "Print travellers (W2b)", the record's Documents tab): composed by
 * factory-domain production/work-orders/traveller and painted here on A4 portrait with the documents platform's
 * embedded fonts (B-W2b-GF2), the QR code drawn from the `qrcode` package's modules (no image, no font).
 *
 *   GET /production/work-orders/:id/traveller?language=it|en     workorders.view: one work order's traveller
 *   GET /production/work-orders/travellers?ids=a,b,…&language=   workorders.view: several in one PDF, in the order asked
 *                                                                (each starts on a new page and counts its own pages);
 *                                                                one the caller may not see → 404, nothing printed
 *
 * Made on request, stored nowhere (application/pdf, inline): the record is the truth and a new print is always current.
 * Per work order, operation and station: no person, no customer name (its code only, B-PR-11), no money.
 */

const REGULAR = FONT.regular
const BOLD = FONT.bold
const TEXT = '#111111'
const MUTED = '#555555'
const RULE = '#9a9a9a'
const SHADE = '#ececec'
const RUSH = '#b00020'
const MARGIN = { top: 36, bottom: 54, left: 36, right: 36 } as const
const FOOTER_TOP = 44
const QR_SIZE = 92

/** A `Content-Disposition` that opens the PDF in the browser, with an ASCII and a UTF-8 name. */
export function inlineDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

/** What one work order's traveller prints, read with one reader (the record's own view: the spec, cells, genealogy). */
async function paperOf(db: Reader, row: Header, language: DocumentLanguage, now: Date): Promise<TravellerPaper> {
  const basics = await readBasics(db, row)
  const view = await workOrderView(db, row, businessDate(now), basics)
  const site = await db.site.findUniqueOrThrow({ where: { id: row.siteId }, select: { timezone: true } })
  const colourway = (code: string, name: string) => (name && name !== code ? `${code} · ${name}` : code)
  // B-W2b-374 (XF3:03): the options each cell is made with (its order line's, else the values it names), grouped by colour.
  const cells = await db.workOrderSize.findMany({ where: { workOrderId: row.id }, select: { id: true, colourwayId: true, size: true, quantity: true, salesOrderLineId: true, optionValueIds: true, /* B-PR-11 */ partyId: true } })
  // B-PR-11 (L13): the customer's CODE only — its one customer, else its cells' (a mixed work order made before the rule).
  const customerIds = row.partyId ? [row.partyId] : [...new Set(cells.flatMap((cell) => (cell.partyId ? [cell.partyId] : [])))]
  const customer = floorCustomer(customerIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: customerIds } }, select: { code: true } }))
  const printed = await cellsPrinted(db, cells, language)
  const colourwayNames = new Map(view.cells.map((cell) => [cell.colourwayId, colourway(cell.colourwayCode, cell.colourwayName)]))
  const options = groupCellsByOptions(
    cells.map((cell) => ({ colourway: colourwayNames.get(cell.colourwayId) ?? '?', size: cell.size, quantity: cell.quantity, options: printed.get(cell.id) ?? [] })),
    view.style.sizes,
  )
  return travellerPaper(
    {
      number: view.number,
      batchNumber: view.batchNumber,
      status: view.status,
      kind: view.kind,
      rush: view.rush,
      priority: view.priority,
      dueDate: view.dueDate,
      site: { code: view.site.code, name: view.site.name },
      style: { code: view.style.code, name: view.style.name },
      revision: view.revision?.revision ?? null,
      orders: view.orders.map((order) => order.number),
      customer, // B-PR-11
      splitFrom: view.splitFrom?.number ?? null,
      note: view.note,
      holdReason: view.hold?.reason ?? null,
      releasedAt: row.releasedAt,
      sizes: view.style.sizes,
      cells: view.cells.map((cell) => ({ colourway: colourway(cell.colourwayCode, cell.colourwayName), size: cell.size, quantity: cell.quantity })),
      frozen: view.spec.frozen,
      operations: view.spec.operations.map((op) => ({ seq: op.seq, code: op.code, name: op.name, workCentre: op.workCentreCode, standardMinutes: op.standardMinutes, scanRequired: op.scanRequired })),
      materials: view.spec.materials.map((material) => ({ code: material.itemCode, name: material.itemName, colour: material.colourCode, planned: material.planned, uom: material.baseUom })),
      printedAt: now,
      timeZone: site.timezone,
      options,
    },
    language,
  )
}

/** GET …/:id/traveller: one work order's traveller. */
export async function travellerPdf(caller: CommandCaller, workOrderId: string, language: DocumentLanguage = 'it'): Promise<{ pdf: Buffer; fileName: string }> {
  return travellersPdf(caller, [workOrderId], language)
}

/** GET …/travellers?ids=: the travellers of several work orders in one PDF, each one the caller may see (else 404). */
export async function travellersPdf(caller: CommandCaller, workOrderIds: readonly string[], language: DocumentLanguage = 'it'): Promise<{ pdf: Buffer; fileName: string }> {
  const papers = await travellerPapers(caller, workOrderIds, language)
  const fileName = papers.length === 1 ? `${papers[0]!.meta.title}.pdf` : `${papers[0]!.title} (${papers.length}).pdf`
  return { pdf: await renderTravellers(papers), fileName }
}

/** What the travellers of the work orders print (the PDF's content: B-PR-11's floor test reads it), each one the caller may see. */
export async function travellerPapers(caller: CommandCaller, workOrderIds: readonly string[], language: DocumentLanguage = 'it'): Promise<TravellerPaper[]> {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const out: TravellerPaper[] = []
    for (const workOrderId of workOrderIds) {
      const row = await readWorkOrder(client, workOrderId)
      try {
        assertMay(context, WORKORDERS_VIEW, row)
      } catch (error) {
        if (error instanceof NotFoundError && workOrderIds.length > 1) throw new NotFoundError(`Work order ${workOrderId} not found.`)
        throw error
      }
      out.push(await paperOf(client, row!, language, now))
    }
    return out
  })
}

/** The PDF of one or more travellers (each from a new page; page numbers count per traveller). */
export async function renderTravellers(papers: readonly TravellerPaper[]): Promise<Buffer> {
  const first = papers[0]!
  const pdf = new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    compress: true,
    lang: first.language,
    displayTitle: true,
    info: {
      Title: printableText(papers.length === 1 ? first.meta.title : `${first.title} (${papers.length})`),
      Subject: printableText(papers.map((paper) => paper.number).join(', ')),
      Creator: PDF_CREATOR,
      Producer: PDF_CREATOR,
      CreationDate: new Date(first.meta.createdAt),
    },
  })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  const ranges: { paper: TravellerPaper; start: number; end: number }[] = []
  papers.forEach((paper, index) => {
    if (index > 0) pdf.addPage()
    const start = pdf.bufferedPageRange().start + pdf.bufferedPageRange().count - 1
    paint(pdf, paper)
    ranges.push({ paper, start, end: pdf.bufferedPageRange().start + pdf.bufferedPageRange().count - 1 })
  })
  for (const range of ranges) footers(pdf, range.paper, range.start, range.end)
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}

type TextOptions = PDFKit.Mixins.TextOptions & { font?: string; size?: number; color?: string }

function writer(pdf: PDFKit.PDFDocument) {
  const text = (value: string, x: number, y: number, options: TextOptions = {}): number => {
    const { font = REGULAR, size = 8.5, color = TEXT, ...rest } = options
    pdf.font(font).fontSize(size).fillColor(color).text(printableText(value), x, y, { lineGap: 1, ...rest })
    return pdf.y
  }
  const heightOf = (value: string, width: number, font = REGULAR, size = 8.5): number => pdf.font(font).fontSize(size).heightOfString(printableText(value), { width, lineGap: 1 })
  return { text, heightOf }
}

/** The QR code of `value` at (x, y), `size` points wide with its quiet zone (4 modules each side), black on white. */
function qrCode(pdf: PDFKit.PDFDocument, value: string, x: number, y: number, size: number): void {
  const { modules } = createQr(value, { errorCorrectionLevel: 'M' })
  const count = modules.size
  const unit = size / (count + 8)
  pdf.save().rect(x, y, size, size).fillColor('#ffffff').fill()
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      if (modules.get(row, column)) pdf.rect(x + (column + 4) * unit, y + (row + 4) * unit, unit, unit)
    }
  }
  pdf.fillColor('#000000').fill().restore()
}

function paint(pdf: PDFKit.PDFDocument, paper: TravellerPaper): void {
  const { text, heightOf } = writer(pdf)
  const left = MARGIN.left
  const right = pdf.page.width - MARGIN.right
  const width = right - left
  const bottom = (): number => pdf.page.height - MARGIN.bottom

  // The header: title, number, batch and the rush box on the left; the QR code and its number on the right.
  const headWidth = width - QR_SIZE - 16
  let y: number = MARGIN.top
  y = text(paper.title, left, y, { size: 10, color: MUTED, width: headWidth })
  y = text(paper.number, left, y + 1, { font: BOLD, size: 24, width: headWidth })
  if (paper.batch) y = text(paper.batch, left, y + 1, { font: BOLD, size: 11, width: headWidth })
  if (paper.rush) {
    const boxWidth = pdf.font(BOLD).fontSize(14).widthOfString(printableText(paper.rush)) + 20
    pdf.save().rect(left, y + 6, boxWidth, 22).fillColor(RUSH).fill().restore()
    // The word in the middle of the box, by the font's own line height.
    text(paper.rush, left, y + 6 + (22 - pdf.font(BOLD).fontSize(14).currentLineHeight(true)) / 2, { font: BOLD, size: 14, color: '#ffffff', width: boxWidth, align: 'center' })
    y += 32
  }
  const qrLeft = right - QR_SIZE
  qrCode(pdf, paper.qr, qrLeft, MARGIN.top, QR_SIZE)
  const qrBottom = text(paper.qr, qrLeft, MARGIN.top + QR_SIZE + 2, { size: 8, color: MUTED, width: QR_SIZE, align: 'center' })
  y = Math.max(y, qrBottom) + 8

  if (paper.banner) {
    const height = heightOf(paper.banner, width - 12, BOLD, 10) + 10
    pdf.save().rect(left, y, width, height).fillColor('#fde8e8').fill().restore()
    text(paper.banner, left + 6, y + 5, { font: BOLD, size: 10, color: '#a40000', width: width - 12, align: 'center' })
    y += height + 6
  }

  // The facts, three per row.
  const perRow = 3
  const cellWidth = width / perRow
  for (let start = 0; start < paper.facts.length; start += perRow) {
    const row = paper.facts.slice(start, start + perRow)
    const height = Math.max(...row.map((fact) => heightOf(fact.label, cellWidth - 8, REGULAR, 7) + heightOf(fact.value || ' ', cellWidth - 8, BOLD, 9.5))) + 7
    row.forEach((fact, index) => {
      const x = left + index * cellWidth
      pdf.save().rect(x, y, cellWidth, height).lineWidth(0.4).strokeColor(RULE).stroke().restore()
      const valueTop = text(fact.label, x + 4, y + 3, { size: 7, color: MUTED, width: cellWidth - 8 })
      text(fact.value, x + 4, valueTop + 1, { font: BOLD, size: 9.5, width: cellWidth - 8 })
    })
    y += height
  }
  y += 10

  const newPage = (): number => {
    pdf.addPage()
    return text(`${paper.title} ${paper.number} (${paper.footer.continued})`, left, MARGIN.top, { size: 8, color: MUTED, width }) + 6
  }
  for (const table of paper.tables) y = paintTable(pdf, table, y, { left, width, bottom, newPage }) + 10

  for (const note of paper.notes) {
    if (y + heightOf(note, width, REGULAR, 8) > bottom()) y = newPage()
    y = text(note, left, y, { size: 8, color: MUTED, width }) + 4
  }
}

/** One table: its title, a shaded header (again on each new page), the rows ruled; room to write by hand in empty cells. */
function paintTable(pdf: PDFKit.PDFDocument, table: TravellerTable, top: number, frame: { left: number; width: number; bottom: () => number; newPage: () => number }): number {
  const { text, heightOf } = writer(pdf)
  const { left, width, bottom, newPage } = frame
  const right = left + width
  const columns = table.columns.map((column) => ({ ...column, width: (width * column.width) / 1000 }))
  const headerHeight = Math.max(...columns.map((column) => heightOf(column.label || ' ', column.width - 6, BOLD, 7.5))) + 6
  // Room to write by hand: at least 16 points a row.
  const rowHeight = (cells: readonly string[], font: string): number => Math.max(16, ...cells.map((cell, index) => heightOf(cell || ' ', columns[index]!.width - 6, font, 8.5))) + 4
  const first = table.rows[0]
  let y = top
  // The title and the header start a page with the first row, measured in the font they print: never alone at a page's foot.
  if (y + heightOf(table.title, width, BOLD, 11) + 3 + headerHeight + (first ? rowHeight(first, REGULAR) : 18) > bottom()) y = newPage()
  y = text(table.title, left, y, { font: BOLD, size: 11, width }) + 3
  const header = (at: number): number => {
    pdf.save().rect(left, at, width, headerHeight).fillColor(SHADE).fill().restore()
    let x = left
    for (const column of columns) {
      text(column.label, x + 3, at + 3, { font: BOLD, size: 7.5, width: column.width - 6, align: column.align })
      x += column.width
    }
    return at + headerHeight
  }
  y = header(y)
  if (table.rows.length === 0) return text(table.empty, left + 3, y + 4, { size: 8, color: MUTED, width: width - 6 })
  const rows = [...table.rows.map((cells) => ({ cells, strong: false })), ...(table.total ? [{ cells: table.total, strong: true }] : [])]
  for (const row of rows) {
    const font = row.strong ? BOLD : REGULAR
    const height = rowHeight(row.cells, font)
    if (y + height > bottom()) y = header(newPage())
    let x = left
    row.cells.forEach((cell, index) => {
      const column = columns[index]!
      pdf.save().moveTo(x, y).lineTo(x, y + height).lineWidth(0.3).strokeColor(RULE).stroke().restore()
      text(cell, x + 3, y + 4, { font, size: 8.5, width: column.width - 6, align: column.align })
      x += column.width
    })
    pdf.save().moveTo(right, y).lineTo(right, y + height).lineWidth(0.3).strokeColor(RULE).stroke().restore()
    y += height
    pdf.save().moveTo(left, y).lineTo(right, y).lineWidth(0.4).strokeColor(RULE).stroke().restore()
  }
  return y
}

/** Each page of a traveller: the printing time, the number and "Page n of m" (its own pages). */
function footers(pdf: PDFKit.PDFDocument, paper: TravellerPaper, start: number, end: number): void {
  const { text } = writer(pdf)
  const left = MARGIN.left
  for (let index = start; index <= end; index++) {
    pdf.switchToPage(index)
    const right = pdf.page.width - MARGIN.right
    const width = right - left
    const savedBottom = pdf.page.margins.bottom
    pdf.page.margins.bottom = 0
    const top = pdf.page.height - FOOTER_TOP
    pdf.save().moveTo(left, top).lineTo(right, top).lineWidth(0.4).strokeColor(RULE).stroke().restore()
    text(`${paper.footer.printed} · ${paper.title} ${paper.number}`, left, top + 4, { size: 7, color: MUTED, width: width - 100 })
    text(pageLabel(paper.footer.page, index - start + 1, end - start + 1), right - 96, top + 4, { size: 7.5, color: MUTED, width: 96, align: 'right' })
    pdf.page.margins.bottom = savedBottom
  }
}
