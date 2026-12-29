import { isOneThing, isStrip, nameShare, shapeOf, stillCrowded, type Shape } from './small-tables'

/**
 * Gives every small table on the page its shape (./small-tables.ts), before the eye sees it: a table that a page has just written is measured in the
 * same turn, one whose box changed before the next picture. The shape stands in `data-fits` (./small-tables.css), nothing else of the page is touched:
 * no element is added, moved or taken away.
 */
const TABLES = 'table.nds-summary-table'
const SHAPE = 'data-fits'
const LABEL = 'data-fits-label'
const WHOLE = 'data-fits-whole'
/** Where the names stand on a card: beside the values (with their share of the line), or above them on a thin card. */
const NAMES = 'data-fits-names'
const PARTS = 'data-fits-parts'
const WRAP = 'data-fits-wrap'
const SHARE = '--fits-name'
/** The design system draws cards itself here, where the page asked for them. */
const PHONE = '(max-width: 760px)'
const TYPED = 'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="file"], [type="range"], [type="color"]), textarea'
/** As `max-width` of a field while it is measured (./small-tables.css): about 24 signs. */
const WIDE_FIELD = 180

const widthOf = (box: Element): number => box.getBoundingClientRect().width
const headsOf = (table: HTMLTableElement): HTMLTableCellElement[] => [...(table.tHead?.rows[0]?.cells ?? [])]
/** Its rows, not those of a table that stands in one of its cells. */
const rowsOf = (table: HTMLTableElement): HTMLTableRowElement[] => [...table.rows]
const cellsOf = (table: HTMLTableElement): HTMLTableCellElement[] => rowsOf(table).flatMap((row) => [...row.cells])
/**
 * In development React compares each attribute of a page the server has drawn, and complains about ours: a table waits until React has taken it over.
 * (In production it compares none, and the table need not wait.)
 */
const isReady = (table: HTMLTableElement): boolean => process.env.NODE_ENV === 'production' || Object.keys(table).some((key) => key.startsWith('__react'))
const isShown = (table: HTMLTableElement): boolean => table.isConnected && table.getClientRects().length > 0

/** The page draws it by its words and lets it be moved sideways in its place: all of it can be reached, and the page keeps its way. */
function isRolling(table: HTMLTableElement): boolean {
  const place = table.parentElement
  return place !== null && getComputedStyle(table).tableLayout === 'auto' && /auto|scroll/.test(getComputedStyle(place).overflowX) && place.scrollWidth > place.clientWidth + 1
}

/** A field that does not show what is in it. A long text in a wide field is read by moving in it, as in every form. */
const isCutField = (field: HTMLElement): boolean => field.clientWidth > 0 && (field.clientWidth < 24 || (field.tagName === 'INPUT' && field.clientWidth < WIDE_FIELD && field.scrollWidth > field.clientWidth + 1))
const hasCutField = (table: HTMLTableElement): boolean => [...table.querySelectorAll<HTMLElement>(TYPED)].some((field) => field.closest(TABLES) === table && isCutField(field))

/** Words that stand in a strip, or a field that is cut. */
function isCrowded(table: HTMLTableElement): boolean {
  if (hasCutField(table)) return true
  const range = document.createRange()
  for (const cell of cellsOf(table)) {
    if (cell.clientWidth >= 180) continue
    const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      if ((texts.currentNode.nodeValue ?? '').trim().length < 12 || texts.currentNode.parentElement?.closest(TABLES) !== table) continue
      range.selectNodeContents(texts.currentNode)
      const lines = [...range.getClientRects()].filter((line) => line.width > 1)
      if (isStrip({ width: Math.max(0, ...lines.map((line) => line.width)), lines: new Set(lines.map((line) => Math.round(line.top))).size, head: cell.tagName === 'TH' })) return true
    }
  }
  return false
}

/** Says which texts are one thing (a date, a code, a sum): they stay on one line wherever the table takes a shape of its own. */
function markWhole(table: HTMLTableElement): void {
  const texts = document.createTreeWalker(table, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const at = texts.currentNode.parentElement
    if (!at || at.childElementCount > 0 || at.closest(TABLES) !== table) continue
    const whole = isOneThing(at.textContent ?? '')
    if (whole !== at.hasAttribute(WHOLE)) at.toggleAttribute(WHOLE, whole)
  }
}

/** The design system's own card is a grid of a name and ONE value: a cell of more parts would put its second part under the names. */
function markParts(table: HTMLTableElement): void {
  for (const cell of cellsOf(table)) {
    const parts = cell.childNodes.length < 2 ? 0 : [...cell.childNodes].filter((part) => (part instanceof Element ? part.getClientRects().length > 0 && !/absolute|fixed/.test(getComputedStyle(part).position) : (part.nodeValue ?? '').trim() !== '')).length
    const marked = cell.hasAttribute(PARTS)
    if (parts > 1 ? !marked && getComputedStyle(cell).display === 'grid' : marked) cell.toggleAttribute(PARTS, parts > 1)
  }
}

/**
 * A page may keep a text on one line because its column was thin: on a card that text stands outside, or ends in dots. Such a cell goes on in a second
 * line. Every read first, then the marks.
 */
function letWrap(cards: readonly HTMLTableElement[]): void {
  const cells = cards.flatMap((table) => cellsOf(table).filter((cell) => cell.tagName === 'TD' && !cell.hasAttribute(WRAP)))
  const cut = cells.filter((cell) => {
    const edge = cell.getBoundingClientRect().right + 1
    return [...cell.querySelectorAll<HTMLElement>('*')].some((part) => part.getBoundingClientRect().right > edge || (part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0 && getComputedStyle(part).textOverflow === 'ellipsis'))
  })
  for (const cell of cut) cell.setAttribute(WRAP, '')
}

/** Tables with the same columns and the same room are one kind: they take the same shape, or a page looks like two. */
const kindOf = (table: HTMLTableElement): string => `${Math.round(widthOf(table.parentElement ?? table))}|${headsOf(table).map((head) => head.textContent ?? '').join('|')}`

/** What a part of a table is for a screen reader. */
const roleOf = (part: Element): string => (part.tagName === 'TR' ? 'row' : part.tagName === 'TH' ? 'columnheader' : part.tagName === 'TD' ? 'cell' : 'rowgroup')

/** A long word (an account's number, a code) that stands in two pieces in a room of this width. */
function hasBrokenWord(table: HTMLTableElement, room: number): boolean {
  const long = new RegExp(`[\\p{L}\\p{N}_]{${Math.max(5, Math.floor(room / 12))},}`, 'gu')
  const range = document.createRange()
  const texts = document.createTreeWalker(table, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode
    if (text.parentElement?.closest(TABLES) !== table || text.parentElement.closest('thead')) continue
    for (const word of (text.nodeValue ?? '').matchAll(long)) {
      range.setStart(text, word.index)
      range.setEnd(text, word.index + word[0].length)
      if (new Set([...range.getClientRects()].filter((line) => line.width > 1).map((line) => Math.round(line.top))).size > 1) return true
    }
  }
  return false
}

let pen: CanvasRenderingContext2D | null | undefined
/** How wide the longest word of the columns' names is, as a card writes it. */
function longestName(table: HTMLTableElement): number {
  const cell = table.tBodies[0]?.rows[0]?.cells[0]
  pen ??= document.createElement('canvas').getContext('2d')
  if (!cell || !pen) return 0
  const { fontFamily, fontSize } = getComputedStyle(cell, '::before')
  pen.font = `600 ${fontSize} ${fontFamily}`
  return Math.max(0, ...headsOf(table).flatMap((head) => (head.textContent ?? '').split(/\s+/)).map((word) => pen!.measureText(word).width))
}

function draw(table: HTMLTableElement, shape: Shape): void {
  if (table.hasAttribute(NAMES)) table.removeAttribute(NAMES)
  if (table.style.getPropertyValue(SHARE)) table.style.removeProperty(SHARE)
  for (const cell of cellsOf(table)) if (cell.hasAttribute(WRAP)) cell.removeAttribute(WRAP)
  if (shape === 'plain') table.removeAttribute(SHAPE)
  else table.setAttribute(SHAPE, shape)
  const parts = (): Element[] => [...[table.tHead, ...table.tBodies].filter((part) => part !== null), ...rowsOf(table), ...cellsOf(table)]
  if (shape === 'cards') {
    const names = headsOf(table).map((head) => (head.textContent ?? '').replace(/\s+/g, ' ').trim())
    for (const row of rowsOf(table).filter((row) => row.parentElement !== table.tHead))
      for (const [at, cell] of [...row.cells].entries()) if (cell.getAttribute(LABEL) !== (names[at] ?? '')) cell.setAttribute(LABEL, names[at] ?? '')
    // A browser may forget that blocks are a table: a screen reader keeps its rows and the names of its columns.
    table.setAttribute('role', 'table')
    for (const part of parts()) if (!part.hasAttribute('role')) part.setAttribute('role', roleOf(part))
  } else if (table.getAttribute('role') === 'table') {
    table.removeAttribute('role')
    for (const part of parts()) if (part.getAttribute('role') === roleOf(part)) part.removeAttribute('role')
  }
}

/** On a card a name has the room of its longest word; when that leaves too little for the values, the names stand above them. */
function drawNames(cards: readonly HTMLTableElement[], kindOfEach: ReadonlyMap<HTMLTableElement, string>): void {
  const lines = cards.map((table) => {
    const widths = [...(table.tBodies[0]?.rows[0]?.cells ?? [])].map(widthOf).filter((width) => width > 0)
    const line = widths.length > 0 ? Math.min(...widths) : 0
    return { table, line, share: nameShare(line, longestName(table)), columns: line > 0 && Math.max(...widths) > line + 1 }
  })
  // The head of a card is wider than its other cells: all names take the same room, so the values stand under each other.
  for (const { table, line, share, columns } of lines) if (share !== null && (share !== 40 || columns)) table.style.setProperty(SHARE, `${Math.round((line * share) / 100)}px`)
  const thin = new Set(lines.filter(({ table, line, share }) => share === null || hasCutField(table) || hasBrokenWord(table, line * (1 - share / 100))).map(({ table }) => kindOfEach.get(table)))
  for (const table of cards) if (thin.has(kindOfEach.get(table))) table.setAttribute(NAMES, 'above')
}

/** Measures these tables together (every change first, then every read, so the page is laid out a few times however many they are) and draws them. */
function fit(tables: readonly HTMLTableElement[]): void {
  const phone = window.matchMedia(PHONE).matches
  for (const table of tables) markWhole(table)
  // The page keeps its height meanwhile: a shorter one would move what the person is looking at. A new table stands plain already: nothing to lay out.
  const kept = tables.map((table) => [table.offsetHeight, table.style.height] as const)
  const hold = (table: HTMLTableElement, at: number): void => {
    if (kept[at]![0] > 0) table.style.height = `${kept[at]![0]}px`
  }
  tables.forEach((table, at) => {
    if (!table.hasAttribute(SHAPE) && !table.querySelector(`[${WRAP}]`)) return
    hold(table, at)
    draw(table, 'plain')
  })
  const kinds = new Map(tables.map((table) => [table, kindOf(table)]))
  // On a phone the design system has drawn cards already where the page asked for them: they stay, unless a number or a field is cut in them. What it
  // says of their cells it says of a table inside them too, without its columns' names: that one gets ours.
  const asked = phone ? tables.filter((table) => table.classList.contains('stack-phone')) : []
  for (const table of asked) markParts(table)
  const inside = phone ? tables.filter((table) => !asked.includes(table) && table.parentElement?.closest(`${TABLES}.stack-phone`)) : []
  const free = tables.filter((table) => !asked.includes(table) && !inside.includes(table))
  const tight = asked.filter((table) => {
    const cell = table.tBodies[0]?.rows[0]?.cells[0]
    return cell && (cell.hasAttribute(PARTS) || getComputedStyle(cell).display === 'grid') && (hasCutField(table) || hasBrokenWord(table, widthOf(cell) * 0.6))
  })
  // A page may have made its table wider than its place, to be moved sideways: the place counts.
  const plain = free.map((table) => ({ box: table.parentElement ? Math.min(widthOf(table), contentWidth(table.parentElement)) : widthOf(table), plain: headsOf(table).map(widthOf), crowded: isCrowded(table), rolls: isRolling(table) }))
  tables.forEach(hold)
  for (const table of free) table.setAttribute(SHAPE, 'measured')
  const least = free.map((table) => ({ total: widthOf(table), least: headsOf(table).map(widthOf) }))
  const shapes = free.map((_, at) => shapeOf({ ...plain[at]!, ...least[at]! }))
  free.forEach((table, at) => draw(table, shapes[at]!))
  const crowded = free.filter((table, at) => shapes[at] === 'words' && !plain[at]!.rolls && stillCrowded(headsOf(table).map(widthOf), least[at]!.least, isCrowded(table)))
  // Tables of one kind look the same.
  const asCards = new Set([...crowded, ...free.filter((_, at) => shapes[at] === 'cards')].map((table) => kinds.get(table)))
  const cards = [...tight, ...inside, ...free.filter((table) => asCards.has(kinds.get(table)))]
  for (const table of cards) draw(table, 'cards')
  if (cards.length > 0) drawNames(cards, kinds)
  letWrap([...cards, ...asked.filter((table) => !tight.includes(table))])
  tables.forEach((table, at) => {
    table.style.height = kept[at]![1]
    if (table.getAttribute('style') === '') table.removeAttribute('style')
  })
}

/** The table in which a hand types now, if any. */
function typedIn(): HTMLTableElement | null {
  const at = document.activeElement
  return at instanceof HTMLElement && (at.matches(TYPED) || at.isContentEditable) ? at.closest<HTMLTableElement>(TABLES) : null
}

/** Looks after every small table of the page until the answer is called. */
export function watchSmallTables(): () => void {
  const known = new Set<HTMLTableElement>()
  const due = new Set<HTMLTableElement>()
  /** They changed while a hand typed in them: looked at when the field is left. */
  const later = new Set<HTMLTableElement>()
  const widths = new WeakMap<Element, number>()
  let printing = false
  let frame = 0

  const boxes = new ResizeObserver((entries) => {
    if (printing) return
    let moved = false
    for (const { target, contentRect } of entries) {
      const before = widths.get(target)
      widths.set(target, contentRect.width)
      if (before !== undefined && Math.abs(before - contentRect.width) < 0.5) continue
      if (target instanceof HTMLTableElement && known.has(target)) {
        due.add(target)
        moved = true
      }
      for (const table of target.children) if (table instanceof HTMLTableElement && known.has(table)) {
        due.add(table)
        moved = true
      }
    }
    if (moved) look()
  })
  const observe = () => {
    frame = 0
    for (const table of known) {
      if (!table.isConnected) {
        known.delete(table)
        continue
      }
      boxes.observe(table)
      if (table.parentElement) boxes.observe(table.parentElement)
    }
  }

  const look = () => {
    if (printing) return
    const now = [...due].filter((table) => isShown(table) && isReady(table))
    const waiting = [...due].filter((table) => isShown(table) && !isReady(table))
    due.clear()
    if (waiting.length > 0)
      setTimeout(() => {
        for (const table of waiting) due.add(table)
        look()
      }, 100)
    if (now.length === 0) return
    // What this changes is no news of a box: the observer rests until the next picture.
    boxes.disconnect()
    // A table in a cell of another one takes the room that one leaves it: the outer first, then all that stand in it.
    // With each table its like: they change their shape together.
    const kinds = new Set(now.map(kindOf))
    let turn = [...known].filter((table) => isShown(table) && table !== typedIn() ? kinds.has(kindOf(table)) : now.includes(table))
    const seen = new Set<HTMLTableElement>()
    while (turn.length > 0) {
      const outer = turn.filter((table) => !turn.some((other) => other !== table && other.contains(table)))
      fit(outer)
      for (const table of outer) seen.add(table)
      turn = [...known].filter((table) => !seen.has(table) && isShown(table) && (turn.includes(table) || outer.some((other) => other.contains(table))))
    }
    for (const table of seen) {
      widths.set(table, contentWidth(table))
      if (table.parentElement) widths.set(table.parentElement, contentWidth(table.parentElement))
    }
    if (!frame) frame = requestAnimationFrame(observe)
  }

  const meet = (table: HTMLTableElement) => {
    if (known.has(table)) {
      if (table === typedIn()) later.add(table)
      else due.add(table)
      return
    }
    known.add(table)
    due.add(table)
    if (!frame) frame = requestAnimationFrame(observe)
  }
  const meetAll = (root: ParentNode) => {
    for (const table of root.querySelectorAll<HTMLTableElement>(TABLES)) meet(table)
  }

  const words = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      // A table in a cell changes the room its outer one needs.
      for (let table = (target instanceof Element ? target : target.parentElement)?.closest<HTMLTableElement>(TABLES); table; table = table.parentElement?.closest<HTMLTableElement>(TABLES)) meet(table)
      for (const node of addedNodes) if (node instanceof Element) {
        if (node.matches(TABLES)) meet(node as HTMLTableElement)
        if (node.firstElementChild) meetAll(node)
      }
    }
    if (due.size > 0) look()
  })

  const left = ({ target }: FocusEvent) => {
    // What was typed changes no word of the page, only what its field must show.
    const typed = target instanceof Element && target.matches(TYPED) ? target.closest<HTMLTableElement>(TABLES) : null
    if (typed && known.has(typed)) later.add(typed)
    if (later.size === 0) return
    setTimeout(() => {
      const at = typedIn()
      for (const table of later) if (table !== at) {
        later.delete(table)
        due.add(table)
      }
      look()
    })
  }
  const letters = () => {
    for (const table of known) due.add(table)
    look()
  }
  const print = () => {
    printing = true
  }
  const printed = () => {
    printing = false
    letters()
  }

  meetAll(document)
  look()
  words.observe(document.body, { childList: true, characterData: true, subtree: true })
  document.addEventListener('focusout', left)
  document.fonts?.addEventListener('loadingdone', letters)
  window.addEventListener('beforeprint', print)
  window.addEventListener('afterprint', printed)
  return () => {
    words.disconnect()
    boxes.disconnect()
    cancelAnimationFrame(frame)
    document.removeEventListener('focusout', left)
    document.fonts?.removeEventListener('loadingdone', letters)
    window.removeEventListener('beforeprint', print)
    window.removeEventListener('afterprint', printed)
    for (const table of known) if (table.isConnected) draw(table, 'plain')
  }
}

/** The width as the observer says it: without the box's own padding and border. */
function contentWidth(box: Element): number {
  const style = getComputedStyle(box)
  return widthOf(box) - [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((sum, part) => sum + (Number.parseFloat(part) || 0), 0)
}
