import { inWords } from '../../core/errors'
import { asBodyData, dotsOf, LABEL_DPIS, MAX_LABEL_COPIES, zplText } from '../../labels/zpl'
import { barsNeed, barsOnPrinter, careSpots, CE_NUMBER, graphicHeight } from './geometry'
import { hundredthsOf, LAYOUT_PRESETS, mmText } from './rules'
import type { RenderedLabel } from './render'

/**
 * The garment label as ZPL II for a label printer (B-W1-19; plan A1 §3.9), pure: the rendered label's blocks top to
 * bottom inside the preset's margins, in the same geometry as the API's PDF (hundredths of a millimetre, turned into
 * the printer's dots). Text goes through `^FH` hex escapes under `^CI28` (factory-domain labels/zpl.ts `zplText`), so a
 * value can never start a ZPL command.
 *
 * The drawn marks are stand-ins until the artwork is licensed or drawn (W2b): the CE mark as the letters "CE" at the
 * mark's height (the CE marking's own proportions, Reg. (EC) 765/2008 Annex II, come with the artwork), the pictogram
 * as a framed box with the standard and the class letters, each care symbol as a framed box with its short mark. The
 * batch number or serial is also printed as Code 128 bars (`^BC`, B-W1-44: packing scans the serial), as wide as the
 * label holds with the quiet room they need (./geometry); a preview's empty bar row is a framed box. A sample (preview, test print) carries a
 * black band with the SAMPLE banner across the middle.
 */

export interface GarmentPrint {
  readonly x: number
  readonly y: number
}

/** Where each block starts (hundredths of a millimetre from the label's top left). */
export function blockPositions(label: Pick<RenderedLabel, 'blocks' | 'preset'>): GarmentPrint[] {
  const preset = LAYOUT_PRESETS[label.preset]
  let y = preset.margin
  return label.blocks.map((block) => {
    const at = { x: preset.margin, y }
    y += block.height + preset.gap
    return at
  })
}

/** The bars' height inside their row (hundredths): a little space is left above the value's text line. */
export const barHeight = (preset: (typeof LAYOUT_PRESETS)[keyof typeof LAYOUT_PRESETS]): number => preset.barcode - 80

/** QR byte capacities at error correction M, versions 1 to 10 (ISO/IEC 18004 table 7). */
const QR_BYTES_M = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213] as const

/** The modules a side of the QR of `value` has (version 1: 21, then 4 more per version; 57 beyond version 10). */
export function qrModules(value: string): number {
  const bytes = new TextEncoder().encode(value).length
  const version = QR_BYTES_M.findIndex((capacity) => bytes <= capacity)
  return version < 0 ? 57 : 21 + 4 * version
}

/** The ZPL QR magnification (dots a module, 1 to 10) that fits `side` dots with its 4-module quiet zone on each side. */
export const qrMagnification = (value: string, side: number): number => Math.max(1, Math.min(10, Math.floor(side / (qrModules(value) + 8))))

/** The smallest square of a QR that a phone reads: two dots of a 300 dpi head (0.17 mm). */
const SMALLEST_QR_DOT = 16
/**
 * The label as one printer can print it. Its bars and its QR are made of whole dots: where the finest that can be read has no room, the label does
 * not fit on this printer and is not printed there. Another resolution, or the PDF, may still print it (render.ts `fitOf` says what fits nowhere).
 */
export function onPrinter(label: RenderedLabel, dpi: number | null): RenderedLabel {
  const width = label.fit ? hundredthsOf(label.fit.widthMm) : null
  if (dpi === null || width === null) return label
  const preset = LAYOUT_PRESETS[label.preset]
  const room = mmText(width - 2 * preset.margin)
  const problems = label.blocks.flatMap((block) => {
    const { graphic } = block
    if (graphic?.kind === 'BARCODE' && graphic.value !== null && barsOnPrinter(graphic.value, width, preset.margin, dpi) === null) {
      return [{ path: 'widthMm', ...inWords(`The bars of ${graphic.value} need ${mmText(barsNeed(graphic.value, preset.margin, dpi))} mm of width on a ${dpi} dpi printer, so that a scanner reads them, and the label has ${room} mm inside its margins. Make the label wider, or use another printer.`, `Per leggere il codice a barre di ${graphic.value} servono ${mmText(barsNeed(graphic.value, preset.margin, dpi))} mm su una stampante a ${dpi} dpi, e dentro i margini ce ne sono ${room}. Allarga l'etichetta, o usa un'altra stampante.`) }]
    }
    if (block.field === 'qr' && block.value !== null && (qrMagnification(block.value, dotsOf(preset.qr, dpi)) * 2540) / dpi < SMALLEST_QR_DOT) {
      return [{ path: 'widthMm', ...inWords(`The address in the QR code is too long for a ${dpi} dpi printer: a phone does not read squares this small. Use the standard layout, or another printer.`, `L'indirizzo nel QR è troppo lungo per una stampante a ${dpi} dpi: un telefono non lo legge. Usa la disposizione standard, o un'altra stampante.`) }]
    }
    return []
  })
  return problems.length === 0 ? label : { ...label, problems: [...label.problems, ...problems], printable: false }
}

/**
 * The ZPL of the label at the printer's resolution, `copies` times. Throws a RangeError for a resolution the printers do
 * not have, a label size that is not readable, or a copy count out of range (the API checks them first).
 */
export function garmentLabelZpl(label: RenderedLabel, dpi: number, copies = 1): string {
  if (!(LABEL_DPIS as readonly number[]).includes(dpi)) throw new RangeError(`A label printer prints at ${LABEL_DPIS.join(', ')} dpi.`)
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > MAX_LABEL_COPIES) throw new RangeError(`A label is printed 1 to ${MAX_LABEL_COPIES} times.`)
  const width = label.fit ? hundredthsOf(label.fit.widthMm) : null
  const height = label.fit ? hundredthsOf(label.fit.heightMm) : null
  if (width === null || height === null) throw new RangeError('The label has no readable size.')
  const dots = (hundredths: number): number => dotsOf(hundredths, dpi)
  const preset = LAYOUT_PRESETS[label.preset]
  const inner = width - 2 * preset.margin
  const text = (x: number, y: number, size: number, value: string): string => `^FO${dots(x)},${dots(y)}^A0N,${dots(size)},${dots(size)}^FH^FD${zplText(value)}^FS`
  const box = (x: number, y: number, w: number, h: number): string => `^FO${dots(x)},${dots(y)}^GB${dots(w)},${dots(h)},${Math.max(1, dots(20))}^FS`

  const commands = ['^XA', '^CI28', `^PW${dots(width)}`, `^LL${dots(height)}`, '^LH0,0']
  const positions = blockPositions(label)
  label.blocks.forEach((block, index) => {
    const { x, y } = positions[index]!
    const graphic = block.graphic
    if (graphic?.kind === 'CE') {
      commands.push(text(x, y, preset.ce, 'CE'))
      if (graphic.notifiedBodyNumber) commands.push(text(x + Math.round(preset.ce * CE_NUMBER.after), y + Math.round(preset.ce * 0.4), Math.round(preset.ce * CE_NUMBER.size), graphic.notifiedBodyNumber))
    } else if (graphic?.kind === 'PICTOGRAM') {
      const side = preset.pictogram
      commands.push(box(x, y, side, side))
      commands.push(text(x + 60, y + 60, Math.round(side * 0.16), graphic.standardCode ?? ''))
      if (graphic.ppeClass) commands.push(text(x + 80, y + Math.round(side * 0.42), Math.round(side * 0.45), graphic.ppeClass))
    } else if (graphic?.kind === 'CARE') {
      const side = preset.care
      const spots = careSpots(graphic.symbols.length, inner, preset)
      graphic.symbols.forEach((symbol, at) => {
        const [left, top] = [x + spots[at]!.x, y + spots[at]!.y]
        commands.push(box(left, top, side, side))
        commands.push(text(left + 40, top + Math.round(side * 0.3), Math.round(side * 0.4), symbol.mark))
      })
    } else if (graphic?.kind === 'BARCODE') {
      const bars = dots(barHeight(preset))
      if (graphic.value === null) commands.push(box(x, y, inner, barHeight(preset)))
      else {
        // One that has no room is not printed on garments (`onPrinter`); a sample shows it as it is, over the side.
        const place = barsOnPrinter(graphic.value, width, preset.margin, dpi) ?? { x: dots(x), bar: 1 }
        commands.push(`^FO${place.x},${dots(y)}^BY${place.bar},3,${bars}^BCN,${bars},N,N,N^FH^FD${zplText(graphic.value)}^FS`)
      }
    } else if (block.field === 'qr') {
      // B-W2b-253 (PRD-349): the QR to the public DoC page, error correction M, automatic mode; a preview's box without one.
      if (block.value === null) commands.push(box(x, y, preset.qr, preset.qr))
      else {
        const mag = qrMagnification(block.value, dots(preset.qr))
        commands.push(`^FO${dots(x) + 4 * mag},${dots(y) + 4 * mag}^BQN,2,${mag}^FH^FDMA,${zplText(block.value)}^FS`)
      }
    }
    const lineY = y + graphicHeight(block, preset, inner)
    const lines = block.lines.map((line, at) => text(x, lineY + at * preset.line, preset.text, line.text))
    commands.push(...(block.field === 'bodyMeasures' && block.source.kind === 'MEASUREMENTS' ? asBodyData(lines) : lines))
  })

  if (label.banner.length > 0) {
    const band = label.banner.length * preset.line + 2 * preset.gap + 100
    const top = Math.max(0, Math.round((height - band) / 2))
    commands.push(`^FO0,${dots(top)}^GB${dots(width)},${dots(band)},${dots(band)}^FS`)
    label.banner.forEach((line, at) => commands.push(`^FO${dots(preset.margin)},${dots(top + preset.gap + 50 + at * preset.line)}^FR^A0N,${dots(preset.text)},${dots(preset.text)}^FH^FD${zplText(line)}^FS`))
  }
  commands.push(`^PQ${copies}`, '^XZ')
  return `${commands.join('\n')}\n`
}
