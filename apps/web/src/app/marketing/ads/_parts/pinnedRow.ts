/**
 * How high a row is that the page itself puts on top of its list (the Nexus Brain over the rules): as high as the others of
 * its kind. The grid takes every pinned row for a low line of sums, and it does so again each time the row is given to it,
 * without a second look at its words. The second line was cut then, and the grid kept the names of the whole list back
 * (`rowsHoldTheirWords`: no words before every row is high enough for them, for six seconds).
 */
import { rowHeightFor, type GridRowKind } from '@/design-system/grid'
import { gridDensity } from '@/design-system/tokens/grid'

type Asked = { node: { rowPinned?: string | null } }
const { header } = gridDensity.cozy

const heights = new Map<GridRowKind, (p: Asked) => number>()
/** One function for each kind, always the same one: the grid sets itself up again for a new one. */
export function rowHeightWithTop(kind: GridRowKind): (p: Asked) => number {
  let height = heights.get(kind)
  if (!height) { const row = rowHeightFor(kind, 'cozy'); height = (p) => (p.node.rowPinned === 'bottom' ? header : row); heights.set(kind, height) }
  return height
}
