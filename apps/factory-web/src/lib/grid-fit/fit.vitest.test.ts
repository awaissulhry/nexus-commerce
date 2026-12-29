import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cutsAState, evened, fitBeside, fitWidths, inCells, longestOf, mayGive, pageIsRight, type FitColumn, type Longest, type PageColumn } from './fit'

/** The columns of a list share the room of its card (Owner 2026-12-24: no text leaves its place). Every name is made up. */
const column = (id: string, asked: number, need: number, least = need, extra: Partial<FitColumn> = {}): FitColumn => ({ id, asked, need, least, fixed: false, ...extra })
const words = (id: string, asked: number, need: number) => column(id, asked, need, 96)
/** A column as its page writes it: what the page asks, what it needs, its longest state. */
const page = (id: string, width: number, need: number, state: number, extra: Partial<FitColumn & PageColumn> = {}): FitColumn & PageColumn => ({ id, asked: width, width, need, least: Math.min(need, 96), fixed: false, state, flex: 0, head: 0, ...extra })
const of = (columns: readonly FitColumn[], room: number) => {
  const { widths, fits } = fitWidths(columns, room)
  return { fits, widths: columns.map((each) => widths.get(each.id)!), all: columns.reduce((total, each) => total + widths.get(each.id)!, 0) }
}
/** Where the edge of the card falls: the width of the columns that are seen whole. */
const seenWhole = (columns: readonly FitColumn[], room: number): number => {
  const { widths } = of(columns, room)
  let used = 0
  for (const width of widths) if (used + width <= room) used += width
  else break
  return used
}

describe('the widths of a list', () => {
  it("the page's own widths stand when they have room and no head is cut in them: a rule of the page and the room alone", () => {
    const page = [
      { width: 200, flex: 1.4, head: 60 },
      { width: 130, flex: 1, head: 90 },
      { width: 160, flex: 0, head: 120 },
    ]
    expect(pageIsRight(page, 490)).toBe(true)
    expect(pageIsRight(page, 489)).toBe(false)
    expect(pageIsRight([], 400)).toBe(true)
    // A head that needs more than its column gets: 100 at 500, and 150 when the card is wide enough to share more.
    const head = [
      { width: 100, flex: 1, head: 150 },
      { width: 100, flex: 1, head: 50 },
      { width: 300, flex: 0, head: 100 },
    ]
    expect(pageIsRight(head, 500)).toBe(false)
    expect(pageIsRight(head, 600)).toBe(true)
    // A column that may not grow leaves its share to the others; one held at its least takes it from them.
    expect(pageIsRight([{ width: 80, flex: 1, most: 90, head: 60 }, { width: 80, flex: 1, head: 200 }], 290)).toBe(true)
    expect(pageIsRight([{ width: 200, flex: 1, head: 60 }, { width: 80, flex: 1, head: 120 }], 300)).toBe(false)
    // Shares that make less than 1 together leave room over: 0.6 of 265 is 159, and a head of 230 is cut in it.
    expect(pageIsRight([{ width: 100, flex: 0.6, head: 230 }], 265)).toBe(false)
    expect(pageIsRight([{ width: 100, flex: 0.6, head: 159 }], 265)).toBe(true)
    // One at its least and one at its most in the same round: the least is held first, then the others share what is left (300, 60, 140).
    const both = (head: number) => [{ width: 300, flex: 1, head: 60 }, { width: 50, flex: 1, most: 60, head: 50 }, { width: 50, flex: 1, head }]
    expect(pageIsRight(both(140), 500)).toBe(true)
    expect(pageIsRight(both(142), 500)).toBe(false)
  })

  it('a page may ask for more than its texts need: then every column is whole, and together they fill the card to the pixel', () => {
    const { fits, widths, all } = of([words('name', 300, 180), column('state', 200, 110), column('date', 200, 90)], 501)
    expect(fits).toBe(true)
    expect(all).toBe(501)
    expect(widths[0]).toBeGreaterThanOrEqual(180)
    expect(widths[1]).toBeGreaterThanOrEqual(110)
    expect(widths[2]).toBeGreaterThanOrEqual(90)
  })

  it('too little room: the longest texts give first and alone; a chip, a number, a date never', () => {
    const { fits, widths, all } = of([words('subject', 260, 340), words('customer', 200, 170), column('state', 130, 130), column('date', 100, 100)], 600)
    expect(fits).toBe(true)
    expect(all).toBe(600)
    expect(widths.slice(2)).toEqual([130, 100])
    // The shorter text is still whole.
    expect(widths[1]).toBe(170)
    expect(widths[0]).toBe(200)
  })

  it('the column that says what a row is about keeps what its page asks; the others give first', () => {
    const says = { ...words('request', 300, 680), says: true }
    const rest = [column('kind', 140, 180), column('asked by', 130, 110), words('rule', 170, 480), column('since', 180, 160)]
    // All have their least: 180 + 110 + 96 + 160 = 546. What is left goes to the sentence up to the 300 of its page, then both share.
    expect(of([rest[0]!, says, ...rest.slice(1)], 800).widths).toEqual([180, 254, 110, 96, 160])
    expect(of([rest[0]!, says, ...rest.slice(1)], 900).widths).toEqual([180, 300, 110, 150, 160])
    // Without the word it was cut as short as the rule.
    expect(of([rest[0]!, words('request', 300, 680), ...rest.slice(1)], 800).widths[1]).toBe(175)
    // The list scrolls: the sentence stands with its 300, and what has no room beside it is slid to.
    const { fits, widths } = of([rest[0]!, says, ...rest.slice(1)], 600)
    expect(fits).toBe(false)
    expect(widths[1]).toBeGreaterThanOrEqual(300)
    expect(seenWhole([rest[0]!, says, ...rest.slice(1)], 600)).toBe(600)
  })

  it("a page's own limit is for long texts: a state that needs more gets it", () => {
    const list = [words('name', 200, 400), column('valid until', 132, 159, 159, { most: 150, state: 159 }), words('note', 200, 400)]
    expect(of(list, 600).widths[1]).toBe(159)
    expect(of([list[0]!, column('place', 132, 300, 96, { most: 150 }), list[2]!], 700).widths[1]).toBeLessThanOrEqual(150)
    // "S:10 M:20 L:20 XL:10": numbers that never give, but the page says how much of them it shows.
    expect(of([list[0]!, column('pieces', 120, 211, 211, { most: 120 }), list[2]!], 600).widths[1]).toBe(120)
  })

  it('a column that nobody can size keeps its width, and none is wider than its page allows', () => {
    const { widths, all } = of([column('picture', 76, 60, 60, { fixed: true }), column('news', 64, 64, 64, { most: 64 }), words('name', 200, 150)], 700)
    expect(widths.slice(0, 2)).toEqual([76, 64])
    expect(all).toBe(700)
  })

  it('it scrolls only when even the least widths have no room, and the edge falls between two columns', () => {
    const many = [words('name', 220, 300), column('a', 150, 150), words('text', 200, 400), column('b', 150, 150), column('c', 180, 180), column('d', 120, 120)]
    const { fits, widths } = of(many, 560)
    expect(fits).toBe(false)
    // name, a, text and b have room at their least widths, and fill the card to its edge.
    expect(seenWhole(many, 560)).toBe(560)
    expect(widths.slice(0, 4).reduce((total, width) => total + width, 0)).toBe(560)
    // Beyond the edge each is whole.
    expect(widths.slice(4)).toEqual([180, 120])
    // At every width of a card: never a column cut in half at first sight, and never one under its least width.
    for (let room = 300; room < 1400; room += 7) {
      expect(seenWhole(many, room), String(room)).toBe(room)
      of(many, room).widths.forEach((width, at) => expect(width).toBeGreaterThanOrEqual(many[at]!.least))
    }
  })

  it('words may end in dots; a number, a date, a code and a short word may not', () => {
    for (const text of ['Demo Leather Works S.r.l.', 'Reported on 28/10/2026', '337 minutes of work', '12 pieces are late', 'DEMO-01 · Soft leather', 'Demo · € 90.50 for each pair']) expect(mayGive(text), text).toBe(true)
    for (const text of ['337,8 / 2400 min', '1.250,5 / 12.000 pairs', '28/10/2026', '12.600,00 €', 'CHF 128,450.75 · € 90.50', '128.450,75 CHF · 90,50 €', 'WO-DEMO-000102', 'REG-DEMO-2026-0008', 'Confirmed', '—', '']) expect(mayGive(text), text).toBe(false)
  })

  it('looks again when a list is put away and shown again', () => {
    const grid = readFileSync(new URL('./FitGrid.tsx', import.meta.url), 'utf8')
    // A look that is called off without clearing its mark is the last one ever: every column would keep the least width there is.
    expect(grid).toMatch(/cancelAnimationFrame\(frame\.current\)[^}]*frame\.current = 0/)
  })
  it('is the grid of every list of the office and the portal; the sheets that are typed in keep their own widths', () => {
    const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
    for (const path of ['list-frame/ListFrame.tsx', 'areas/sales/orders/list/office-sheet/OfficeListView.tsx', 'portal/customer/orders/view/PortalListView.tsx', 'portal/customer/book/view/CustomersGrid.tsx', 'portal/customer/book/view/PaymentsGrid.tsx', 'lib/returns-grid/view/ReturnsGridView.tsx'])
      expect(file(path), path).toContain('<FitGrid<')
    for (const path of ['lib/orders-sheet/view/OrdersSheet.tsx', 'lib/prices-sheet/view/PricesSheet.tsx']) expect(file(path), path).toContain('<NexusGrid<')
  })
})

describe("the page's widths stand in the card, but one cuts a state", () => {
  const all = (columns: readonly (FitColumn & PageColumn)[], room: number) => {
    const widths = evened(columns, room)
    return columns.map((each) => widths.get(each.id)!)
  }
  const total = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0)

  it('says so, from the page and the room alone; a state that may go on in a second line, and a column nobody can size, say nothing', () => {
    const list = [page('name', 300, 180, 0), page('state', 130, 167, 167)]
    expect(cutsAState(list, 430)).toBe(true)
    expect(cutsAState([list[0]!, page('state', 167, 167, 167)], 467)).toBe(false)
    expect(cutsAState([list[0]!, page('state', 130, 167, 0)], 430)).toBe(false)
    expect(cutsAState([list[0]!, page('state', 130, 167, 167, { fixed: true })], 430)).toBe(false)
    // A date is no state, and cut it says something false; a row of numbers that its page caps is as wide as the page wants it.
    expect(cutsAState([list[0]!, page('when', 130, 150, 0, { number: 150 })], 430)).toBe(true)
    expect(cutsAState([list[0]!, page('pieces', 120, 211, 0, { number: 211, most: 120 })], 420)).toBe(false)
    // It stretches: in a wide card it has its room, and nothing is to do.
    const stretch = [page('name', 300, 180, 0), page('state', 130, 167, 167, { flex: 1 })]
    expect([cutsAState(stretch, 440), cutsAState(stretch, 480)]).toEqual([true, false])
  })
  it('what stands empty in the others goes to the state, and no column loses what it needs', () => {
    // The kind lacks 134, the last four have 138 too much; the request, cut before, stays as wide as it was.
    const list = [page('kind', 140, 274, 274), page('request', 395, 689, 0), page('asked by', 132, 121, 90), page('size', 131, 79, 79), page('amount', 132, 74, 74), page('since', 180, 163, 163)]
    const widths = all(list, 1110)
    expect(widths.slice(0, 2)).toEqual([274, 395])
    list.slice(2).forEach((column, at) => expect(widths[at + 2]).toBeGreaterThanOrEqual(column.need))
    expect(total(widths)).toBe(1110)
  })
  it('too little is empty: the smallest want first; room beside the columns goes before anybody gives; a head keeps its room', () => {
    expect(all([page('a', 100, 120, 120), page('b', 100, 190, 190), page('c', 160, 110, 110)], 360)).toEqual([120, 130, 110])
    expect(all([page('a', 100, 130, 130), page('b', 200, 150, 150)], 400)).toEqual([130, 200])
    expect(all([page('a', 100, 180, 180), page('b', 200, 90, 90, { head: 150 })], 300)).toEqual([150, 150])
  })
  it('columns that stretch take what the others leave, as the page says, before anything is given away; together they stand to the edge', () => {
    const widths = all([page('name', 150, 120, 0, { flex: 2 }), page('state', 110, 150, 150), page('note', 200, 90, 0, { flex: 1 })], 701)
    expect([widths[1], total(widths)]).toEqual([150, 701])
    expect(widths[0]).toBeGreaterThan(355)
    expect(widths[2]).toBeGreaterThan(180)
  })
})

describe('a long list draws only the rows in view', () => {
  const list = (seen: { state: number; number: number }) => [page('state', 110, Math.max(100, seen.state), seen.state), page('name', 300, 200, 0)]
  const top = { state: 180, number: 0 }
  const below = { state: 90, number: 40 }
  const after = (...looks: { state: number; number: number }[]) => inCells(looks.reduce<Longest | undefined>((was, seen) => longestOf(was, seen, 20), undefined)!, 20)
  it('its first rows hold a long state: read again farther down, it keeps the same widths', () => {
    expect([after(top), after(top, below), after(below, top)]).toEqual([top, { state: 180, number: 40 }, { state: 180, number: 40 }])
    expect([cutsAState(list(after(top)), 410), cutsAState(list(after(top, below)), 410), cutsAState(list(below), 410)]).toEqual([true, true, false])
    expect(evened(list(after(top, below)), 410)).toEqual(evened(list(after(top)), 410))
    expect(inCells(longestOf(longestOf(undefined, top, 20), undefined, 20), 20)).toEqual(top)
  })
  it('its cells stand closer when it slides: the words are as long as before, in both directions', () => {
    const wide = longestOf(undefined, top, 20)
    expect(inCells(wide, 12)).toEqual({ state: 172, number: 0 })
    expect(longestOf(wide, { state: 172, number: 0 }, 12)).toEqual(wide)
    expect(inCells(longestOf(wide, { state: 82, number: 32 }, 12), 20)).toEqual({ state: 180, number: 40 })
  })
  it('measures again when the rows become compact or spacious: a compact head has one line', () => {
    const grid = readFileSync(new URL('./FitGrid.tsx', import.meta.url), 'utf8')
    expect(grid).toContain("attributeFilter: ['data-density']")
    expect(readFileSync(new URL('./measure.ts', import.meta.url), 'utf8')).toContain("getAttribute('data-density') === 'compact'")
    expect(readFileSync(new URL('../../../../../packages/ui/src/grid/NexusGrid.tsx', import.meta.url), 'utf8')).toContain('data-density={density}')
  })
  it('only other letters make it forget', () => {
    const grid = readFileSync(new URL('./FitGrid.tsx', import.meta.url), 'utf8')
    expect(grid.match(/longest\.current\.clear\(\)/g)).toHaveLength(1)
    expect(grid).toMatch(/fonts\?\.ready\.then\(\(\) => \{\s+longest\.current\.clear\(\)/)
  })
})

describe('a pinned column leaves next to nothing on a phone', () => {
  const column = (id: string, need: number) => ({ id, asked: 80, fixed: false, need, least: need })
  const three = [column('52', 58), column('54', 74), column('56', 86)]
  it('no column is wider than its words, so the first number stays in sight; the list slides', () => {
    const { widths, fits } = fitBeside(three, 256, 200)
    expect([widths.get('52'), fits]).toEqual([58, false])
    for (const { id, need } of three) expect(widths.get(id)).toBeGreaterThanOrEqual(need)
  })
  it('with room enough it is the usual fit', () => {
    expect(fitBeside(three, 500, 180, 20)).toEqual(fitWidths(three, 300))
  })
})
