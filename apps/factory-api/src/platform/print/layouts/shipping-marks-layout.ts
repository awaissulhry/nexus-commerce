import { fewMarks, isAddress, type CartonMarks, type MarkRow } from '@nexus/factory-domain/shipping/cartons/marks'
import type { LogoArt, MarkLogoArt } from './shipping-marks-logos'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Where everything of a box label goes (design 2, approved 2026-12-22): one placement for the ZPL and the PDF, which differ
 * only in how wide their fonts draw (`Pen.measure`) and how big a QR module can be (`Pen.qr`). Top to bottom: the logos, the
 * template's rows in the Owner's order, the QR foot.
 *
 * The unit is the approved picture's pixel: 330 across a 100 mm label, 495 down its 150 mm, so the numbers here are the
 * picture's own. The body shrinks in steps down to `floor` when it is too long; then products go behind "+ N more products",
 * then the last rows behind "…". The logos and the QR never shrink; the address to deliver to is never cut nor left off, and stands larger while
 * there is room. A label with almost nothing on it (`fewMarks`) gets the very big
 * box number, the pieces under it and the bigger QR, as long as nothing is left off for them.
 */

export const PAGE = Object.freeze({ width: 330, height: 495 })
const LEFT = 17
const TOP = 13
const GAP = 7
/** The logo band, and a logo (trimmed of its empty border) in the middle of it. */
const LOGO_BAND = 26
const LOGO_HEIGHT = 22
const FOOT_GAP = 14
/** The QR's side without its quiet zone; and on a label with almost nothing else. */
export const QR_SIDE = 112
const QR_SIDE_FEW = 150
/** The white a QR needs around it, in its own modules. */
export const QUIET_MODULES = 4
const MAX_LINES = 3

const WORDS = Object.freeze({
  it: {
    box: 'Collo',
    of: 'di',
    pieces: (n: number) => (n === 1 ? 'pezzo' : 'pezzi'),
    deliverTo: 'Consegnare a',
    scan: "Inquadra il codice per vedere cosa c'è dentro e segnarlo come ricevuto.",
    moreProducts: (n: number) => (n === 1 ? '+ 1 altro prodotto' : `+ altri ${n} prodotti`),
    moreColours: (n: number) => (n === 1 ? '+ 1 altro colore' : `+ altri ${n} colori`),
    moreSizes: (n: number) => (n === 1 ? '+ 1 altra taglia' : `+ altre ${n} taglie`),
  },
  en: {
    box: 'Box',
    of: 'of',
    pieces: (n: number) => (n === 1 ? 'piece' : 'pieces'),
    deliverTo: 'Deliver to',
    scan: 'Scan to see what is inside and to mark it received.',
    moreProducts: (n: number) => `+ ${n} more ${n === 1 ? 'product' : 'products'}`,
    moreColours: (n: number) => `+ ${n} more ${n === 1 ? 'colour' : 'colours'}`,
    moreSizes: (n: number) => `+ ${n} more ${n === 1 ? 'size' : 'sizes'}`,
  },
} as const)

export interface TextItem {
  readonly kind: 'text'
  readonly x: number
  readonly baseline: number
  readonly size: number
  readonly bold: boolean
  readonly value: string
  /** The room it has; a wider text is condensed into it. */
  readonly width: number
  readonly align: 'left' | 'center' | 'right'
  readonly white: boolean
}
interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
export type Item =
  | TextItem
  | (Box & { readonly kind: 'fill'; readonly radius: number })
  | (Box & { readonly kind: 'frame'; readonly radius: number; readonly line: number })
  | (Box & { readonly kind: 'logo'; readonly art: LogoArt })
  | { readonly kind: 'qr'; readonly x: number; readonly y: number; readonly side: number; readonly link: string }

export interface Pen {
  /** How wide the text prints. */
  measure(text: string, size: number, bold: boolean): number
  /** The QR of the link at least `side` wide: its real side, its modules across, and white the printer may add above it. */
  qr(link: string, side: number): { readonly side: number; readonly modules: number; readonly slack: number }
}

/** A part of the body: its height, the blank it ends with, and its items once its top is known. */
interface Block {
  readonly height: number
  readonly tail: number
  readonly gap: number
  /** Never left off: the box, its pieces and what is inside. */
  readonly keep: boolean
  readonly draw: (top: number) => Item[]
}

/** The baseline of a line of text inside a line box, as the picture's font sits in it. */
const baselineIn = (line: number, size: number): number => line / 2 + 0.37 * size

/** The text cut to `lines` lines of `width`; what does not fit ends in "…". A word longer than a line is broken. */
export function wrapped(pen: Pen, text: string, size: number, bold: boolean, width: number, lines = MAX_LINES): string[] {
  const fits = (value: string): boolean => pen.measure(value, size, bold) <= width
  const out: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const joined = line === '' ? word : `${line} ${word}`
    if (fits(joined)) {
      line = joined
      continue
    }
    if (line !== '') out.push(line)
    line = ''
    for (const char of word) {
      if (line !== '' && !fits(line + char)) {
        out.push(line)
        line = ''
      }
      line += char
    }
  }
  if (line !== '') out.push(line)
  if (out.length <= lines) return out
  const last = [...out[lines - 1]!]
  while (last.length > 0 && !fits(`${last.join('')}…`)) last.pop()
  return [...out.slice(0, lines - 1), `${last.join('').trimEnd()}…`]
}

interface Cut {
  /** The very big box number, the pieces under it. */
  readonly few: boolean
  readonly scale: number
  readonly products: number
  readonly strips: number
  /** How much larger an address may stand while there is room; left out: not. */
  readonly address?: number
}

/** While there is room an address stands larger, in these steps. */
const ADDRESS_STEPS = [1.4, 1.25, 1.1]

function bodyBlocks(pen: Pen, marks: CartonMarks, inner: number, cut: Cut): Block[] {
  const words = WORDS[marks.language]
  const k = cut.scale
  const blocks: Block[] = []
  const text = (value: string, x: number, baseline: number, size: number, bold: boolean, width: number, more: Partial<Pick<TextItem, 'align' | 'white'>> = {}): TextItem => ({ kind: 'text', x, baseline, size, bold, value, width, align: 'left', white: false, ...more })
  const push = (height: number, draw: Block['draw'], options: { tail?: number; gap?: number; keep?: boolean } = {}): void => {
    blocks.push({ height, tail: options.tail ?? 0, gap: options.gap ?? GAP * k, keep: options.keep ?? false, draw })
  }
  /** Lines of text one under the other. */
  const lined = (parts: readonly { value: string; size: number; bold: boolean; line: number; baseline: number }[], x: number, width: number) => {
    let height = 0
    const placed = parts.map((part) => {
      const at = height + part.baseline
      height += part.line
      return { ...part, at }
    })
    return { height, draw: (top: number) => placed.map((part) => text(part.value, x, top + part.at, part.size, part.bold, width)) }
  }

  /** The black tile "Box 2 of 3" (or "Box 2"); `big` = on a label with almost nothing else. */
  const tile = (word: string, big: boolean, room: number) => {
    const at = (factor: number) => {
      const small = (big ? 30 : 17) * k * factor
      const large = (big ? 104 : 44) * k * factor
      const pad = { x: 14 * k * factor, y: 5 * k * factor }
      const gap = 8 * k * factor
      const before = wrapped(pen, word, small, true, (120 / 17) * small, 1)[0] ?? ''
      const number = String(marks.box.number)
      // The count is not known while another box follows: the tile then says "Box 1".
      const after = marks.box.count === null ? '' : `${words.of} ${marks.box.count}`
      const wide = { before: pen.measure(before, small, true), number: pen.measure(number, large, true), after: after === '' ? 0 : pen.measure(after, small, true) }
      const width = 2 * pad.x + wide.before + wide.number + wide.after + (after === '' ? 1 : 2) * gap
      const height = 2 * pad.y + large + (big ? 0 : 0.8 * k * factor)
      const baseline = pad.y + baselineIn(large, large)
      const draw = (x: number, top: number): Item[] => [
        { kind: 'fill', x, y: top, width, height, radius: 4 * k },
        text(before, x + pad.x, top + baseline, small, true, wide.before, { white: true }),
        text(number, x + pad.x + wide.before + gap, top + baseline, large, true, wide.number, { white: true, align: 'center' }),
        ...(after === '' ? [] : [text(after, x + pad.x + wide.before + wide.number + 2 * gap, top + baseline, small, true, wide.after, { white: true })]),
      ]
      return { width, height, draw }
    }
    const natural = at(1)
    return natural.width <= room ? natural : at(room / natural.width)
  }

  /** "12 pieces", 48 high; at the label's right edge both texts lean right, so they end on it whatever the font. */
  const pieces = (word: string) => {
    const number = { value: String(marks.pieces), size: 32 * k }
    const unit = { value: wrapped(pen, word, 16 * k, true, 120 * k, 1)[0] ?? '', size: 16 * k }
    const wide = { number: pen.measure(number.value, number.size, true), unit: pen.measure(unit.value, unit.size, true) }
    const gap = 4.5 * k
    return {
      width: wide.number + gap + wide.unit,
      height: 48 * k,
      draw: (x: number, top: number, align: 'left' | 'right' = 'left'): Item[] => [
        text(number.value, x, top + baselineIn(48 * k, number.size), number.size, true, wide.number, { align }),
        text(unit.value, x + wide.number + gap, top + baselineIn(48 * k, number.size), unit.size, true, wide.unit, { align }),
      ],
    }
  }

  /** The box number and the pieces: on one line when both fit, else (and always when the number is very big) one under the other. */
  const hero = (box: ReturnType<typeof tile> | null, count: ReturnType<typeof pieces> | null): void => {
    if (box && count && !cut.few && box.width + 14 * k + count.width <= inner) {
      push(box.height, (top) => [...box.draw(LEFT, top), ...count.draw(LEFT + inner - count.width, top + (box.height - count.height) / 2, 'right')], { keep: true })
      return
    }
    if (box) push(box.height, (top) => box.draw(LEFT, top), { keep: true })
    if (count) push(count.height, (top) => count.draw(LEFT, top), { keep: true, tail: 10 * k, ...(box && cut.few ? { gap: 14 * k } : {}) })
  }

  if (marks.rows.length === 0) {
    hero(tile(words.box, cut.few, inner), pieces(words.pieces(marks.pieces)))
    return blocks
  }

  // ---- small rows: two columns -----------------------------------------------------------------------------------------
  let facts: MarkRow[] = []
  const flushFacts = (): void => {
    const gap = 14 * k
    for (let at = 0; at < facts.length; at += 2) {
      const pair = facts.slice(at, at + 2)
      const width = pair.length === 1 ? inner : (inner - gap) / 2
      const columns = pair.map((row, column) => {
        const parts = [
          ...(row.label === '' ? [] : wrapped(pen, row.label, 11 * k, true, width, 2)).map((value) => ({ value, size: 11 * k, bold: true, line: 14.3 * k, baseline: baselineIn(14.3 * k, 11 * k) })),
          ...wrapped(pen, row.lines.join(', '), 13 * k, false, width).map((value) => ({ value, size: 13 * k, bold: false, line: 16.9 * k, baseline: baselineIn(16.9 * k, 13 * k) })),
        ]
        return lined(parts, LEFT + column * (width + gap), width)
      })
      push(Math.max(...columns.map((column) => column.height)), (top) => columns.flatMap((column) => column.draw(top)), { tail: 3.5 * k, ...(at > 0 ? { gap: 4 * k } : {}) })
    }
    facts = []
  }

  // ---- what is inside: one size table per product ------------------------------------------------------------------------
  const rowOf = (field: MarkRow['field']): MarkRow | undefined => marks.rows.find((row) => row.field === field)
  const sizesRow = rowOf('SIZES')
  const styleRow = rowOf('STYLE')
  const colourRow = rowOf('COLOUR')
  const tables = sizesRow !== undefined && marks.groups.length > 0
  const pushTables = (): void => {
    if (sizesRow!.named) push(16.5 * k, (top) => [text(wrapped(pen, sizesRow!.label, 11 * k, true, inner, 1)[0]!, LEFT, top + baselineIn(16.5 * k, 11 * k), 11 * k, true, inner)], { keep: true, tail: 3 * k })
    const c = sizesRow!.big ? 1.4 * k : k
    const heading = styleRow?.big || colourRow?.big ? 18 * k : 13 * k
    for (const group of marks.groups.slice(0, cut.products)) {
      const name = [styleRow ? group.style : '', colourRow ? group.colour : ''].filter((part) => part !== '').join(', ')
      const lines = name === '' ? [] : wrapped(pen, name, heading, true, inner)
      // The cells side by side, a new strip when the line is full.
      const strips: { size: string; quantity: string; width: number }[][] = []
      let used = inner
      for (const row of group.sizes) {
        const entry = { ...row, size: sizeShown(row.size) }
        const quantity = String(entry.quantity)
        const width = Math.min(inner, Math.max(46 * c, 17 * c + Math.max(pen.measure(entry.size, 11 * c, true), pen.measure(quantity, 17 * c, true))))
        if (used + width > inner) {
          strips.push([])
          used = 0
        }
        strips.at(-1)!.push({ size: entry.size, quantity, width })
        used += width
      }
      const shown = strips.slice(0, cut.strips)
      const hidden = strips.slice(cut.strips).reduce((sum, strip) => sum + strip.length, 0)
      const line = 1.5 * heading
      const names = lines.length === 0 ? 0 : lines.length * line + 3 * k
      const strip = 40.4 * c
      const between = 3 * k
      const more = hidden > 0 ? 19.5 * k : 0
      push(
        names + shown.length * (strip + between) - (shown.length > 0 ? between : 0) + more,
        (top) => {
          const items: Item[] = lines.map((value, at) => text(value, LEFT, top + at * line + baselineIn(line, heading), heading, true, inner))
          shown.forEach((cells, at) => {
            const y = top + names + at * (strip + between)
            items.push({ kind: 'frame', x: LEFT, y, width: cells.reduce((sum, cell) => sum + cell.width, 0), height: strip, radius: 4 * c, line: 1.5 * k })
            let x = LEFT
            cells.forEach((cell, index) => {
              if (index > 0) items.push({ kind: 'fill', x: x - 0.5 * k, y, width: k, height: strip, radius: 0 })
              const room = { x: x + 3 * c, width: cell.width - 6 * c }
              items.push(text(cell.size, room.x, y + 2.5 * c + baselineIn(14.85 * c, 11 * c), 11 * c, true, room.width, { align: 'center' }))
              items.push(text(cell.quantity, room.x, y + 17.35 * c + baselineIn(19.55 * c, 17 * c), 17 * c, true, room.width, { align: 'center' }))
              x += cell.width
            })
          })
          if (hidden > 0) items.push(text(words.moreSizes(hidden), LEFT, top + names + shown.length * (strip + between) - between + baselineIn(19.5 * k, 13 * k), 13 * k, true, inner))
          return items
        },
        { keep: true },
      )
    }
    const hidden = marks.groups.length - cut.products
    if (hidden > 0) push(19.5 * k, (top) => [text(styleRow ? words.moreProducts(hidden) : words.moreColours(hidden), LEFT, top + baselineIn(19.5 * k, 13 * k), 13 * k, true, inner)], { keep: true, tail: 4 * k })
  }

  /**
   * An address: name, street, place and country, each on a line of its own over the whole width, the name large on a big row. It is what
   * brings the box to its door, so it is never cut: a line longer than the label goes on under itself, and the address to deliver to is
   * never left off. Its lines stand as large as the room allows, as long as none of them breaks for it.
   */
  const pushAddress = (row: MarkRow): void => {
    const big = row.big
    const label = big && row.field === 'SHIP_TO' && !row.named ? words.deliverTo : row.label
    const [name = '', ...others] = big ? row.lines : ['', ...row.lines]
    const at = (size: number) => others.map((line) => wrapped(pen, line, size, false, inner, Number.MAX_SAFE_INTEGER))
    const plain = at(13 * k)
    const same = (lines: readonly string[][]) => lines.every((parts, index) => parts.length === plain[index]!.length)
    const grown = ADDRESS_STEPS.find((step) => step <= (cut.address ?? 1) && same(at(13 * k * step))) ?? 1
    const size = 13 * k * grown
    const line = 1.3 * size
    // A name longer than two large lines stands smaller, then takes the lines it needs.
    const large = [20, 17, 15].map((each) => each * k).find((each) => wrapped(pen, name, each, true, inner, Number.MAX_SAFE_INTEGER).length <= 2) ?? 13 * k
    const block = lined(
      [
        ...(label === '' ? [] : wrapped(pen, label, 11 * k, true, inner, 1)).map((value) => ({ value, size: 11 * k, bold: true, line: (big ? 22.5 : 14.3) * k, baseline: big ? 16.8 * k : baselineIn(14.3 * k, 11 * k) })),
        ...(name === '' ? [] : wrapped(pen, name, large, true, inner, Number.MAX_SAFE_INTEGER)).map((value) => ({ value, size: large, bold: true, line: 1.2 * large, baseline: baselineIn(1.2 * large, large) })),
        ...at(size).flat().map((value, index) => ({ value, size, bold: false, line: line + (big && index === 0 ? 4 * k : 0), baseline: baselineIn(line, size) + (big && index === 0 ? 4 * k : 0) })),
      ],
      LEFT,
      inner,
    )
    push(block.height, block.draw, { tail: 4 * k, keep: row.field === 'SHIP_TO' })
  }

  // ---- the rows, in the Owner's order ------------------------------------------------------------------------------------
  let tablesDone = false
  for (let at = 0; at < marks.rows.length; at++) {
    const row = marks.rows[at]!
    if (tables && (row.field === 'STYLE' || row.field === 'COLOUR' || row.field === 'SIZES')) {
      if (!tablesDone) {
        flushFacts()
        pushTables()
        tablesDone = true
      }
      continue
    }
    if (row.source === 'TEXT') {
      flushFacts()
      const size = (row.big ? 20 : 14) * k
      const lines = wrapped(pen, [row.label, row.lines.join(' ')].filter((part) => part !== '').join(': '), size, true, inner - 24 * k)
      const height = 14 * k + lines.length * 1.5 * size
      push(height, (top) => [
        { kind: 'frame', x: LEFT, y: top, width: inner, height, radius: 4 * k, line: 2 * k },
        ...lines.map((value, index) => text(value, LEFT + 6 * k, top + 7 * k + index * 1.5 * size + baselineIn(1.5 * size, size), size, true, inner - 12 * k, { align: 'center' })),
      ])
      continue
    }
    if (isAddress(row)) {
      flushFacts()
      pushAddress(row)
      continue
    }
    if (!row.big) {
      facts.push(row)
      continue
    }
    flushFacts()
    if (row.field === 'CARTON_NUMBER' || row.field === 'QUANTITY') {
      const next = marks.rows[at + 1]
      const both = next?.big === true && next.field === (row.field === 'QUANTITY' ? 'CARTON_NUMBER' : 'QUANTITY')
      const boxRow = row.field === 'CARTON_NUMBER' ? row : both ? next : undefined
      const piecesRow = row.field === 'QUANTITY' ? row : both ? next : undefined
      hero(boxRow ? tile(boxRow.label, cut.few, inner) : null, piecesRow ? pieces(piecesRow.named ? piecesRow.label : words.pieces(marks.pieces)) : null)
      if (both) at++
      continue
    }
    // A big row: its name small, its words large.
    const block = lined(
      [
        ...(row.label === '' ? [] : wrapped(pen, row.label, 11 * k, true, inner, 1)).map((value) => ({ value, size: 11 * k, bold: true, line: 22.5 * k, baseline: 16.8 * k })),
        ...wrapped(pen, row.lines.join(', '), 20 * k, true, inner).map((value) => ({ value, size: 20 * k, bold: true, line: 24 * k, baseline: baselineIn(24 * k, 20 * k) })),
      ],
      LEFT,
      inner,
    )
    push(block.height, block.draw, { tail: 4 * k })
  }
  flushFacts()
  return blocks
}

/** How high the blocks are together, without the blank the last one ends with. */
const heightOf = (blocks: readonly Block[]): number => blocks.reduce((sum, block, at) => sum + block.height + (at > 0 ? block.gap : 0), 0) - (blocks.at(-1)?.tail ?? 0)

/** The body that fits `room`: shrunk in steps to `floor`, then fewer products, then fewer rows, then fewer sizes. */
function fittedBody(pen: Pen, marks: CartonMarks, inner: number, room: number, floor: number, few: boolean): Block[] {
  const all = { few, products: marks.groups.length, strips: Number.MAX_SAFE_INTEGER }
  if (marks.rows.some(isAddress)) {
    for (const address of ADDRESS_STEPS) {
      const blocks = bodyBlocks(pen, marks, inner, { ...all, scale: 1, address })
      if (heightOf(blocks) <= room) return blocks
    }
  }
  for (let step = 0; ; step++) {
    const scale = Math.max(floor, 1 - step * 0.05)
    const blocks = bodyBlocks(pen, marks, inner, { ...all, scale })
    if (heightOf(blocks) <= room) return blocks
    if (scale <= floor) break
  }
  for (let products = marks.groups.length - 1; products >= 1; products--) {
    const blocks = bodyBlocks(pen, marks, inner, { ...all, scale: floor, products })
    if (heightOf(blocks) <= room) return blocks
  }
  const dots: Block = { height: 13 * floor, tail: 0, gap: 0, keep: true, draw: (top) => [{ kind: 'text', x: LEFT, baseline: top + 10 * floor, size: 16 * floor, bold: true, value: '…', width: inner, align: 'left', white: false }] }
  const withoutRows = (from: readonly Block[]): Block[] => {
    const blocks = [...from]
    if (heightOf(blocks) <= room) return blocks
    while (heightOf([...blocks, dots]) > room) {
      const last = blocks.findLastIndex((block) => !block.keep)
      if (last === -1) break
      blocks.splice(last, 1)
    }
    return blocks.length < from.length ? [...blocks, dots] : blocks
  }
  let blocks = withoutRows(bodyBlocks(pen, marks, inner, { ...all, scale: floor, products: 1 }))
  // One product of very many sizes: as many of them as fit, and how many more there are.
  for (let strips = Math.max(0, ...marks.groups.slice(0, 1).map((group) => group.sizes.length)) - 1; strips >= 1 && heightOf(blocks) > room; strips--) {
    blocks = withoutRows(bodyBlocks(pen, marks, inner, { ...all, scale: floor, products: 1, strips }))
  }
  return blocks
}

/** The label's items on a page of `page` picture pixels. `floor`: the smallest the body shrinks to (at most 1). */
export function placeMarks(pen: Pen, marks: CartonMarks, art: MarkLogoArt | undefined, page: { readonly width: number; readonly height: number }, floor: number): Item[] {
  const inner = page.width - 2 * LEFT
  const items: Item[] = []
  let top = TOP

  const logos = marks.logos.flatMap((logo) => art?.get(logo.fileId) ?? []).slice(0, 2)
  const room = logos.length === 2 ? (inner - 14) / 2 : inner
  logos.forEach((logo, at) => {
    const scale = Math.min(room / logo.width, LOGO_HEIGHT / logo.height)
    const width = logo.width * scale
    const height = logo.height * scale
    items.push({ kind: 'logo', art: logo, x: at === 0 ? LEFT : LEFT + inner - width, y: top + (LOGO_BAND - height) / 2, width, height })
  })
  if (logos.length > 0) top += LOGO_BAND + GAP

  const footOf = (link: string, big: boolean) => {
    const qr = pen.qr(link, big ? QR_SIDE_FEW : QR_SIDE)
    const quiet = (QUIET_MODULES * qr.side) / qr.modules
    const y = page.height - Math.max(TOP, quiet) - qr.slack - qr.side
    return { qr, quiet, y, bottom: y - Math.max(GAP, quiet) }
  }
  const bottomOf = (big: boolean): number => (marks.link === null ? page.height - TOP : footOf(marks.link, big).bottom)
  const smallest = { few: true, scale: floor, products: marks.groups.length, strips: Number.MAX_SAFE_INTEGER }
  const few = fewMarks(marks) && heightOf(bodyBlocks(pen, marks, inner, smallest)) <= bottomOf(true) - top

  if (marks.link !== null) {
    const { qr, quiet, y } = footOf(marks.link, few)
    const x = Math.max(LEFT, quiet)
    items.push({ kind: 'qr', x, y, side: qr.side, link: marks.link })
    const beside = x + qr.side + Math.max(FOOT_GAP, quiet)
    const width = page.width - LEFT - beside
    const natural = few ? 18 : 21
    const size = Math.max(13, Math.min(natural, (natural * width) / pen.measure(marks.code, natural, true)))
    const scan = wrapped(pen, WORDS[marks.language].scan, 12, false, width, 5)
    const start = y + (qr.side - 1.5 * size - scan.length * 16.2) / 2
    items.push({ kind: 'text', x: beside, baseline: start + baselineIn(1.5 * size, size), size, bold: true, value: marks.code, width, align: 'left', white: false })
    scan.forEach((value, at) => items.push({ kind: 'text', x: beside, baseline: start + 1.5 * size + at * 16.2 + baselineIn(16.2, 12), size: 12, bold: false, value, width, align: 'left', white: false }))
  }

  for (const [at, block] of fittedBody(pen, marks, inner, bottomOf(few) - top, floor, few).entries()) {
    if (at > 0) top += block.gap
    items.push(...block.draw(top))
    top += block.height
  }
  return items
}
