import PDFDocument from 'pdfkit'
// B-W2b-GF2 (G076): embedded fonts, so every European letter prints (the standard fonts printed "?").
import { FACES, oneLine, printableText, useFonts } from './fonts'
import { imageSizeOf } from '@nexus/factory-domain/branding/rules'
import { printablePicture } from '../branding/pictures'
import { pageLabel, type ComposedDocument } from '@nexus/factory-domain/documents/compose'
import { arrangePaper, cellBox, fittedSize, NUMBER_COLUMNS, TOTALS_GAP, type ArrangedCell, type ArrangedPaper, type ArrangedRow, type Content, type PictureBox, type TextLine, type TotalRow } from '@nexus/factory-domain/documents/look/arrange'
import { PAGE, type PaperTheme, type Type } from '@nexus/factory-domain/documents/look/theme'

/**
 * The shared PDF renderer (plan A1 §3.9; GAP-008): paints a composed document (factory-domain documents/compose.ts: every word and
 * number already decided) on A4 with pdfkit, as its look says (factory-domain documents/look/arrange.ts: what stands where, how
 * big, in which colour):
 *
 *   top      rows of things beside each other on twelve steps; a band of the look's colour goes to the edges of the page
 *   sheet    the lines: the columns of the look; their names again on every page; a row never breaks over two pages
 *   after    rows under the lines; room to the end of the page pushes what follows down to it
 *   foot     on every page: the legal line (art. 2250), the company's own words, the page label
 *
 * Each row is measured, then placed; one that does not fit goes to the next page, long words break line by line. So nothing can
 * cover anything, whatever the number of lines. A document without a look is painted exactly as every paper was before there were
 * looks (the style BEFORE: its numbers in look/theme.ts, its page here in BEFORE_PAGE); a look a person begins from it keeps the style
 * and is painted as every other look.
 *
 * Fonts (B-W2b-GF2, G076; owr-s3-7): embedded as subsets (./fonts.ts), so Polish, Greek, Czech and every other European letter
 * prints as written; a character the fonts lack (CJK, emoji) prints "?". Every box is measured in the font it prints.
 * Metadata comes from the composition only (the creation date is the document's date), so the same document gives the same bytes.
 */

export const PDF_CREATOR = 'Nexus Factory'

/** The page of a paper without a look: its margins, and where its foot begins. */
const BEFORE_PAGE = { margins: { top: 40, bottom: 60, left: 42, right: 42 }, footTop: 50 } as const
/** Its foot: the size of the words, the room beside them for the page number, and the end of the paper no printer reaches (4,2 mm). */
const BEFORE_FOOT_SIZE = 6.5
const BEFORE_FOOT_PAGE = 80
const BEFORE_FOOT_END = 12
/** With a look: from the last line of the foot to the end of the paper, and from the page to its foot. */
const FOOT_END = 20
const FOOT_GAP = 10
/** What stands at the foot takes at most a third of the page. */
const FOOT_MAX = PAGE.height / 3
const isLegalCell = (cell: ArrangedCell): boolean => cell.kind === 'legal' || cell.kind === 'page'
const isLegalRow = (row: ArrangedRow): boolean => row.cells.some(isLegalCell)
/** The room inside a band, above and under what stands on it. */
const BAND_PAD = 18

type Pdf = PDFKit.PDFDocument

/** The PDF of a composed document. */
export async function renderDocumentPdf(document: ComposedDocument): Promise<Buffer> {
  const arranged = arrangePaper(document)
  const before = isOld(document)
  const pdf = new PDFDocument({
    size: 'A4',
    margins: before ? BEFORE_PAGE.margins : { top: arranged.edge, bottom: FOOT_END, left: arranged.edge, right: arranged.edge },
    bufferPages: true,
    compress: true,
    lang: document.language,
    displayTitle: true,
    info: {
      Title: printableText(document.meta.title),
      Author: printableText(document.meta.author),
      Subject: printableText(document.meta.subject),
      Keywords: printableText(document.meta.keywords),
      Creator: PDF_CREATOR,
      Producer: PDF_CREATOR,
      CreationDate: new Date(document.meta.createdAt),
    },
  })
  useFonts(pdf, arranged.letters)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  new Painter(pdf, arranged, await picturesOf(document, arranged), before).paint(document)
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}

/** Whether something at the foot of this paper finds no room there: a look is not kept like that (./looks/looks.ts). */
export async function footIsFull(document: ComposedDocument): Promise<boolean> {
  const arranged = arrangePaper(document)
  if (isOld(document) || arranged.foot.every((row) => row.cells.every(isLegalCell))) return false
  const pdf = new PDFDocument({ size: 'A4', margins: { top: arranged.edge, bottom: FOOT_END, left: arranged.edge, right: arranged.edge } })
  useFonts(pdf, arranged.letters)
  return new Painter(pdf, arranged, await picturesOf(document, arranged), false).footIsFull
}

/** A paper no look dresses: painted on its old page, point for point. A look begun from it (style BEFORE) is painted as every look. */
const isOld = (document: ComposedDocument): boolean => !document.look

const sourceKey = (picture: PictureBox): string => (typeof picture.source === 'string' ? picture.source : picture.source.fileId)

/**
 * The pictures an arrangement shows: the company's logo (B-W2b-161, PLT-228: compose's issuer.logo), its logo for dark grounds, the
 * look's own. Their bytes are read now: every PDF is painted outside a command's transaction. One that cannot be read, or does not
 * open to its last byte, is left out: a document is never refused for a picture, nor the process ended by one.
 */
async function picturesOf(document: ComposedDocument, arranged: ArrangedPaper): Promise<Map<string, Buffer>> {
  const wanted = [...arranged.top, ...arranged.after, ...arranged.foot].flatMap((row) => row.cells).flatMap((cell) => {
    if (cell.content?.type === 'picture') return [cell.content.picture]
    return cell.content?.type === 'words' && cell.content.picture ? [cell.content.picture] : []
  })
  const loaded = new Map<string, Buffer>()
  for (const picture of wanted) {
    const key = sourceKey(picture)
    if (loaded.has(key)) continue
    try {
      const bytes = picture.source === 'LOGO' ? await document.issuer.logo?.load() : picture.source === 'LOGO_DARK' ? await document.look?.logoDark?.load() : await document.look?.pictures?.(picture.source.fileId)
      const ready = bytes ? await printablePicture(bytes) : null
      if (ready) loaded.set(key, ready)
    } catch {
      // Left out: see above.
    }
  }
  return loaded
}

interface TextOptions {
  readonly bold?: boolean
  readonly italic?: boolean
  readonly size: number
  readonly ink: string
  readonly width: number
  readonly align?: 'left' | 'center' | 'right'
}

const ALIGN = { LEFT: 'left', CENTRE: 'center', RIGHT: 'right' } as const
/** Between two places to sign. */
const SIGNATURE_GAP = 12
/** The slant of italic letters (neither face ships an italic file). */
const SLANT = 12

class Painter {
  private readonly theme: PaperTheme
  private readonly left: number
  private readonly right: number
  private readonly width: number
  /** The last y a page's own content may reach. */
  private readonly bottom: number
  private readonly footTop: number
  private readonly images = new Map<string, PDFKit.Mixins.ImageSrc>()
  /** What stands at the foot of every page, and the words that found no room there: they stand under the lines, once. */
  private readonly foot: readonly ArrangedRow[]
  private readonly spilled: readonly ArrangedRow[]

  constructor(
    private readonly pdf: Pdf,
    private readonly paper: ArrangedPaper,
    private readonly pictures: ReadonlyMap<string, Buffer>,
    private readonly before: boolean,
  ) {
    this.theme = paper.theme
    this.left = pdf.page.margins.left
    this.right = pdf.page.width - pdf.page.margins.right
    this.width = this.right - this.left
    if (this.before) {
      // The foot has its place for three lines; a longer one (the company's words may be a thousand letters) begins higher up.
      const lines = paper.foot.flatMap((row) => row.cells).flatMap((cell) => (cell.content?.type === 'words' ? cell.content.lines : []))
      const height = 4 + lines.reduce((sum, line, index) => sum + (index > 0 ? 1 : 0) + this.heightOf(line.text, this.width - BEFORE_FOOT_PAGE, false, BEFORE_FOOT_SIZE), 0)
      this.footTop = pdf.page.height - Math.max(BEFORE_PAGE.footTop, height + BEFORE_FOOT_END)
      this.bottom = this.footTop - (BEFORE_PAGE.margins.bottom - BEFORE_PAGE.footTop)
      this.foot = paper.foot
      this.spilled = []
    } else {
      // The legal line and the page number have their place on every page first; then the rest, up to a third of the page.
      const rows = paper.foot.flatMap((row) => (isLegalRow(row) && this.rowHeight(row) > FOOT_MAX ? [{ ...row, cells: row.cells.filter(isLegalCell) }, { ...row, cells: row.cells.filter((cell) => !isLegalCell(cell)) }].filter((part) => part.cells.length > 0) : [row]))
      let room = FOOT_MAX - rows.filter(isLegalRow).reduce((sum, row) => sum + this.rowHeight(row), 0)
      const fits = (row: ArrangedRow): boolean => {
        if (isLegalRow(row)) return true
        const height = this.rowHeight(row)
        if (height > room) return false
        room -= height
        return true
      }
      const kept = rows.filter(fits)
      this.foot = kept
      this.spilled = rows.filter((row) => !kept.includes(row))
      this.footTop = pdf.page.height - FOOT_END - 6 - this.foot.reduce((sum, row) => sum + this.rowHeight(row), 0)
      this.bottom = this.footTop - FOOT_GAP
    }
  }

  /** Something of the foot found no room there. */
  get footIsFull(): boolean {
    return this.spilled.length > 0
  }

  paint(document: ComposedDocument): void {
    let y = this.pdf.page.margins.top
    this.paper.top.forEach((row, index) => {
      if (row.band) y = this.paintBand(row, index === 0 ? 0 : y)
      else if (index > 0 && y + this.rowHeight(row) > this.bottom) y = this.paintOver(row, y)
      else {
        this.paintRow(row, y)
        y += this.rowHeight(row)
      }
      y += row.gapAfter
      if (index === 0 && this.paper.banner) y = this.paintBanner(this.paper.banner, y)
    })
    y = this.paintSheet(y)
    const fill = this.paper.after.findIndex((row) => row.cells.length === 1 && row.cells[0]!.content?.type === 'space' && row.cells[0]!.content.height === 'FILL')
    const place = fill < 0 ? this.paper.after.length : fill
    const after = [...this.paper.after.slice(0, place), ...this.spilled.map((row) => ({ ...row, gapAfter: this.theme.gapRow })), ...this.paper.after.slice(place)]
    after.forEach((row, index) => {
      y = this.paintAfter(row, y, after.slice(index + 1))
    })
    this.paintFoots(document)
  }

  // ── text ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  private face(bold: boolean | undefined): string {
    const faces = FACES[this.paper.letters]
    return bold ? faces.bold : faces.regular
  }

  private say(value: string): string {
    return printableText(value, this.paper.letters)
  }

  /**
   * The words as they are drawn in a box `width` wide (the font and its size are set). Spaces that do not break hold a bank number together
   * (look/arrange.ts); on the paper they are plain ones, so that every bank takes a number copied from it: the line ends here, before it.
   */
  private kept(value: string, width: number): string {
    const said = this.say(value)
    if (!said.includes('\u00a0')) return said
    const lines = ['']
    for (const word of said.split(' ')) {
      const line = lines.at(-1)!
      const longer = line === '' ? word : `${line} ${word}`
      if (line !== '' && this.pdf.widthOfString(longer) > width) lines.push(word)
      else lines[lines.length - 1] = longer
    }
    return lines.join('\n').replaceAll('\u00a0', ' ')
  }

  private text(value: string, x: number, y: number, options: TextOptions): number {
    this.pdf.font(this.face(options.bold)).fontSize(options.size).fillColor(options.ink)
    this.pdf.text(this.kept(value, options.width), x, y, { lineGap: 1, width: options.width, ...(options.align && options.align !== 'left' ? { align: options.align } : {}), ...(options.italic ? { oblique: SLANT } : {}) })
    return this.pdf.y
  }

  private heightOf(value: string, width: number, bold: boolean | undefined, size: number): number {
    this.pdf.font(this.face(bold)).fontSize(size)
    return this.pdf.heightOfString(this.kept(value, width), { width, lineGap: 1 })
  }

  private inkOf(type: Type): string {
    return type.mine ? this.paper.inkMine : type.muted ? this.theme.muted : this.theme.text
  }

  private lineHeight(line: TextLine, width: number): number {
    if (line.oneLine) return this.pdf.font(this.face(line.bold)).fontSize(line.size).currentLineHeight(true) + 1
    if (line.value !== undefined) return this.fits(line, width) ? this.heightOf('X', width, false, line.size) : this.heightOf(`${line.text} ${line.value}`, width, true, line.size)
    return this.heightOf(line.text, width, line.bold, line.size)
  }

  /** The two halves of "Number INV-0046" on one line. */
  private fits(line: TextLine, width: number): boolean {
    return this.halves(line).total <= width
  }

  private halves(line: TextLine): { readonly label: number; readonly total: number } {
    const label = this.pdf.font(this.face(false)).fontSize(line.size).widthOfString(`${this.say(line.text)} `)
    const value = this.pdf.font(this.face(true)).fontSize(line.size).widthOfString(this.say(line.value ?? ''))
    return { label, total: label + value }
  }

  private paintLine(line: TextLine, x: number, y: number, width: number, align: 'left' | 'center' | 'right'): number {
    if (line.oneLine) {
      this.pdf.font(this.face(line.bold)).fontSize(line.size).fillColor(line.ink)
      oneLine(this.pdf, line.text, x, y, width, align, this.paper.letters)
      return y + this.pdf.font(this.face(line.bold)).fontSize(line.size).currentLineHeight(true) + 1
    }
    if (line.value !== undefined) {
      if (!this.fits(line, width)) return this.text(`${line.text} ${line.value}`, x, y, { size: line.size, ink: line.ink, bold: true, width, align })
      const { label, total } = this.halves(line)
      const start = align === 'right' ? x + width - total : align === 'center' ? x + (width - total) / 2 : x
      this.pdf.font(this.face(false)).fontSize(line.size).fillColor(line.ink).text(this.say(line.text), start, y, { lineBreak: false })
      this.pdf.font(this.face(true)).text(this.say(line.value), start + label, y, { lineBreak: false })
      return y + this.lineHeight(line, width)
    }
    return this.text(line.text, x, y, { size: line.size, ink: line.ink, bold: line.bold, italic: line.italic, width, align })
  }

  private linesHeight(lines: readonly TextLine[], width: number): number {
    return lines.reduce((sum, line) => sum + line.before + this.lineHeight(line, width), 0)
  }

  private paintLines(lines: readonly TextLine[], x: number, y: number, width: number, align: 'left' | 'center' | 'right'): number {
    return lines.reduce((top, line) => this.paintLine(line, x, top + line.before, width, align), y)
  }

  // ── pages ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A further page, under a short reminder of the document. */
  private newPage(): number {
    this.pdf.addPage()
    const top = this.text(this.paper.continued, this.left, this.pdf.page.margins.top, { size: 8, ink: this.theme.muted, width: this.width })
    return top + 8
  }

  // ── rows ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  private box(cell: ArrangedCell): { readonly x: number; readonly width: number } {
    const box = cellBox(cell, this.width, this.theme.gapCell, this.paper.style === 'BEFORE')
    return { x: this.left + box.left, width: box.width }
  }

  private rowHeight(row: ArrangedRow): number {
    return Math.max(0, ...row.cells.map((cell) => (cell.content ? this.contentHeight(cell.content, this.box(cell).width) : 0)))
  }

  private paintRow(row: ArrangedRow, y: number): void {
    const height = this.rowHeight(row)
    for (const cell of row.cells) {
      if (!cell.content) continue
      const { x, width } = this.box(cell)
      this.paintContent(cell.content, x, y, width, height, ALIGN[cell.align])
    }
  }

  /** A row on a band of the look's colour, from edge to edge of the page; the things on it stand in its middle. */
  private paintBand(row: ArrangedRow, y: number): number {
    const inner = this.rowHeight(row)
    const height = inner + 2 * BAND_PAD
    this.pdf.save().rect(0, y, this.pdf.page.width, height).fillColor(this.paper.colour).fill().restore()
    for (const cell of row.cells) {
      if (!cell.content) continue
      const { x, width } = this.box(cell)
      const own = this.contentHeight(cell.content, width)
      this.paintContent(cell.content, x, y + BAND_PAD + (inner - own) / 2, width, own, ALIGN[cell.align])
    }
    return y + height
  }

  private paintBanner(banner: string, y: number): number {
    const height = this.heightOf(banner, this.width - 12, true, 11) + 10
    this.pdf.save().rect(this.left, y, this.width, height).fillColor('#fde8e8').fill().restore()
    this.text(banner, this.left + 6, y + 5, { bold: true, size: 11, ink: '#a40000', width: this.width - 12, align: 'center' })
    return y + height + 8
  }

  /** A row under the lines: on this page when it fits, else on the next one; long words and notices break where they must. */
  private paintAfter(row: ArrangedRow, y: number, rest: readonly ArrangedRow[]): number {
    const only = row.cells.length === 1 ? row.cells[0]! : null
    const content = only?.content ?? null
    if (only && content?.type === 'space') return y + (content.height === 'FILL' ? this.fill(y, rest) : content.height)
    if (row.band) {
      if (y + this.rowHeight(row) + 2 * BAND_PAD > this.bottom) y = this.newPage()
      return this.paintBand(row, y) + row.gapAfter
    }
    if (only && content?.type === 'notices') {
      const { x, width } = this.box(only)
      content.notices.forEach((notice, index) => {
        const height = this.noticeHeight(notice, width)
        if (y + height > this.bottom) y = this.newPage()
        this.paintNotice(notice, x, y, width)
        y += height + (index < content.notices.length - 1 ? this.theme.notice.gap : 0)
      })
      return y + row.gapAfter
    }
    if (only && content?.type === 'words' && content.splits && content.frame === 'NONE' && !content.picture) {
      const { x, width } = this.box(only)
      for (const line of content.lines) {
        if (y + line.before + this.lineHeight(line, width) > this.bottom) y = this.newPage()
        y = this.paintLine(line, x, y + line.before, width, ALIGN[only.align])
      }
      return y + row.gapAfter
    }
    if (y + this.rowHeight(row) > this.bottom) return this.paintOver(row, y) + row.gapAfter
    this.paintRow(row, y)
    return y + this.rowHeight(row) + row.gapAfter
  }

  /**
   * A row that finds no room on this page: it stands on the next one. Labels and values in cells go on over the page, as many as it holds
   * (the invoice of a month may name forty delivery notes). Returns the y under it.
   */
  private paintOver(row: ArrangedRow, from: number): number {
    const place = row.cells.find((cell) => cell.content?.type === 'facts')
    const content = place?.content?.type === 'facts' ? place.content : null
    const beside = { ...row, cells: row.cells.filter((cell) => cell !== place) }
    let y = from
    // Something else, or something beside them: whole on the next page, when that holds it.
    if (!place || !content || beside.cells.length > 0) {
      y = this.newPage()
      if (!place || !content || y + this.rowHeight(row) <= this.bottom) {
        this.paintRow(row, y)
        return y + this.rowHeight(row)
      }
      this.paintRow(beside, y)
    }
    const { x, width } = this.box(place)
    const heights = content.rows.map((facts) => this.factRow(facts, width / (content.fixed ?? facts.length)))
    const onFirst = y + this.rowHeight(beside)
    let next = 0
    for (let fresh = y !== from; ; fresh = true) {
      let end = next
      let under = y
      while (end < heights.length && under + heights[end]! <= this.bottom) under += heights[end++]!
      // On a fresh page at least one: a row taller than the paper is painted as it is.
      if (end === next && fresh) under += heights[end++]!
      if (end > next) {
        this.paintFacts({ ...content, rows: content.rows.slice(next, end) }, x, y, width)
        // What stood beside the first of them is under nothing.
        if (next === 0 && beside.cells.length > 0) under = Math.max(under, onFirst)
      }
      next = end
      if (next >= heights.length) return under
      y = this.newPage()
    }
  }

  /** The room that takes what follows to the end of the page: 0 when that does not fit on it any more. */
  private fill(y: number, rest: readonly ArrangedRow[]): number {
    const following = rest.reduce((sum, row, index) => sum + this.rowHeight(row) + (row.band ? 2 * BAND_PAD : 0) + (index < rest.length - 1 ? row.gapAfter : 0), 0)
    // Half a point less: sums of decimals never push the last box onto a page of its own.
    const room = this.bottom - y - following - 0.5
    return room > 0 && rest.length > 0 ? room : 0
  }

  // ── what stands in a cell ──────────────────────────────────────────────────────────────────────────────────────────

  private pictureSize(picture: PictureBox, width: number): { readonly width: number; readonly height: number } | null {
    const bytes = this.pictures.get(sourceKey(picture))
    const size = bytes ? imageSizeOf(bytes) : null
    if (!size) return null
    const pad = picture.plate ? 8 : 0
    const scale = Math.min(picture.height / size.height, (Math.min(width, picture.maxWidth ?? width) - pad) / size.width, ...(picture.maxWidth === null ? [] : [1]))
    return { width: size.width * scale, height: size.height * scale }
  }

  /** A picture is put into the PDF once, however often it is drawn (one at the foot is on every page). */
  private imageOf(key: string): PDFKit.Mixins.ImageSrc {
    const known = this.images.get(key)
    if (known) return known
    const image = (this.pdf as unknown as { openImage: (src: Buffer) => PDFKit.Mixins.ImageSrc }).openImage(this.pictures.get(key)!)
    this.images.set(key, image)
    return image
  }

  private paintPicture(picture: PictureBox, x: number, y: number, width: number, align: 'left' | 'center' | 'right'): number {
    const size = this.pictureSize(picture, width)
    if (!size) return y
    const pad = picture.plate ? 4 : 0
    const outer = size.width + 2 * pad
    const start = align === 'right' ? x + width - outer : align === 'center' ? x + (width - outer) / 2 : x
    try {
      if (picture.plate) this.pdf.save().roundedRect(start, y, outer, size.height + 2 * pad, 3).fillColor('#ffffff').fill().restore()
      this.pdf.image(this.imageOf(sourceKey(picture)), start + pad, y + pad, { width: size.width, height: size.height })
    } catch {
      return y
    }
    return y + size.height + 2 * pad
  }

  private insets(content: Extract<Content, { type: 'words' }>): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } {
    if (content.frame === 'BOX') return { left: 6, right: 6, top: 6, bottom: 6 }
    return content.frame === 'BAR' ? { left: 9, right: 0, top: 0, bottom: 0 } : { left: 0, right: 0, top: 0, bottom: 0 }
  }

  private noticeHeight(notice: TextLine, width: number): number {
    return this.heightOf(notice.text, width - 12, notice.bold, notice.size) + 2 * this.theme.notice.pad
  }

  private paintNotice(notice: TextLine, x: number, y: number, width: number): void {
    this.pdf.save().rect(x, y, width, this.noticeHeight(notice, width)).lineWidth(this.theme.notice.line).strokeColor(this.theme.text).stroke().restore()
    this.text(notice.text, x + 6, y + this.theme.notice.pad, { bold: notice.bold, size: notice.size, ink: notice.ink, width: width - 12 })
  }

  private factRow(row: Extract<Content, { type: 'facts' }>['rows'][number], cellWidth: number): number {
    const { pad, top, bottom } = this.theme.facts
    const inner = cellWidth - 2 * pad
    return Math.max(...row.map((fact) => this.heightOf(fact.label.text, inner, fact.label.bold, fact.label.size) + this.heightOf(fact.value.text, inner, fact.value.bold, fact.value.size))) + top + bottom
  }

  /** The amount's own room, the label's, and the height of the row: the label may need several lines, the amount stands on the first. */
  private totalRow(row: TotalRow, width: number): { readonly amount: number; readonly label: number; readonly height: number } {
    if (this.before) return { amount: 100, label: width - 100, height: row.height }
    const amount = Math.min(this.pdf.font(this.face(true)).fontSize(row.size).widthOfString(this.say(row.value)) + 0.5, width * 0.75)
    const label = width - amount - TOTALS_GAP
    return { amount, label, height: row.height + this.heightOf(row.label, label, row.bold, row.size) - this.heightOf('X', label, row.bold, row.size) }
  }

  private contentHeight(content: Content, width: number): number {
    switch (content.type) {
      case 'words': {
        const inset = this.insets(content)
        const picture = content.picture ? this.pictureSize(content.picture, width) : null
        return (picture ? picture.height + (content.picture!.plate ? 8 : 0) + 6 : 0) + this.linesHeight(content.lines, width - inset.left - inset.right) + inset.top + inset.bottom
      }
      case 'boxes': {
        const inner = (width - 10 * (content.blocks.length - 1)) / content.blocks.length - 12
        return Math.max(...content.blocks.map((lines) => this.linesHeight(lines, inner))) + 12
      }
      case 'facts':
        return content.rows.reduce((sum, row) => sum + this.factRow(row, width / (content.fixed ?? row.length)), 0)
      case 'totals':
        return content.rows.reduce((sum, row) => sum + this.totalRow(row, content.width).height, 0) + this.linesHeight(content.reasons, content.width)
      case 'notices':
        return content.notices.reduce((sum, notice, index) => sum + this.noticeHeight(notice, width) + (index > 0 ? this.theme.notice.gap : 0), 0)
      case 'signatures': {
        const boxWidth = (width - SIGNATURE_GAP * (content.captions.length - 1)) / content.captions.length
        return Math.max(60, ...(this.before ? [] : content.captions.map((caption) => 44 + this.heightOf(caption.text, boxWidth, false, caption.size))))
      }
      case 'picture': {
        const size = this.pictureSize(content.picture, width)
        return size ? size.height + (content.picture.plate ? 8 : 0) : 0
      }
      case 'rule':
        return content.width
      case 'space':
        return content.height === 'FILL' ? 0 : content.height
      case 'page':
        return this.lineHeight(content.line, width)
    }
  }

  private paintContent(content: Content, x: number, y: number, width: number, height: number, align: 'left' | 'center' | 'right'): void {
    switch (content.type) {
      case 'words': {
        const inset = this.insets(content)
        const own = this.contentHeight(content, width)
        if (content.frame === 'BOX') this.pdf.save().rect(x, y, width, height).lineWidth(0.6).strokeColor(content.frameInk).stroke().restore()
        if (content.frame === 'BAR') this.pdf.save().moveTo(x + 1.2, y).lineTo(x + 1.2, y + own).lineWidth(2.4).strokeColor(content.frameInk).stroke().restore()
        let top = y + inset.top
        if (content.picture) {
          const under = this.paintPicture(content.picture, x + inset.left, top, width - inset.left - inset.right, align)
          top = under > top ? under + 6 : top
        }
        this.paintLines(content.lines, x + inset.left, top, width - inset.left - inset.right, align)
        return
      }
      case 'boxes': {
        const boxWidth = (width - 10 * (content.blocks.length - 1)) / content.blocks.length
        content.blocks.forEach((lines, index) => {
          const start = x + index * (boxWidth + 10)
          this.pdf.save().rect(start, y, boxWidth, height).lineWidth(0.6).strokeColor(this.theme.rule).stroke().restore()
          this.paintLines(lines, start + 6, y + 6, boxWidth - 12, 'left')
        })
        return
      }
      case 'facts':
        this.paintFacts(content, x, y, width)
        return
      case 'totals':
        this.paintTotals(content, x, y, width, align)
        return
      case 'notices': {
        let top = y
        for (const notice of content.notices) {
          this.paintNotice(notice, x, top, width)
          top += this.noticeHeight(notice, width) + this.theme.notice.gap
        }
        return
      }
      case 'signatures': {
        const gap = SIGNATURE_GAP
        const boxWidth = (width - gap * (content.captions.length - 1)) / content.captions.length
        content.captions.forEach((caption, index) => {
          const start = x + index * (boxWidth + gap)
          this.pdf.save().moveTo(start, y + 40).lineTo(start + boxWidth, y + 40).lineWidth(0.6).strokeColor(this.theme.text).stroke().restore()
          this.text(caption.text, start, y + 44, { size: caption.size, ink: caption.ink, width: boxWidth, align: 'center' })
        })
        return
      }
      case 'picture':
        this.paintPicture(content.picture, x, y, width, align)
        return
      case 'rule':
        this.pdf.save().moveTo(x, y + content.width / 2).lineTo(x + width, y + content.width / 2).lineWidth(content.width).strokeColor(content.ink).stroke().restore()
        return
      case 'space':
      case 'page':
        return
    }
  }

  /** Labels and values in cells: the old page ruled each one, a look draws one box (or two lines) with lines between. */
  private paintFacts(content: Extract<Content, { type: 'facts' }>, x: number, y: number, width: number): void {
    const { pad, top, frame } = this.theme.facts
    const height = this.contentHeight(content, width)
    let rowTop = y
    content.rows.forEach((facts, at) => {
      const cellWidth = width / (content.fixed ?? facts.length)
      const rowHeight = this.factRow(facts, cellWidth)
      facts.forEach((fact, index) => {
        const cellLeft = x + index * cellWidth
        if (frame === 'CELLS') this.pdf.save().rect(cellLeft, rowTop, cellWidth, rowHeight).lineWidth(0.4).strokeColor(this.theme.rule).stroke().restore()
        else if (index > 0) this.pdf.save().moveTo(cellLeft, rowTop).lineTo(cellLeft, rowTop + rowHeight).lineWidth(0.6).strokeColor(this.theme.rule).stroke().restore()
        const under = this.text(fact.label.text, cellLeft + pad, rowTop + top, { size: fact.label.size, ink: fact.label.ink, bold: fact.label.bold, width: cellWidth - 2 * pad })
        this.text(fact.value.text, cellLeft + pad, under + fact.value.before, { size: fact.value.size, ink: fact.value.ink, bold: fact.value.bold, width: cellWidth - 2 * pad })
      })
      rowTop += rowHeight
      if (frame !== 'CELLS' && at < content.rows.length - 1) this.pdf.save().moveTo(x, rowTop).lineTo(x + width, rowTop).lineWidth(0.4).strokeColor(this.theme.rule).stroke().restore()
    })
    if (frame === 'BOX') this.pdf.save().roundedRect(x, y, width, height, 2).lineWidth(0.7).strokeColor(this.theme.rule).stroke().restore()
    if (frame === 'LINES') for (const line of [y, y + height]) this.pdf.save().moveTo(x, line).lineTo(x + width, line).lineWidth(0.7).strokeColor(this.theme.rule).stroke().restore()
  }

  private paintTotals(content: Extract<Content, { type: 'totals' }>, x: number, y: number, cell: number, align: 'left' | 'center' | 'right'): void {
    const { totals } = this.theme
    const { width } = content
    // The totals stand at the right edge of their cell unless the look puts them elsewhere.
    const left = align === 'center' ? x + (cell - width) / 2 : x + cell - width
    let top = y
    for (const row of content.rows) {
      const { amount, label, height } = this.totalRow(row, width)
      const over = totals.rule === 'OVER'
      if (row.strong && over) this.pdf.save().moveTo(left, top + 1).lineTo(left + width, top + 1).lineWidth(1.4).strokeColor(content.ruleInk).stroke().restore()
      const at = top + (over && row.strong ? 6 : 0)
      this.text(row.label, left, at, { bold: row.bold, size: row.size, ink: row.ink, width: label })
      if (this.before) this.text(row.value, left + width - amount, at, { bold: row.bold, size: row.size, ink: row.ink, width: amount, align: 'right' })
      else {
        this.pdf.font(this.face(true)).fontSize(row.size).fillColor(row.ink)
        oneLine(this.pdf, row.value, left + width - amount, at, amount, 'right', this.paper.letters)
      }
      top += height
      if (row.strong && !over) this.pdf.save().moveTo(left, top - 2).lineTo(left + width, top - 2).lineWidth(0.4).strokeColor(content.ruleInk).stroke().restore()
    }
    this.paintLines(content.reasons, left, top, width, 'left')
  }

  // ── the sheet ──────────────────────────────────────────────────────────────────────────────────────────────────────

  private paintSheet(from: number): number {
    const { sheet, theme } = { sheet: this.paper.sheet, theme: this.theme.sheet }
    const { left, right, width, pdf } = this
    const columns = sheet.columns.map((column) => ({ ...column, width: (width * column.width) / 1000 }))
    const inner = (column: { readonly width: number }): number => column.width - 2 * theme.padX
    const headInk = theme.headFill === 'MINE' ? this.paper.inkOnMine : this.inkOf(theme.head)
    // A name of one word too wide for its column is condensed, never broken in the word (the old page broke it).
    const narrow = (column: { readonly label: string; readonly width: number }): boolean => !this.before && !/\s/.test(column.label.trim()) && pdf.font(this.face(theme.head.bold)).fontSize(theme.head.size).widthOfString(this.say(column.label)) > inner(column)
    const headHeight = Math.max(...columns.map((column) => this.heightOf(narrow(column) ? 'X' : column.label, inner(column), theme.head.bold, theme.head.size))) + 2 * theme.headPad
    const paintHead = (at: number): number => {
      const height = headHeight
      if (theme.headFill !== 'NONE') pdf.save().rect(left, at, width, height).fillColor(theme.headFill === 'MINE' ? this.paper.colour : this.theme.shade).fill().restore()
      let x = left
      for (const column of columns) {
        if (narrow(column)) {
          pdf.font(this.face(theme.head.bold)).fontSize(theme.head.size).fillColor(headInk)
          oneLine(pdf, column.label, x + theme.padX, at + theme.headPad, inner(column), column.align, this.paper.letters)
        } else this.text(column.label, x + theme.padX, at + theme.headPad, { bold: theme.head.bold, size: theme.head.size, ink: headInk, width: inner(column), align: column.align })
        x += column.width
      }
      if (theme.headFill === 'NONE') pdf.save().moveTo(left, at + height).lineTo(right, at + height).lineWidth(1.2).strokeColor(this.theme.text).stroke().restore()
      return at + height
    }
    const typeOf = (index: number): Type => (index === sheet.main ? theme.main : theme.cell)
    const rule = (at: number): void => void pdf.save().moveTo(left, at).lineTo(right, at).lineWidth(theme.rule).strokeColor(this.theme.rule).stroke().restore()
    const heightsOf = (row: (typeof sheet.rows)[number]): number[] =>
      row.cells.map((cell, index) => {
        const main = this.oneLined(columns[index]!) ? this.heightOf('X', inner(columns[index]!), typeOf(index).bold, typeOf(index).size) : this.heightOf(cell, inner(columns[index]!), typeOf(index).bold, typeOf(index).size)
        const detail = index === sheet.main && row.detail ? this.heightOf(row.detail, inner(columns[index]!), theme.detail.bold, theme.detail.size) : 0
        return main + detail
      })
    const rowHeightOf = (cells: readonly number[]): number => Math.max(...cells) + theme.padTop + theme.padBottom
    let y = from
    // Never a head alone at the end of a page: its first line goes with it.
    const first = sheet.rows[0] ? headHeight + rowHeightOf(heightsOf(sheet.rows[0])) : 0
    // The page holds the head alone still: a first line longer than the page begins right here.
    let headOnly = (!this.before && y + 60 > this.bottom) || y + first > this.bottom
    if (headOnly) y = this.newPage()
    y = paintHead(y)
    type Line = (typeof sheet.rows)[number]
    const paintLineRow = (row: Line, rowIndex: number, cells: readonly number[]): void => {
      const height = rowHeightOf(cells)
      if (sheet.stripes && rowIndex % 2 === 1) pdf.save().rect(left, y, width, height).fillColor(this.theme.stripe).fill().restore()
      let x = left
      row.cells.forEach((cell, index) => {
        const column = columns[index]!
        const type = typeOf(index)
        const top = y + theme.padTop + (this.before ? 0 : (height - theme.padTop - theme.padBottom - cells[index]!) / 2)
        const oneLined = this.oneLined(column)
        if (oneLined) {
          pdf.font(this.face(type.bold)).fontSize(fittedSize(type.size, cell, inner(column))).fillColor(this.inkOf(type))
          oneLine(pdf, cell, x + theme.padX, top, inner(column), column.align, this.paper.letters)
        }
        const under = oneLined ? top : this.text(cell, x + theme.padX, top, { size: type.size, bold: type.bold, ink: this.inkOf(type), width: inner(column), align: column.align })
        if (index === sheet.main && row.detail) this.text(row.detail, x + theme.padX, under, { size: theme.detail.size, ink: this.inkOf(theme.detail), width: inner(column), align: column.align })
        x += column.width
      })
      y += height
    }
    /** The words of a line longer than a page, cut between two words: what `room` holds, and the rest; null when not even one word fits. */
    const parted = (row: Line, room: number): readonly [Line, Line] | null => {
      const column = columns[sheet.main]
      const words = (row.cells[sheet.main] ?? '').split(' ')
      const holds = (count: number): boolean => this.heightOf(words.slice(0, count).join(' '), inner(column!), typeOf(sheet.main).bold, typeOf(sheet.main).size) <= room
      if (!column || !holds(1)) return null
      let fits = 1
      let not = words.length + 1
      while (not - fits > 1) {
        const middle = Math.floor((fits + not) / 2)
        if (holds(middle)) fits = middle
        else not = middle
      }
      // All of them, and the detail under them does not: it goes with the last word.
      const count = Math.min(fits, words.length - 1)
      if (count < 1) return null
      const cellsOf = (first: boolean) => row.cells.map((cell, index) => (index === sheet.main ? (first ? words.slice(0, count) : words.slice(count)).join(' ') : first ? cell : ''))
      return [{ ...row, cells: cellsOf(true), detail: null }, { ...row, cells: cellsOf(false) }]
    }
    sheet.rows.forEach((whole, rowIndex) => {
      let row = whole
      let cells = heightsOf(row)
      while (y + rowHeightOf(cells) > this.bottom) {
        const top = headOnly ? y : paintHead(this.newPage())
        headOnly = false
        const parts = top + rowHeightOf(cells) > this.bottom ? parted(row, this.bottom - top - theme.padTop - theme.padBottom) : null
        y = top
        if (!parts) break
        paintLineRow(parts[0], rowIndex, heightsOf(parts[0]))
        row = parts[1]
        cells = heightsOf(row)
      }
      headOnly = false
      paintLineRow(row, rowIndex, cells)
      rule(y)
      for (const sum of sheet.sums.filter((entry) => entry.after === rowIndex)) y = this.paintSheetRow(sum.label, sum.value, null, y, paintHead)
    })
    if (sheet.count) {
      const place = sheet.columns.findIndex((column) => column.key === 'quantity')
      y = this.paintSheetRow(sheet.count.label, sheet.count.value, place < 0 ? null : place, y, paintHead)
    }
    return y + theme.gapAfter
  }

  /** A number or a day stands on one line, written smaller when it is too wide for its column, never broken in two (the old page broke it). */
  private oneLined(column: { readonly key: string }): boolean {
    return !this.before && (NUMBER_COLUMNS.includes(column.key) || column.key === 'delivery')
  }

  /** A row of the sheet that is no line: a sum under the last column, all pieces under theirs. */
  private paintSheetRow(label: string, value: string, column: number | null, y: number, paintHead: (at: number) => number): number {
    const theme = this.theme.sheet
    const columns = this.paper.sheet.columns.map((entry) => ({ ...entry, width: (this.width * entry.width) / 1000 }))
    const place = column ?? columns.length - 1
    const start = columns.slice(0, place).reduce((sum, entry) => sum + entry.width, this.left)
    const labelLeft = this.left + theme.padX
    const labelWidth = Math.max(60, start - labelLeft - theme.padX)
    const height = Math.max(this.heightOf(label, labelWidth, true, theme.cell.size), this.heightOf(value, columns[place]!.width - 2 * theme.padX, true, theme.cell.size)) + theme.padTop + theme.padBottom
    let top = y
    if (top + height > this.bottom) top = paintHead(this.newPage())
    this.text(label, labelLeft, top + theme.padTop, { size: theme.cell.size, bold: true, ink: this.theme.text, width: labelWidth, align: place === 0 ? 'left' : 'right' })
    this.text(value, start + theme.padX, top + theme.padTop, { size: theme.cell.size, bold: true, ink: this.theme.text, width: columns[place]!.width - 2 * theme.padX, align: columns[place]!.align })
    this.pdf.save().moveTo(this.left, top + height).lineTo(this.right, top + height).lineWidth(theme.rule).strokeColor(this.theme.rule).stroke().restore()
    return top + height
  }

  // ── the foot ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Every page's foot: the legal line (art. 2250 "on every document"), the company's own words, the page label, a look's things. */
  private paintFoots(document: ComposedDocument): void {
    const { pdf, left, right, width } = this
    const range = pdf.bufferedPageRange()
    for (let index = range.start; index < range.start + range.count; index++) {
      pdf.switchToPage(index)
      const savedBottom = pdf.page.margins.bottom
      pdf.page.margins.bottom = 0
      const label = pageLabel(document.footer.page, index - range.start + 1, range.count)
      pdf.save().moveTo(left, this.footTop).lineTo(right, this.footTop).lineWidth(0.4).strokeColor(this.theme.rule).stroke().restore()
      if (this.before) {
        const [legal, words] = this.paper.foot.flatMap((row) => row.cells).flatMap((cell) => (cell.content?.type === 'words' ? cell.content.lines : []))
        const after = this.text(legal?.text ?? '', left, this.footTop + 4, { size: BEFORE_FOOT_SIZE, ink: this.theme.muted, width: width - BEFORE_FOOT_PAGE })
        if (words) this.text(words.text, left, after + 1, { size: BEFORE_FOOT_SIZE, ink: this.theme.muted, width: width - BEFORE_FOOT_PAGE })
        this.text(label, right - 76, this.footTop + 4, { size: 7.5, ink: this.theme.muted, width: 76, align: 'right' })
      } else {
        let y = this.footTop + 6
        for (const row of this.foot) {
          this.paintRow(row, y)
          for (const cell of row.cells) {
            if (cell.content?.type !== 'page') continue
            const { x, width: room } = this.box(cell)
            this.paintLine({ ...cell.content.line, text: label }, x, y, room, ALIGN[cell.align])
          }
          y += this.rowHeight(row)
        }
      }
      pdf.page.margins.bottom = savedBottom
    }
  }
}
