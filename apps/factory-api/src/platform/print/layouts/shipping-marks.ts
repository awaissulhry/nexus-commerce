import PDFDocument from 'pdfkit'
import { create as createQr } from 'qrcode'
import { inWords, type Issue } from '@nexus/factory-domain/core/errors'
import { LABEL_DPIS, MAX_LABEL_COPIES, MAX_LABEL_MM, MIN_LABEL_WIDTH_MM, zplText, type LabelStock } from '@nexus/factory-domain/labels/zpl'
import type { CartonMarks } from '@nexus/factory-domain/shipping/cartons/marks'
import { PDF_CREATOR } from '../../documents/pdf'
// B-W2b-GF2 (G076): embedded fonts, so every European letter prints (the standard fonts printed "?").
import { FONT, oneLine, printableText, useFonts } from '../../documents/fonts'
import { PAGE, placeMarks, QR_SIDE, type Item, type Pen } from './shipping-marks-layout'
import { logoGraphic, type LogoArt, type MarkLogoArt } from './shipping-marks-logos'

export { markLogoArt, type MarkLogoArt } from './shipping-marks-logos'

/**
 * A box's label (box labels, 2026-12-22, design 2; before it B-W2b-384, LOG-013): 100 × 150 mm, black only. What it shows is
 * composed in factory-domain shipping/cartons/marks.ts, where each part goes in ./shipping-marks-layout.ts (one placement for
 * both), its logos in black and white by ./shipping-marks-logos.ts (`markLogoArt`, async, once per shipment); here it becomes
 *
 *   marksZpl     ZPL for a label printer of the shipment's site (the carton routes queue it as a print job of the Parcel,
 *                label kind CARTON)
 *   marksPdf     the labels of one or more boxes as one PDF for any printer (the browser prints it at 100 %), a page of
 *                100 × 150 mm each; stored nowhere
 *
 * A stock smaller than 100 × 150 mm gets the whole label scaled down, to 60 % at the least (90 mm high): under that its
 * small print is not readable and a phone reads the QR badly, so marksStockProblems refuses it in words. A scaled label's
 * body never shrinks further than the same 60 % in all. A bigger stock keeps the size and uses the room.
 *
 * Every text goes through ^FH (zplText), so a value (an own row is free text) never starts a ZPL command.
 */

export const MARKS_PAGE_WIDTH_MM = 100
export const MARKS_PAGE_HEIGHT_MM = 150

/** The smallest a label is printed at, against 100 × 150 mm. */
const MIN_SCALE = 0.6
/** The most the body shrinks when it is too long. */
const MIN_BODY = 0.7
/** A QR module under this many millimetres is not read reliably from an arm's length. */
const MIN_MODULE_MM = 0.5
const MM_PER_UNIT = MARKS_PAGE_WIDTH_MM / PAGE.width

const qrModules = (link: string) => createQr(link, { errorCorrectionLevel: 'M' }).modules

/** The scale the label prints at on the stock: 1 when it holds 100 × 150 mm. */
const scaleOn = (stock: LabelStock): number => Math.min(1, stock.widthMm / MARKS_PAGE_WIDTH_MM, stock.heightMm / MARKS_PAGE_HEIGHT_MM)

/** What is wrong with a label printer's stock for this label (empty when it prints well on it). */
export function marksStockProblems(marks: CartonMarks, stock: LabelStock, at = 'body/printerId'): Issue[] {
  const problems: Issue[] = []
  if (!(LABEL_DPIS as readonly number[]).includes(stock.dpi)) problems.push({ path: at, ...inWords(`A label printer prints at ${LABEL_DPIS.join(', ')} dpi.`, `Una stampante di etichette stampa a ${LABEL_DPIS.join(', ')} dpi.`) })
  const scale = Math.max(MIN_SCALE, marks.link === null ? 0 : (qrModules(marks.link).size * MIN_MODULE_MM) / (QR_SIDE * MM_PER_UNIT))
  const width = Math.max(MIN_LABEL_WIDTH_MM, Math.ceil(MARKS_PAGE_WIDTH_MM * scale))
  const height = Math.ceil(MARKS_PAGE_HEIGHT_MM * scale)
  if (stock.widthMm < width || stock.widthMm > MAX_LABEL_MM || stock.heightMm < height || stock.heightMm > MAX_LABEL_MM) {
    problems.push({ path: at, ...inWords(`These marks need a label at least ${width} mm wide and ${height} mm high: choose a printer with such labels, or print the PDF.`, `Per questi segni serve un’etichetta larga almeno ${width} mm e alta almeno ${height} mm: scegli una stampante con etichette così, o stampa il PDF.`) })
  }
  return problems
}

const assertCopies = (copies: number): void => {
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > MAX_LABEL_COPIES) throw new RangeError(`Marks are printed 1 to ${MAX_LABEL_COPIES} times.`)
}

// ---- ZPL --------------------------------------------------------------------------------------------------------------

/**
 * How wide the printer's font 0 (a bold condensed sans, its only weight) draws a character, in hundredths of its height;
 * rounded up, since the printer gives no widths: a text may take less room than planned, not more.
 */
const FONT_0: readonly (readonly [string, number])[] = [
  [" .,:;!'’|iIjl", 28],
  ['/\\()[]-·', 34],
  ['ftr"', 38],
  ['zJ*', 50],
  ['abcdeghknopqsuvxyFLT0123456789_#$?', 54],
  ['ABCDEGHKNOPQRSUVXYZ&+=<>~×', 68],
  ['mwM…', 82],
  ['W%@', 90],
]
const FONT_0_WIDTHS = new Map(FONT_0.flatMap(([chars, width]) => [...chars].map((char) => [char, width] as const)))
/** An accented letter is as wide as its letter; a character not listed is taken as a wide one. */
const font0Width = (text: string, height: number): number =>
  [...text].reduce((sum, char) => sum + (FONT_0_WIDTHS.get(char) ?? FONT_0_WIDTHS.get(char.normalize('NFD')[0]!) ?? 100), 0) * (height / 100)
/** From the top of font 0's cell to its baseline, against its height. */
const FONT_0_ASCENT = 0.76
/** ^BQ draws a module at most this many dots wide; a bigger QR (300 and 600 dpi) is drawn as boxes. */
const MAX_BQ_MODULE = 10
/** Some printers start a ^BQ symbol this many dots under its ^FO. */
const BQ_DROP = 10

/**
 * The ZPL of a box's label on the stock, `copies` times. Throws a RangeError for a stock the label does not fit or a copy
 * count out of range (the carton routes check both first). `art`: the logos (markLogoArt); one that is not there is left off.
 */
export function marksZpl(marks: CartonMarks, stock: LabelStock, copies = 1, art?: MarkLogoArt): string {
  const problems = marksStockProblems(marks, stock)
  if (problems.length > 0) throw new RangeError(problems.map((problem) => problem.message).join(' '))
  assertCopies(copies)
  const scale = scaleOn(stock)
  const perUnit = (scale * MM_PER_UNIT * stock.dpi) / 25.4
  const dots = (units: number): number => Math.round(units * perUnit)
  // A module is whole dots, rounded up: the QR never prints smaller than planned.
  const moduleOf = (side: number, count: number): number => Math.max(1, Math.ceil((side * perUnit) / count - 0.01))
  const pen: Pen = {
    measure: (text, size) => font0Width(text, size),
    qr(link, side) {
      const modules = qrModules(link).size
      const module = moduleOf(side, modules)
      return { side: (module * modules) / perUnit, modules, slack: module <= MAX_BQ_MODULE ? BQ_DROP / perUnit : 0 }
    },
  }
  const page = { width: stock.widthMm / scale / MM_PER_UNIT, height: stock.heightMm / scale / MM_PER_UNIT }
  const floor = Math.max(MIN_BODY, Math.min(1, MIN_SCALE / scale))
  const round = (radius: number, side: number): number => (radius === 0 ? 0 : Math.min(8, Math.max(1, Math.round((16 * radius) / side))))

  const draw = (item: Item): string[] => {
    if (item.kind === 'text') {
      const height = Math.max(1, dots(item.size))
      const room = Math.max(1, dots(item.width))
      const natural = font0Width(item.value, height)
      // Too wide for its room: the printer condenses it.
      const width = natural > room + 1 ? Math.max(1, Math.floor((height * room) / natural)) : height
      const drawn = Math.min(room, Math.ceil(natural))
      // ^FB centres by the printer's own widths, but reads a backslash as a command: such a text is centred by ours.
      const blocked = item.align !== 'left' && !item.value.includes('\\')
      const offset = item.align === 'left' || blocked ? 0 : item.align === 'center' ? Math.round((room - drawn) / 2) : room - drawn
      const y = Math.max(0, Math.round(item.baseline * perUnit - FONT_0_ASCENT * height))
      const block = blocked ? `^FB${room},1,0,${item.align === 'center' ? 'C' : 'R'},0` : ''
      return [`^FO${dots(item.x) + offset},${y}^A0N,${height},${width}${block}${item.white ? '^FR' : ''}^FH^FD${zplText(item.value.replaceAll('…', '...'))}^FS`]
    }
    if (item.kind === 'fill' || item.kind === 'frame') {
      const width = Math.max(1, dots(item.width))
      const height = Math.max(1, dots(item.height))
      const line = item.kind === 'fill' ? Math.min(width, height) : Math.max(2, dots(item.line))
      return [`^FO${dots(item.x)},${dots(item.y)}^GB${width},${height},${line},B,${round(item.radius, Math.min(item.width, item.height))}^FS`]
    }
    if (item.kind === 'logo') return [`^FO${dots(item.x)},${dots(item.y)}${logoGraphic(item.art, Math.max(1, dots(item.width)), Math.max(1, dots(item.height)))}^FS`]
    const modules = qrModules(item.link)
    const module = Math.max(1, Math.round((item.side * perUnit) / modules.size))
    const x = dots(item.x)
    const y = dots(item.y)
    if (module <= MAX_BQ_MODULE) return [`^FO${x},${y}^BQN,2,${module}^FH^FDMA,${zplText(item.link)}^FS`]
    return qrRuns(modules).map((run) => `^FO${x + run.column * module},${y + run.row * module}^GB${run.length * module},${module},${module}^FS`)
  }

  const commands = ['^XA', '^CI28', `^PW${Math.round((stock.widthMm * stock.dpi) / 25.4)}`, `^LL${Math.round((stock.heightMm * stock.dpi) / 25.4)}`, '^LH0,0', ...placeMarks(pen, marks, art, page, floor).flatMap(draw), `^PQ${copies}`, '^XZ']
  return `${commands.join('\n')}\n`
}

/** The dark modules of a QR as runs along its rows. */
function qrRuns(modules: ReturnType<typeof qrModules>): { row: number; column: number; length: number }[] {
  const runs: { row: number; column: number; length: number }[] = []
  for (let row = 0; row < modules.size; row++) {
    for (let column = 0; column < modules.size; column++) {
      if (!modules.get(row, column)) continue
      const start = column
      while (column < modules.size && modules.get(row, column)) column++
      runs.push({ row, column: start, length: column - start })
    }
  }
  return runs
}

// ---- PDF --------------------------------------------------------------------------------------------------------------

/** Units of the layout → PDF points. */
const pt = (units: number): number => (units * MM_PER_UNIT * 72) / 25.4
/** From the top of Inter's line to its baseline, against its size. */
const INTER_ASCENT = 0.96875

/** The labels of the boxes as one PDF: each box's copies, then the next; a page per copy. */
export async function marksPdf(all: readonly CartonMarks[], copies = 1, art?: MarkLogoArt): Promise<Buffer> {
  assertCopies(copies)
  const first = all[0]
  if (!first) throw new RangeError('A marks PDF needs the marks of at least one carton.')
  const pdf = new PDFDocument({
    margin: 0,
    autoFirstPage: false,
    compress: true,
    lang: first.language,
    info: { Title: printableText(first.code), Creator: PDF_CREATOR, Producer: PDF_CREATOR, CreationDate: new Date(0) },
  })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  const pen: Pen = {
    measure(text, size, bold) {
      pdf.font(bold ? FONT.bold : FONT.regular).fontSize(100)
      return (pdf.widthOfString(printableText(text)) * size) / 100
    },
    qr: (link, side) => ({ side, modules: qrModules(link).size, slack: 0 }),
  }
  // Each logo goes into the file once, however many labels carry it.
  const images = new Map<LogoArt, PDFKit.Mixins.ImageSrc>()
  const imageOf = (logo: LogoArt): PDFKit.Mixins.ImageSrc => {
    // openImage is pdfkit's own (its types leave it out): the opened image is what image() then takes again and again.
    const image = images.get(logo) ?? (pdf as unknown as { openImage(src: Buffer): PDFKit.Mixins.ImageSrc }).openImage(logo.png)
    images.set(logo, image)
    return image
  }

  const draw = (item: Item): void => {
    if (item.kind === 'text') {
      pdf.font(item.bold ? FONT.bold : FONT.regular).fontSize(pt(item.size)).fillColor(item.white ? '#ffffff' : '#000000')
      oneLine(pdf, item.value, pt(item.x), pt(item.baseline - INTER_ASCENT * item.size), pt(item.width) + 0.01, item.align)
    } else if (item.kind === 'fill') {
      pdf.roundedRect(pt(item.x), pt(item.y), pt(item.width), pt(item.height), pt(item.radius)).fill('#000000')
    } else if (item.kind === 'frame') {
      const inset = item.line / 2
      pdf.lineWidth(pt(item.line)).roundedRect(pt(item.x + inset), pt(item.y + inset), pt(item.width - item.line), pt(item.height - item.line), pt(item.radius - inset)).stroke('#000000')
    } else if (item.kind === 'logo') {
      pdf.image(imageOf(item.art), pt(item.x), pt(item.y), { width: pt(item.width), height: pt(item.height) })
    } else {
      const modules = qrModules(item.link)
      const unit = item.side / modules.size
      for (const run of qrRuns(modules)) pdf.rect(pt(item.x + run.column * unit), pt(item.y + run.row * unit), pt(run.length * unit), pt(unit))
      pdf.fillColor('#000000').fill()
    }
  }

  for (const marks of all) {
    const items = placeMarks(pen, marks, art, PAGE, MIN_BODY)
    for (let copy = 0; copy < copies; copy++) {
      pdf.addPage({ size: [pt(PAGE.width), pt(PAGE.height)], margin: 0 })
      items.forEach(draw)
    }
  }
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}
