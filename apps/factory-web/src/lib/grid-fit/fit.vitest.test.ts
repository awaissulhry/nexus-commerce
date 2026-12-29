import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fitBeside, fitWidths, mayGive, pageIsRight, type FitColumn } from './fit'

/** The columns of a list share the room of its card (Owner 2026-12-24: no text leaves its place). Every name is made up. */
const column = (id: string, asked: number, need: number, least = need, extra: Partial<FitColumn> = {}): FitColumn => ({ id, asked, need, least, fixed: false, ...extra })
const words = (id: string, asked: number, need: number) => column(id, asked, need, 96)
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
    for (const text of ['Demo Leather Works S.r.l.', 'Reported on 28/10/2026', '337 minutes of work', '12 pieces are late', 'DEMO-01 · Soft leather']) expect(mayGive(text), text).toBe(true)
    for (const text of ['337,8 / 2400 min', '1.250,5 / 12.000 pairs', '28/10/2026', '12.600,00 €', 'WO-DEMO-000102', 'REG-DEMO-2026-0008', 'Confirmed', '—', '']) expect(mayGive(text), text).toBe(false)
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
