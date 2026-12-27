/**
 * Listings — how high a row will be, worked out from its words before it is drawn (25 December 2026).
 *
 * The Markets and "On the channel" cells measure themselves (`autoHeight`), but AG draws every row one line high first and
 * reads the cells a moment later: after a press on "Warnings", or a page further, the third line of a row lay on the next one
 * and then the whole list jumped down. With this number the rows stand at once; AG's own measure still has the last word when
 * a row needs more. Pure: the width of a text comes from outside (`textMeasure`).
 */
import type { ReadinessChip, ReadinessDestination } from '@nexus/shared/listing-readiness'
import { onChannelWords } from './liveMarks'
import { chipLines, foldNotListed, orderedChips } from './marketChips'

/** The width of a text in pixels; the letters of a chip and of a store's name are 11 px, those of the channel's words 12 px. */
export type TextMeasure = (text: string, font: 'chip' | 'words' | 'bold') => number

/** The cells as `readiness.module.css` and the design system's Pill draw them, in pixels. */
const CHIP = { height: 20, sides: 18, mark: 14 }, NAME = 14, GAP = 4, GROUP_GAP = 10, WORDS = 15, INSIDE = 10, EDGES = 2, CELL_SIDES = 28

/** Boxes that follow each other on a line and go to the next one when it is full: the height of it all. */
function wrapped(boxes: ReadonlyArray<{ width: number; height: number }>, room: number, gap: number): number {
  let total = 0, used = 0, line = 0
  for (const box of boxes) {
    if (line && used + gap + box.width > room) { total += line + GAP; used = 0; line = 0 }
    used += (line ? gap : 0) + box.width
    line = Math.max(line, box.height)
  }
  return total + line
}

/** The lines a text needs when it breaks between its words. */
function linesOf(text: string, room: number, width: (text: string) => number): number {
  let lines = 1, line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (line && width(next) > room) { lines += 1; line = word } else line = next
  }
  return lines
}

/** The height the Markets cell needs; `width` is the column's. */
export function marketsRoom(chips: readonly ReadinessChip[], width: number, o: { destinations: readonly ReadinessDestination[]; destinationOf: (key: string) => ReadinessDestination; compact: boolean; measure: TextMeasure }): number {
  const all = orderedChips(chips, o.destinations)
  if (!all.length || width <= CELL_SIDES) return 0
  const room = width - CELL_SIDES
  const { chips: shown, folded } = o.compact ? foldNotListed(all) : { chips: all, folded: [] }
  const chip = (text: string, mark = CHIP.mark) => ({ width: CHIP.sides + mark + o.measure(text, 'chip'), height: CHIP.height })
  const groups = chipLines(shown, o.destinationOf).map((line) => {
    const boxes = [...(line.label === null ? [] : [{ width: o.measure(line.label, 'chip'), height: NAME }]), ...line.items.map((item) => chip(item.text))]
    const whole = boxes.reduce((sum, box) => sum + box.width, GAP * (boxes.length - 1))
    return whole <= room ? { width: whole, height: Math.max(...boxes.map((box) => box.height)) } : { width: room, height: wrapped(boxes, room, GAP) }
  })
  if (folded.length) groups.push(chip(`${folded.length} not listed`, 0))
  return INSIDE + wrapped(groups, room, GROUP_GAP) + EDGES
}

/** The height the "On the channel" cell needs. A compact row keeps each part on one line. */
export function onChannelRoom(chips: readonly ReadinessChip[], width: number, o: { compact: boolean; measure: TextMeasure }): number {
  const words = onChannelWords(chips)
  if (!words || width <= CELL_SIDES) return 0
  const room = width - CELL_SIDES
  const parts = [words.states && (o.compact ? 1 : linesOf(words.states, room, (text) => o.measure(text, 'words'))), words.problems && (o.compact ? 1 : linesOf(words.problems, room, (text) => o.measure(text, 'bold')))]
    .filter((lines): lines is number => typeof lines === 'number' && lines > 0)
  return INSIDE + parts.reduce((sum, lines) => sum + lines * WORDS, 0) + GAP / 2 * (parts.length - 1) + EDGES
}

/** The browser's own measure of a text in the page's letters, each text once. */
export function textMeasure(): TextMeasure {
  const known = new Map<string, number>()
  let pen: CanvasRenderingContext2D | null = null, family = ''
  return (text, font) => {
    const key = `${font}|${text}`, was = known.get(key)
    if (was !== undefined) return was
    pen ??= document.createElement('canvas').getContext('2d')
    family ||= getComputedStyle(document.body).fontFamily
    if (!pen) return 0
    pen.font = `${font === 'words' ? 500 : 600} ${font === 'chip' ? 11 : 12}px ${family}`
    const width = pen.measureText(text).width
    known.set(key, width)
    return width
  }
}
