import { mayGive } from './fit'

/**
 * How wide the cells of each column are when nothing is cut: every drawn cell and its head, copied into a hidden row that takes the width of
 * its words, measured in one go, and taken away again. The grid itself is not touched.
 */
export interface Measured {
  readonly need: number
  /** `stiff`: as narrow as the page asks, no narrower. */
  readonly least: number
  readonly stiff: boolean
  /** The least width of its head: its words whole, on two lines where the head has room for two. */
  readonly head: number
}

/** The least width of words, of the first column (it says which row this is), and of a chip whose words end in dots. */
const LEAST = { words: 96, first: 150, chip: 104 }
const CHIP = '.nds-pill, .nds-tag, button, .nds-btn'
/** Enough rows to know what a column holds. */
const LOOKED_AT = 16
const COPIED = 40

/** Whether the box these words stand in ends them in dots. The dots of a box around that box do nothing for them. */
function dots(from: Element, cell: Element): boolean {
  let box = from
  while (box !== cell && box.parentElement && /^(inline|contents)$/.test(getComputedStyle(box).display)) box = box.parentElement
  const style = getComputedStyle(box)
  if (style.textOverflow !== 'ellipsis' || style.overflowX === 'visible' || /flex|grid/.test(style.display)) return false
  // A box that stands out of the cell already does not give, whatever its dots say.
  return box.getBoundingClientRect().right <= cell.getBoundingClientRect().right + 1
}

/**
 * What a cell holds: `words` that end in dots when it gets narrower, a `chip` that does; `stiff` words that would be cut or go on in one more
 * line; `whole` a chip that cannot get narrower; null: numbers, dates, codes, short words.
 */
type Holds = 'words' | 'chip' | 'stiff' | 'whole'
function holds(cell: Element): Holds | null {
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let found: Holds | null = null
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement
    const text = node.nodeValue?.trim() ?? ''
    if (!parent || text === '' || parent.closest('.nds-vh')) continue
    const chip = parent.closest(CHIP)
    const inChip = chip !== null && cell.contains(chip)
    if (!inChip && !/nowrap|pre$/.test(getComputedStyle(parent).whiteSpace)) return 'stiff'
    if (!mayGive(text)) continue
    // A chip ends in dots only by itself: the dots of the cell around it would take it away whole.
    if (!dots(parent, inChip ? chip : cell)) return inChip ? 'whole' : 'stiff'
    if (!inChip) found = 'words'
    else found ??= 'chip'
  }
  return found
}

/** How wide the parts of a copied cell stand that never give: its chips, numbers, dates, codes and short words. */
function solid(twin: HTMLElement): number {
  const from = twin.getBoundingClientRect().left
  const style = getComputedStyle(twin)
  let edge = 0
  const walk = document.createTreeWalker(twin, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const chip = node.parentElement?.closest(CHIP)
    if (node.nodeValue?.trim() === '' || node.parentElement?.closest('.nds-vh')) continue
    if (chip && twin.contains(chip)) {
      const box = chip.getBoundingClientRect()
      edge = Math.max(edge, mayGive(node.nodeValue ?? '') && dots(node.parentElement!, chip) ? Math.min(box.right, box.left + LEAST.chip) : box.right)
    }
    else if (!mayGive(node.nodeValue ?? '')) {
      range.selectNodeContents(node)
      edge = Math.max(edge, range.getBoundingClientRect().right)
    }
  }
  return edge === 0 ? 0 : Math.ceil(edge - from + (Number.parseFloat(style.paddingRight) || 0) + (Number.parseFloat(style.borderRightWidth) || 0))
}

/** The narrowest that a head's words can stand in on two lines; `one`: only one line has room. */
function headWidth(twin: HTMLElement | null, one: boolean): number {
  if (!twin) return 0
  const whole = Math.ceil(twin.getBoundingClientRect().width)
  const node = twin.querySelector('.ag-header-cell-text')?.firstChild
  const words = node?.nodeValue ?? ''
  if (one || !node || !/\S\s+\S/.test(words)) return whole
  const range = document.createRange()
  const upTo = (from: number, to: number): number => {
    range.setStart(node, from)
    range.setEnd(node, to)
    return range.getBoundingClientRect().width
  }
  const all = upTo(0, words.length)
  const halves = [...words.matchAll(/\s+/g)].map((gap) => Math.max(upTo(0, gap.index), upTo(gap.index + gap[0].length, words.length)))
  return Math.ceil(whole - all + Math.min(all, ...halves)) + 1
}

/** `stiff`: the columns whose words were once seen to stand out of their cell. They are never narrower than their page asks from then on, or a list would never come to rest. */
export function measureColumns(grid: HTMLElement, ids: readonly string[], stiff: Set<string>): Map<string, Measured> {
  const root = grid.querySelector<HTMLElement>('.ag-root') ?? grid
  const bench = document.createElement('div')
  bench.className = 'ag-row fw-fit-bench'
  bench.setAttribute('aria-hidden', 'true')
  const one = grid.closest('[data-density]')?.getAttribute('data-density') === 'compact'
  const own = (cell: Element): boolean => cell.closest('.ag-root') === root
  const parts = ids.map((id) => {
    const at = `[col-id="${CSS.escape(id)}"]`
    const cells = [...root.querySelectorAll<HTMLElement>(`.ag-row:not(.ag-full-width-row) .ag-cell${at}`)].filter(own)
    const head = [...root.querySelectorAll<HTMLElement>(`.ag-header-cell${at}`)].filter(own)[0] ?? null
    const copy = (cell: HTMLElement) => {
      const twin = cell.cloneNode(true) as HTMLElement
      twin.removeAttribute('id')
      twin.style.cssText = ''
      // Two radios of one name are one question: the copy would take the answer away from the cell.
      for (const radio of twin.querySelectorAll('input[type="radio"]')) radio.removeAttribute('name')
      bench.append(twin)
      return twin
    }
    return { id, head: head && copy(head), cells, twins: cells.slice(0, COPIED).map(copy) }
  })
  root.append(bench)
  try {
    const wide = (element: Element | null): number => (element ? Math.ceil(element.getBoundingClientRect().width) : 0)
    let first = true
    return new Map<string, Measured>(
      parts.map(({ id, head: headTwin, cells, twins }) => {
        const head = headWidth(headTwin, one)
        const longest = Math.max(0, ...twins.map(wide))
        const need = Math.max(head, longest)
        const kinds = new Set(cells.slice(0, LOOKED_AT).map(holds))
        if (kinds.has('stiff')) stiff.add(id)
        const whole = Math.max(head, ...twins.map(solid))
        const words = kinds.has('words') ? (first ? LEAST.first : LEAST.words) : 0
        if (kinds.has('words') || stiff.has(id)) first = false
        const least = stiff.has(id) ? 0 : kinds.has('whole') ? longest : words > 0 ? words : kinds.has('chip') ? 0 : longest
        return [id, { need, least: Math.min(need, Math.max(least, whole)), stiff: stiff.has(id), head }] as const
      }),
    )
  } finally {
    bench.remove()
  }
}
