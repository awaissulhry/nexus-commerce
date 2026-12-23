import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../lib/i18n/provider'
import { fixedDepartments } from '../../../lib/department/model'
import { departmentWordsFor } from '../../../lib/department/words'
import { changeLogWordsFor } from '../../../lib/change-log/words'
import { order as sheetOrder } from '../../../lib/orders-sheet/fixtures'
import type { OrdersSheetOrder } from '../../../lib/orders-sheet/model'
import { LastNewsCell, OrderCell, PiecesCell, PORTAL_LIST_COLUMNS, PromisedCell, WhereCell, type PortalListFacts } from './view/PortalListView'

/**
 * owr-s2-15 (look round 2, Batch B — C-P2 the portal's Orders › List, S2-3 the page head; prototype portal.js portalOrders, portalApp,
 * v2.css `.ogrid`) — the List keeps the Sheet's card (tabs + Sheet · List on the right, the ONE bulk band), then the design's plain
 * table; no groups band, no search of its own, no column menus, no foot; the band says "Orders" + "+ New order" (no ⋯). Written, not run
 * (the Owner's rule: the lead runs them at the end).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const view = read('./view/PortalListView.tsx')
const page = read('./OrdersPage.tsx')
const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const words = createTranslator('en', messagesFor('en', ['portal-orders'])['portal-orders']!)
const log = changeLogWordsFor('en', 'outside')
const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
const NO_FACTS: PortalListFacts = { lastNews: null, late: false }

const context = (facts: PortalListFacts = NO_FACTS) => ({ t, words, log: { t: log.t, when: log.when }, locale: 'en' as const, department: (no: number) => depts.get(no) ?? null, factsOf: () => facts, lateWord: 'Late', onOpen: () => undefined })
const draw = (cell: (params: never) => ReactElement | null, order: OrdersSheetOrder, facts?: PortalListFacts) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'portal-orders', 'order-life', 'department', 'record-picture', 'change-log']) }, createElement(ReaderProvider, { reader: 'outside' }, createElement(cell as never, { data: { key: order.key, order }, context: context(facts) } as never))))

const YOURS = sheetOrder('o14', { number: 'Your order 14', subject: 'Race suits 2027', customer: null, pieces: 3, promised: '2026-12-18' })

describe('owr-s2-15 C-P2 — the List keeps the Sheet\'s card: tabs with Sheet · List at their right, the ONE bulk band, no band of groups', () => {
  it('the view draws the Sheet\'s tab row (with the switch) and the shared bulk band; no groups band, no list frame, no search of its own', () => {
    expect(view).toContain('<SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />')
    expect(view).toContain('<BulkBand selected={selected} bulk={props.bulk}')
    expect(view).not.toMatch(/GroupsBand|ListFrame|<Input|ListKeysInfo|PricesNote/)
    expect(view).toContain("rowSelection = useMemo(() => ({ mode: 'multiRow'") // the design's tick boxes
  })

  it('the design\'s columns in its order: the picture (no head) · Order · Pieces · Where it is · Promised · Last news, then what can be done; no column menus', () => {
    expect(PORTAL_LIST_COLUMNS).toEqual(['picture', 'order', 'pieces', 'where', 'promised', 'lastNews', 'acts'])
    expect(view).toContain("{ colId: 'picture', headerName: ''")
    expect(view).toContain('suppressHeaderMenuButton: true, suppressHeaderContextMenu: true')
    expect(view).not.toMatch(/seesPrices|priceNow|unitPrice|amount|currency|margin/) // the money grain: no price in the List, for anybody
  })

  it('the phone: the Sheet\'s cards with the tabs only (prototype q-portal.css:42 hides the switch under 720 px)', () => {
    const phone = view.slice(view.indexOf('<div className="fw-osh-phonecard">'), view.indexOf('<SheetCards'))
    expect(phone).toContain('<SheetFilterTabs filters={props.filters} />')
    expect(phone).not.toContain('filtersEnd')
  })

  it('the page draws the List with the Sheet\'s rows, tabs, band and slot; the old List (groups band, search) is not on the page', () => {
    expect(page).toMatch(/<PortalListView\n\s+orders=\{sheetOrders\}/)
    expect(page).toContain('filters={sheetTabs}')
    expect(page).toContain('bulk={sheetBulk}')
    expect(page).toContain("lateWord={ts('ordersSheet.waits.LATE')}")
    expect(page).not.toMatch(/<OrdersListView|GroupsBand|readUnreadWith|listedRows/)
    // the Last news and the Late flag come from the row read (the customer's own log, the LATE wait)
    expect(page).toContain("return { lastNews: row?.lastNews ?? null, late: row ? waitChipsOf(row.waits).some((chip) => chip.kind === 'LATE') : false, refused: row?.lifeNote?.kind === 'REFUSED' }")
  })

  it('the foot\'s "last change" (the Sheet): the newest line the customer reads of the rows read, not the time of the read', () => {
    expect(page).toContain('const lastChange = lastChangeOf(rows.map((row) => row.lastNews?.at))')
    expect(page).toContain('live={{ lastChange, flashKeys: [] }}')
    expect(page).not.toContain('lastChange: read?.asOf')
  })
})

describe('owr-s2-15 C-P2 — the List\'s cells as the design', () => {
  it('Order: "Your order 14" (the door, the link\'s colour, bold) over the subject — never the PO line, never an office series', () => {
    const html = draw(OrderCell as never, YOURS)
    expect(html).toContain('class="fw-osh-door fw-osh-number"')
    expect(html).toContain('>Your order 14</button>')
    expect(html.indexOf('Your order 14')).toBeLessThan(html.indexOf('Race suits 2027'))
    expect(html).not.toMatch(/Your PO|\b(SO|RQ|SH)-\d/)
  })

  it('Pieces: "3 pieces"; Promised: the day in plain words, "—" before the factory promised', () => {
    expect(draw(PiecesCell as never, YOURS)).toContain('3 pieces')
    expect(draw(PromisedCell as never, YOURS)).toContain('18/12/2026')
    expect(draw(PromisedCell as never, { ...YOURS, life: 'SENT' })).toContain('—')
    expect(draw(PromisedCell as never, { ...YOURS, promised: null })).toContain('—')
  })

  it('Where it is: ONE chip (one word, or the department now), Late beside it, the department bar under it', () => {
    const sent = draw(WhereCell as never, { ...YOURS, life: 'SENT', departments: [] })
    expect(sent).toContain('data-life="SENT"')
    expect(sent).not.toContain('Waits for approval') // never the chip's second part ("Sent · Waits for approval")
    const working = draw(WhereCell as never, { ...YOURS, life: 'IN_PRODUCTION', departments: [{ no: 2, state: 'done' }, { no: 3, state: 'now' }, { no: 5, state: 'later' }] }, { lastNews: null, late: true })
    expect(working).toContain('data-dept="3"')
    expect(working).toContain('Late')
    expect(working).toContain('class="fw-pol-dept"><span class="fw-osh-dots" role="img"')
    expect(working.indexOf('data-dept="3"')).toBeLessThan(working.indexOf('fw-pol-dept'))
  })

  it('Last news: what happened · when ("Confirmed · 19/11 14:20"); none yet: "—"', () => {
    const news = draw(LastNewsCell as never, YOURS, { lastNews: { action: 'CONFIRMED', at: '2026-11-19T13:20:00Z' }, late: false })
    expect(news).toMatch(/· 19\/11 \d{2}:20/)
    expect(draw(LastNewsCell as never, YOURS)).toContain('>—<')
  })

  it('the List\'s rules in DS tokens only: the 52 px picture, the two lines, the bar at most 190 px', () => {
    const css = read('./list.css')
    expect(css).toMatch(/\.fw-pol \.fw-rpic-cell \{\s*--fw-rpic-size: 52px;/)
    expect(css).toMatch(/\.fw-pol-dept \{[^}]*max-width: 190px;/)
    expect(css).toMatch(/\.fw-pol-sub \{[^}]*color: var\(--nds-text-2\);/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})
