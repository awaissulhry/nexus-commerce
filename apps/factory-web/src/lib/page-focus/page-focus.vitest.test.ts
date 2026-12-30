import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { focusBack, isAnew, pressedNow } from './page-focus'

const FIELD = /^(INPUT|SELECT|TEXTAREA)$/
interface Look { name?: string; tag?: string; there?: boolean; off?: boolean; row?: string; col?: string; item?: string; card?: string }
const part = ({ name = '', tag = 'BUTTON', there = true, off = false, row, col, item, card }: Look, parent: HTMLElement | null = null) =>
  ({
    tagName: tag, isConnected: there, tabIndex: 0, textContent: name, parentElement: parent,
    getAttribute: () => null,
    matches: (asked: string) => (asked === ':disabled' ? off : FIELD.test(tag)),
    closest: (css: string) => {
      const line = { textContent: item, getAttribute: () => row, parentElement: card ? { closest: () => ({ textContent: card, parentElement: null }) } : null }
      if (css === '.ag-row') return row ? line : null
      if (css === '.ag-cell') return row ? { getAttribute: () => col } : null
      return css.startsWith('li,') && item ? line : null
    },
    getClientRects: () => [1],
  }) as unknown as HTMLElement
const place = (parts: () => HTMLElement[], there = true) =>
  ({ isConnected: there, parentElement: null, querySelectorAll: (asked: string) => parts().filter((one) => asked.startsWith('button') || FIELD.test(one.tagName)) }) as unknown as HTMLElement

/** A page whose parts can be changed after the press. */
const pageOf = (first: HTMLElement[]) => {
  let now = first
  return { page: place(() => now), draw: (next: HTMLElement[]) => void (now = next) }
}

describe('the focus stays on the page', () => {
  it('a button that is switched off while it saves has the focus again when it can be pressed', () => {
    let off = true
    const save = { ...part({ name: 'Made to measure' }), matches: (asked: string) => asked === ':disabled' && off } as unknown as HTMLElement
    const { page } = pageOf([save])
    const pressed = pressedNow(save, page)
    expect(focusBack(pressed, page, true)).toBeNull() // it waits
    off = false
    expect(focusBack(pressed, page, false)).toBe(save) // also when the answer took long
  })
  it('a line drawn anew behind its window: the new button of the same line, never the one of another', () => {
    const old = part({ name: 'Change limit · One' })
    const other = part({ name: 'Change limit · Two' })
    const { page, draw } = pageOf([old, other])
    const pressed = pressedNow(old, page)
    Object.assign(old, { isConnected: false })
    const anew = part({ name: 'Change limit · One' })
    draw([anew, other])
    expect(focusBack(pressed, page, false)).toBe(anew)
    draw([other])
    expect(focusBack(pressed, page, false)).toBeNull()
  })
  it('a window gave the focus back to the line drawn anew, and the list draws it once more', () => {
    const old = part({ name: 'Change limit · One' })
    const { page, draw } = pageOf([old])
    const pressed = pressedNow(old, page)
    const second = part({ name: 'Change limit · One' })
    expect(isAnew(pressed, second)).toBe(false) // the old one stands there still: the person went to another
    Object.assign(old, { isConnected: false })
    expect(isAnew(pressed, part({ name: 'Change limit · Two' }))).toBe(false)
    expect(isAnew(pressed, second)).toBe(true)
    draw([second])
    const again = pressedNow(second, page)
    Object.assign(second, { isConnected: false })
    const third = part({ name: 'Change limit · One' })
    draw([third])
    expect(focusBack(again, page, false)).toBe(third)
  })
  it('one card "Record A · Approve" goes and card B comes with its own "Approve": it does not get the focus', () => {
    for (const [a, b] of [
      [{ item: 'Record A 3 pieces Approve' }, { item: 'Record B 3 pieces Approve' }],
      // One heading for both, and what differs comes late.
      [{ item: 'On hold Basket A Approve' }, { item: 'On hold Basket B Approve' }],
      [{ item: `${'The same long beginning of a card. '.repeat(4)}A` }, { item: `${'The same long beginning of a card. '.repeat(4)}B` }],
      // The same line in two cards.
      [{ item: 'Basket 1 Approve', card: 'Order A Basket 1 Approve' }, { item: 'Basket 1 Approve', card: 'Order B Basket 1 Approve' }],
      // A list that only counts its rows.
      [{ row: '0', item: 'Record A Approve' }, { row: '0', item: 'Record B Approve' }],
    ] as const) {
      const first = part({ name: 'Approve', ...a })
      const { page, draw } = pageOf([first])
      const pressed = pressedNow(first, page)
      Object.assign(first, { isConnected: false })
      const [next, same] = [part({ name: 'Approve', ...b }), part({ name: 'Approve', ...a })]
      draw([next])
      expect(focusBack(pressed, page, false)).toBeNull()
      expect(isAnew(pressed, next)).toBe(false)
      draw([next, same])
      expect(focusBack(pressed, page, false)).toBe(same)
    }
    // Cards that are only boxes, the button some boxes deeper than the words: all that the first two boxes with more words say.
    const box = (words: string, around: HTMLElement | null = null) => ({ textContent: words, parentElement: around, isConnected: true, querySelectorAll: () => [] }) as unknown as HTMLElement
    const deep = (card: string, foot = 'Approve') => part({ name: 'Approve' }, box('Approve', box('Approve', box(foot, box('Approve' === foot ? card : `${card} ${foot}`)))))
    for (const foot of ['Approve', 'Cancel Approve']) {
      const first = deep(`${'The same long beginning. '.repeat(5)}Record A`, foot)
      const { page, draw } = pageOf([first])
      const pressed = pressedNow(first, page)
      Object.assign(first, { isConnected: false })
      draw([deep(`${'The same long beginning. '.repeat(5)}Record B`, foot)])
      expect(focusBack(pressed, page, false)).toBeNull()
      const same = deep(`${'The same long beginning. '.repeat(5)}Record A`, foot)
      draw([same])
      expect(focusBack(pressed, page, false)).toBe(same)
    }
  })
  it('who turned the wheel, pressed another key, or let half a minute pass is not taken back', () => {
    const code = readFileSync(join(import.meta.dirname, 'page-focus.ts'), 'utf8')
    expect(code).toMatch(/const wheel = \(\) => \{\s+if \(nowhere\(\)\) forget\(\)/)
    expect(code).toContain('if (!event.repeat) forget()')
    expect(code).toContain('if (Date.now() - lastKey > FORGET_MS) return forget()')
  })
  it('forty lines say "Remove" and one goes: the focus is on none of the others', () => {
    const lines = [part({ name: 'Remove' }), part({ name: 'Remove' })]
    const { page, draw } = pageOf(lines)
    const pressed = pressedNow(lines[0]!, page)
    Object.assign(lines[0]!, { isConnected: false })
    draw([lines[1]!])
    expect(focusBack(pressed, page, true)).toBeNull()
  })
  it('in a list the record and the column say which button it is, also when two of a row say the same', () => {
    const line = (row: string, col: string) => part({ name: 'Add Italian', row, col })
    const [old, last, other] = [line('st-1', 'lang-it'), line('st-1', 'actions'), line('st-2', 'lang-it')]
    const { page, draw } = pageOf([old, last, other])
    const pressed = pressedNow(old, page)
    // Taken out of its cell, it stands in no row any more.
    Object.assign(old, { isConnected: false, closest: () => null })
    const anew = line('st-1', 'lang-it')
    draw([line('st-1', 'actions'), other, anew])
    expect(focusBack(pressed, page, false)).toBe(anew)
    draw([line('st-1', 'actions'), other])
    expect(focusBack(pressed, page, false)).toBeNull()
    // A list that only counts its rows: row 1 is another record once one is taken out.
    const counted = [part({ name: 'Remove', row: '0', col: 'x' }), part({ name: 'Remove', row: '1', col: 'x' })]
    expect(pressedNow(counted[0]!, pageOf(counted).page).only).toBe(false)
  })
  it('a button that becomes a field gives the focus to the field', () => {
    const add = part({ name: 'Add a customer' })
    const { page, draw } = pageOf([add])
    const pressed = pressedNow(add, page)
    Object.assign(add, { isConnected: false })
    const field = part({ name: 'Add a customer', tag: 'SELECT' })
    draw([field])
    expect(focusBack(pressed, page, true)).toBe(field)
  })
  it('"Edit" goes and fields stand where it was: the first new one, only right after the press, and never one that stood there', () => {
    const search = part({ name: 'Search', tag: 'INPUT' })
    const name = part({ name: 'Name', tag: 'INPUT' })
    let card: HTMLElement[] = []
    const around = place(() => card)
    const edit = part({ name: 'Edit' }, around)
    card = [edit]
    const { page, draw } = pageOf([search, edit])
    const pressed = pressedNow(edit, page)
    Object.assign(edit, { isConnected: false })
    card = [part({ name: 'Cancel' }), name]
    draw([search, ...card])
    expect(focusBack(pressed, page, true)).toBe(name)
    expect(focusBack(pressed, page, false)).toBeNull()
    // The fields came in another card of the page.
    card = [search]
    expect(focusBack(pressed, page, true)).toBe(name)
    draw([search])
    expect(focusBack(pressed, page, true)).toBeNull()
  })
  it('the office and the portal have it on every page, and the heads of a grid show the ring', () => {
    const src = join(import.meta.dirname, '../..')
    for (const shell of ['shell/office/OfficeShell.tsx', 'portal/shell/PortalShell.tsx']) expect(readFileSync(join(src, shell), 'utf8')).toContain('  usePageFocusStays()\n')
    expect(readFileSync(join(src, 'shell/grid-edges.css'), 'utf8')).toContain(':is(.ag-header-cell, .ag-header-group-cell):focus-visible {\n  outline: 2px solid')
  })
})
