import { mayGive } from './fit'

/**
 * How wide the cells of each column are when nothing is cut: every drawn cell and its head, copied into a hidden row that takes the width of
 * its words, measured in one go, and taken away again. The grid itself is not touched.
 */
export interface Measured {
  readonly need: number
  /** With `stiff` (its words would be cut, or go on in one more line): as narrow as the page asks, no narrower. */
  readonly least: number
  readonly stiff: boolean
  /** The least width of its head: its words whole, on two lines where the head has room for two. */
  readonly head: number
  /** Its longest chip, whole. A chip whose words go on in a second line is not cut, and does not count. */
  readonly state: number
  /** Its longest number, date or code. */
  readonly number: number
}

/** The least width of words, and of the first column: it says which row this is. */
const LEAST = { words: 96, first: 150 }
/** A chip stands whole. Only one that is longer than this, and ends in dots by itself, gives down to it. */
const CHIP_MAX = 260
const CHIP = '.nds-pill, .nds-tag, .nds-btn, .nds-listbox-btn'
/** A line with a sum of money in it (lib/sum-line): it never ends in dots, so its column gives it all of its width. */
const SUM = '.fw-sum-line'
/** Enough rows to know what a column holds. */
const LOOKED_AT = 16
const COPIED = 40

/** Whether the box these words stand in ends them in dots. The dots of a box around that box do nothing for them. */
function dots(from: Element, cell: Element): boolean {
  let box = from
  while (box !== cell && box.parentElement && /^(inline|contents)$/.test(getComputedStyle(box).display)) box = box.parentElement
  const style = getComputedStyle(box)
  if (style.textOverflow !== 'ellipsis' || style.overflowX === 'visible' || /flex|grid/.test(style.display)) return false
  // A box that stands out of the narrow cell does not give, whatever its dots say.
  return box.getBoundingClientRect().right <= cell.getBoundingClientRect().right + 1
}

/** What a copied cell holds, set to the least width of words: `words` that end in dots; `stiff` words that would be cut or go on in one more line;
 * null: neither. Never asked of the cell itself: its answer would depend on how wide it is at this moment, and the list would rest in more than one way. */
function holds(cell: Element): 'words' | 'stiff' | null {
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let found: 'words' | null = null
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement
    const text = node.nodeValue?.trim() ?? ''
    if (!parent || text === '' || parent.closest(`.nds-vh, ${CHIP}`)) continue
    if (!/nowrap|pre$/.test(getComputedStyle(parent).whiteSpace)) return 'stiff'
    if (parent.closest(SUM)) continue
    if (!mayGive(text)) continue
    if (!dots(parent, cell)) return 'stiff'
    found = 'words'
  }
  return found
}

/** The parts of a cell that may stand on lines of their own ("24/10/2026" and "5 days late"). */
const wrapping = (cell: Element): HTMLElement[] => [...cell.querySelectorAll<HTMLElement>('.ag-cell-value *')].filter((part) => part.childElementCount > 1 && getComputedStyle(part).flexWrap === 'wrap')
/** In the copy each stands on its own line: then the column needs its widest line, not all of them side by side. Answers the way back. */
function stack(twin: HTMLElement): () => void {
  const boxes = wrapping(twin)
  for (const box of boxes) {
    box.style.flexFlow = 'column nowrap'
    box.style.alignItems = 'flex-start'
  }
  return () => {
    for (const box of boxes) {
      box.style.flexFlow = ''
      box.style.alignItems = ''
    }
  }
}

/** The chip, or the box around it that holds nothing but it and its sign (a funnel): they go together. */
function chipBox(chip: Element, twin: Element): Element {
  const words = chip.textContent
  let box = chip
  while (box.parentElement && box.parentElement !== twin && !box.parentElement.matches('.ag-cell-value, .ag-cell-wrapper') && box.parentElement.textContent === words) box = box.parentElement
  return box
}

/**
 * What stands between words and the end of their cell: the room that the boxes around them keep for themselves (the link of a load bar has 3 px), and what
 * comes after them in their row and has no words of its own (the "i" that says how it is counted).
 */
function edges(from: Element, twin: Element): number {
  let room = 0
  for (let box: Element | null = from; box && box !== twin; box = box.parentElement) {
    const { paddingRight, borderRightWidth, display } = getComputedStyle(box)
    if (display === 'contents') continue
    room += (Number.parseFloat(paddingRight) || 0) + (Number.parseFloat(borderRightWidth) || 0)
    const { right } = box.getBoundingClientRect()
    let end = right
    // As far as there are no words: a name that stands between them and a sign has its own room, and may give it.
    for (let next = box.nextSibling; next && next.textContent?.trim() === ''; next = next.nextSibling) {
      if (!(next instanceof Element)) continue
      const after = next.getBoundingClientRect()
      if (after.left >= right - 1) end = Math.max(end, after.right)
    }
    room += end - right
  }
  return room
}

/** How wide the parts of a copied cell stand that never give: `all` of them (its chips, numbers, dates, codes and short words), its chips alone
 * (`state`: not one whose words go on in a second line, for that is not cut), and its `number`s, dates and codes alone. */
function solid(twin: HTMLElement): { readonly all: number; readonly state: number; readonly number: number } {
  const from = twin.getBoundingClientRect().left
  const style = getComputedStyle(twin)
  const edge = { all: 0, state: 0, number: 0 }
  const reach = (kind: 'state' | 'number' | null, to: number): void => {
    edge.all = Math.max(edge.all, to)
    if (kind) edge[kind] = Math.max(edge[kind], to)
  }
  const walk = document.createTreeWalker(twin, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement
    const words = node.nodeValue ?? ''
    if (!parent || words.trim() === '' || parent.closest('.nds-vh')) continue
    const chip = parent.closest(CHIP)
    if (chip && twin.contains(chip)) {
      const own = chip.getBoundingClientRect()
      const longer = own.width > CHIP_MAX && dots(parent, chip) ? own.width - CHIP_MAX : 0
      reach(/nowrap|pre$/.test(getComputedStyle(parent).whiteSpace) ? 'state' : null, chipBox(chip, twin).getBoundingClientRect().right - longer)
    } else if (!mayGive(words) || (parent.closest(SUM) && /nowrap|pre$/.test(getComputedStyle(parent).whiteSpace))) {
      range.selectNodeContents(node)
      reach('number', range.getBoundingClientRect().right + edges(parent, twin))
    }
  }
  const wide = (to: number): number => (to === 0 ? 0 : Math.ceil(to - from + (Number.parseFloat(style.paddingRight) || 0) + (Number.parseFloat(style.borderRightWidth) || 0)))
  return { all: wide(edge.all), state: wide(edge.state), number: wide(edge.number) }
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

/** All it says comes from what the cells hold, nothing from how wide they are now. */
export function measureColumns(grid: HTMLElement, ids: readonly string[]): Map<string, Measured> {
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
  /** What the page gives a row that does not grow. In a list where another column grows, the height of this moment is that column's doing. */
  const rowHeight = Number.parseFloat(getComputedStyle(root).getPropertyValue('--ag-row-height')) || Number.POSITIVE_INFINITY
  const heightFor = (cell: HTMLElement): number => (cell.parentElement?.querySelector('.ag-cell-auto-height') ? Math.min(rowHeight, cell.clientHeight) : cell.clientHeight)
  const wraps = new Set(parts.filter(({ cells }) => cells.slice(0, LOOKED_AT).some((cell) => wrapping(cell).length > 0)).map(({ id }) => id))
  root.append(bench)
  try {
    const back = new Map(parts.filter(({ id }) => wraps.has(id)).map(({ id, twins }) => [id, twins.map(stack)]))
    // Too many lines for the row (three tags): they are measured side by side, and the column goes no narrower than its page asks. A row that grows
    // with its words has room for all of them; its height of this moment says nothing (the list came to rest in two ways, by chance).
    const high = new Set(parts.filter(({ id, cells, twins }) => wraps.has(id) && twins.some((twin, at) => !cells[at]!.classList.contains('ag-cell-auto-height') && (twin.querySelector('.ag-cell-value') ?? twin).getBoundingClientRect().height > heightFor(cells[at]!) + 1)).map(({ id }) => id))
    for (const id of high) for (const unstack of back.get(id) ?? []) unstack()
    const wide = (element: Element | null): number => (element ? Math.ceil(element.getBoundingClientRect().width) : 0)
    const whole = parts.map(({ head: headTwin, twins }) => {
      const cells = twins.map(solid)
      const most = (kind: 'all' | 'state' | 'number'): number => Math.max(0, ...cells.map((cell) => cell[kind]))
      return { head: headWidth(headTwin, one), longest: Math.max(0, ...twins.map(wide)), hard: most('all'), state: most('state'), number: most('number') }
    })
    // Then all copies are set to the least width of words at once, and each says what becomes of its words there.
    const narrow = parts.map(({ twins }) => twins.slice(0, LOOKED_AT))
    for (const twin of narrow.flat()) twin.style.width = `${LEAST.words}px`
    let first = true
    return new Map<string, Measured>(
      parts.map(({ id, twins }, at) => {
        const { head, longest, hard, state, number } = whole[at]!
        const need = Math.max(head, longest)
        const kinds = new Set(narrow[at]!.map(holds))
        const stiff = kinds.has('stiff')
        const words = kinds.has('words') && !stiff ? (first ? LEAST.first : LEAST.words) : 0
        if (kinds.has('words') || stiff) first = false
        // No words that give: the pictures, boxes and bars of the cell stand whole too.
        const rest = words > 0 || stiff || (longest > CHIP_MAX && twins.some((twin) => twin.querySelector(CHIP) !== null)) ? 0 : longest
        return [id, { need, least: Math.min(need, Math.max(words, head, hard, rest)), stiff: stiff || high.has(id), head, state, number }] as const
      }),
    )
  } finally {
    bench.remove()
  }
}
