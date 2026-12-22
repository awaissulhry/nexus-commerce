import type { Part } from '@nexus/factory-domain/documents/look/design'
import type { Target } from './model'

/**
 * Where something pulled over the paper lands, pure: from the boxes of the rows the paper shows and the place of the pointer. Near the
 * upper or lower edge of a row it lands between the rows, over its middle beside what stands there; over the lines, before them (their
 * upper half) or after them.
 */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}
export interface RowBox {
  readonly part: Part
  readonly rowId: string
  /** Its number among the rows this paper shows in its part. */
  readonly index: number
  readonly box: Box
}
export interface PaperBoxes {
  readonly rows: readonly RowBox[]
  /** The part's own box: an empty part is still a place. */
  readonly parts: Readonly<Partial<Record<Part, Box>>>
  readonly sheet: Box | null
}

export interface Landing {
  readonly target: Target
  /** The blue bar that shows it. */
  readonly bar: Box
}

const BAR = 3
const bottomOf = (box: Box): number => box.top + box.height
const middleOf = (box: Box): number => box.top + box.height / 2

export function landingAt(boxes: PaperBoxes, point: { readonly x: number; readonly y: number }, may: (target: Target) => boolean): Landing | null {
  const inside = (box: Box | null | undefined): box is Box => !!box && point.y >= box.top && point.y <= bottomOf(box)
  const between = (part: Part, index: number): Landing | null => {
    const rows = boxes.rows.filter((row) => row.part === part)
    const next = rows.find((row) => row.index === index)
    const last = rows.at(-1)
    const area = boxes.parts[part]
    const around = next?.box ?? last?.box ?? area
    if (!around) return null
    const y = next ? next.box.top - 5 : last ? bottomOf(last.box) + 3 : around.top
    const target: Target = { part, index }
    return may(target) ? { target, bar: { left: area?.left ?? around.left, width: area?.width ?? around.width, top: y, height: BAR } } : null
  }
  if (inside(boxes.sheet)) {
    const before = point.y < middleOf(boxes.sheet)
    const count = boxes.rows.filter((row) => row.part === 'top').length
    return (before ? between('top', count) : between('after', 0)) ?? (before ? between('after', 0) : between('top', count))
  }
  const row = [...boxes.rows].sort((a, b) => away(a.box, point.y) - away(b.box, point.y))[0]
  const part = row && (inside(boxes.parts[row.part]) || away(row.box, point.y) < 40) ? row.part : ((Object.keys(boxes.parts) as Part[]).find((name) => inside(boxes.parts[name])) ?? row?.part)
  if (!part) return null
  if (!row || row.part !== part) return between(part, 0)
  const edge = Math.min(12, row.box.height * 0.28)
  if (point.y < row.box.top + edge) return between(part, row.index)
  if (point.y > bottomOf(row.box) - edge) return between(part, row.index + 1)
  const step = Math.max(0, Math.min(11, Math.floor(((point.x - row.box.left) / row.box.width) * 12)))
  const beside: Target = { part, rowId: row.rowId, at: step }
  if (may(beside)) return { target: beside, bar: { left: row.box.left + (row.box.width * step) / 12, width: BAR, top: row.box.top, height: row.box.height } }
  return between(part, point.y < middleOf(row.box) ? row.index : row.index + 1)
}

const away = (box: Box, y: number): number => (y < box.top ? box.top - y : y > bottomOf(box) ? y - bottomOf(box) : 0)

/** The column a pulled one lands before, from the columns' boxes; their number: at the end. */
export const columnAt = (columns: readonly Box[], x: number): number => {
  const index = columns.findIndex((box) => x < box.left + box.width / 2)
  return index < 0 ? columns.length : index
}
