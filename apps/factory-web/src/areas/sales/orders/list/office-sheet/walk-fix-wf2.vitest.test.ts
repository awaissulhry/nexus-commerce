import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, catalogueFor, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { fixedDepartments } from '../../../../../lib/department/model'
import { departmentWordsFor } from '../../../../../lib/department/words'
import { SHEET_FILTERS, isSheetFilter, readSheet, sheetAnswerSchema } from './api'
import { COUNTS, CONFIRMED_ROW, DRAFT_ROW, PRODUCTION_ROW, SENT_ROW, readRow } from './fixtures'
import { addLinePageOf, filtersOf, orderKeyOf, sheetOrderOf } from './map'
import { CustomerCell, LIST_COLUMNS, LastChangeCell, OrderCell, PromisedCell, WhereCell, type ListContext, type ListRow } from './OfficeListView'
import { viewFromAddress } from './use-office-sheet'

/**
 * owb-of-wf2 — WALK FIX: Sales › Orders as the design (prototype office.js officeOrders, sheet.js; WALK.md W1–W5, COVERAGE O6). The
 * office door: the 8 tabs with a count each (also 0; All with the withdrawn while they are drawn), the Withdrawn chip, the views "Sheet | List" with the
 * List's plain table, the N row's one word, the dots and the "+", the bulk bar without "Delete the drafts".
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const PREFIX = '/w/demo'
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = read('./OfficeSheetPage.tsx')
const hook = read('./use-office-sheet.ts')

describe('W1 + W2 — the design’s 8 tabs, each with its count', () => {
  it('All · Drafts · Incoming · Confirmed · In production · Ready to ship · Shipped · Delivered; no Withdrawn tab, and an old ?life=withdrawn opens All', () => {
    expect([...SHEET_FILTERS]).toEqual(['all', 'drafts', 'incoming', 'confirmed', 'production', 'ready', 'shipped', 'delivered'])
    expect(isSheetFilter('withdrawn')).toBe(false)
    expect(filtersOf(COUNTS, t).map((tab) => `${tab.words} ${tab.count}`)).toEqual(['All 10', 'Drafts 0', 'Incoming 3', 'Confirmed 2', 'In production 7', 'Ready to ship 5', 'Shipped 1', 'Delivered 1'])
  })

  it('before the first read no tab shows a made-up 0; an older answer without counts reads as none', () => {
    expect(filtersOf(null, t).every((tab) => tab.count === undefined)).toBe(true)
    const answer = sheetAnswerSchema.parse({ rows: [], tiles: { incoming: 0, waitingForPrint: 0, inProduction: 0, problems: 0, late: 0, readyToShip: 0 }, nextCursor: null })
    expect(answer.counts).toBeNull()
  })

  it('the Withdrawn chip: under All only it asks for the withdrawn orders; the Sheet draws it before the autosave words, with its count', async () => {
    const asked: Array<Record<string, unknown>> = []
    const api = { get: async (_path: string, options: { query: Record<string, unknown> }) => (asked.push(options.query), { rows: [], tiles: {}, counts: null, nextCursor: null }) }
    await readSheet(api as never, { life: 'all', q: '', partyId: null, cursor: null, withdrawn: true })
    await readSheet(api as never, { life: 'drafts', q: '', partyId: null, cursor: null, withdrawn: true })
    await readSheet(api as never, { life: 'all', q: '', partyId: null, cursor: null })
    expect(asked.map((query) => query.withdrawn)).toEqual(['true', undefined, undefined])
    expect(page).toContain('toolbarAside={')
    expect(page).toMatch(/<FilterChip pressed=\{model\.withdrawnShown\} count=\{formatNumber\(model\.counts\.withdrawn, locale\)\}/)
    expect(page).toContain("t('office.withdrawn')")
    const part = read('../../../../../lib/orders-sheet/view/OrdersSheet.tsx')
    expect(part.indexOf('{props.toolbarAside')).toBeLessThan(part.indexOf('<SaveWords save={save} t={t} />'))
    // The address keeps the chip and the view; the List shows the withdrawn orders under All always (the design's List).
    expect(hook).toContain("if (next.withdrawn ?? chip) search.set('withdrawn', '1')")
    expect(hook).toContain("const withdrawn = view === 'list' || chip")
  })
})

describe('W3 — the views "Sheet | List" only; the List is the design’s plain table', () => {
  it('the switch offers Sheet and List (no Board, no By promise week); Sales › Orders mounts the office sheet page only', () => {
    expect(page).toContain("{ value: 'sheet', label: t('office.view.sheet'), icon: <Kanban size={14} aria-hidden /> }")
    expect(page).toContain("{ value: 'list', label: t('office.view.list'), icon: <List size={14} aria-hidden /> }")
    expect(page).not.toMatch(/layout\.board|layout\.week|value: 'board'|value: 'week'/)
    const route = read('../OrdersPage.tsx')
    expect(route).toContain('return <OfficeSheetPage />')
    expect(route).not.toMatch(/useOrdersSheet|OrdersListView|layoutFromAddress/)
    expect(viewFromAddress(new URLSearchParams('view=list'))).toBe('list')
    expect(viewFromAddress(new URLSearchParams('view=board'))).toBe('sheet')
    expect(viewFromAddress(null)).toBe('sheet')
  })

  it('the List’s columns in the design’s order: the picture, Order · Customer · Pieces · Where it is · Promised · Last change', () => {
    expect(LIST_COLUMNS.map((column) => (column.head ? t(column.head) : ''))).toEqual(['', 'Order', 'Customer', 'Pieces', 'Where it is', 'Promised', 'Last change'])
    expect(page).toContain('<OfficeListView rows={model.rows ?? []} orders={model.orders} filters={filters} filtersEnd={viewSwitch} bulk={actions.bulk}')
    const list = read('./OfficeListView.tsx')
    expect(list).toContain('<SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />')
    expect(list).toContain('<NexusGrid<ListRow>')
    expect(list).not.toMatch(/className="[^"]*\b(flex|grid|px-|py-|text-|bg-)/) // no Tailwind classes
  })

  describe('the List’s cells', () => {
    const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
    const context: ListContext = { t, locale: 'en', department: (no) => depts.get(no) ?? null, onOpen: () => undefined }
    const item = (row: ReturnType<typeof readRow>): ListRow => ({ key: orderKeyOf(row), order: sheetOrderOf(row, PREFIX, t), row })
    const draw = (cell: (params: never) => ReactElement | null, data: ListRow) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'order-life', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader: 'office' }, createElement(cell as never, { data, context } as never))))

    it('Order: its number (the door) over its subject; Customer: the name over the code', () => {
      const html = draw(OrderCell as never, item(CONFIRMED_ROW))
      expect(html).toContain('>SO-2026-0101</button>')
      expect(html.indexOf('SO-2026-0101')).toBeLessThan(html.indexOf('Team suits'))
      const customer = draw(CustomerCell as never, item(CONFIRMED_ROW))
      expect(customer.indexOf('Alpha Racing')).toBeLessThan(customer.indexOf('C-ALPHA'))
    })

    it('Where it is: the state, the problems, and the department bar under it; Promised: the day and Late', () => {
      const row = readRow({ ...PRODUCTION_ROW, daysLate: 2, departments: [{ no: 1, state: 'DONE' }, { no: 2, state: 'NOW' }, { no: 4, state: 'TO_COME' }] })
      const html = draw(WhereCell as never, item(row))
      expect(html).toContain('2 problems')
      expect(html).toContain('class="fw-osl-dept"><span class="fw-osh-dots" role="img"')
      expect(html.match(/<i class="fw-dept-tone-/g)).toHaveLength(3)
      expect(draw(PromisedCell as never, item(row))).toContain('2 days late')
      expect(draw(WhereCell as never, item(SENT_ROW))).not.toContain('fw-osl-dept')
    })

    it('Last change: the face and the name, then the time; the floor by its kind, never a worker’s name', () => {
      const office = draw(LastChangeCell as never, item(readRow({ lastChange: { at: '2026-11-16T15:20:00Z', by: { kind: 'OFFICE', name: 'Sam Sales' } } })))
      expect(office).toContain('>SS</span>')
      expect(office).toContain('Sam Sales')
      expect(office).toContain('16/11 16:20') // Europe/Rome
      const floor = draw(LastChangeCell as never, item(readRow({ lastChange: { at: '2026-11-16T15:20:00Z', by: { kind: 'FLOOR', name: null } } })))
      expect(floor).toContain('The floor')
      expect(floor).toContain('>?</span>')
      expect(draw(LastChangeCell as never, item(readRow({ lastChange: null })))).toContain('—')
    })

    // owr-s2-39b step 1 (look round 7 C-name; prototype office.js officeOrders list `custOf(o).name`): the customer's own change names it by
    // its SHORT name — the ONE rule (lib/order-cells/customer-name.ts) over the row's party — never the legal name the read carries.
    it('Last change of the customer itself: its short name (the trade name), the legal name only without one', () => {
      const party = { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' }
      const own = draw(LastChangeCell as never, item(readRow({ party, lastChange: { at: '2026-11-16T15:20:00Z', by: { kind: 'CUSTOMER', name: 'Alpha Racing S.r.l.' } } })))
      expect(own).toContain('Alpha Racing')
      expect(own).not.toContain('S.r.l.')
      const plain = draw(LastChangeCell as never, item(readRow({ party: { ...party, tradeName: null }, lastChange: { at: '2026-11-16T15:20:00Z', by: { kind: 'CUSTOMER', name: 'Alpha Racing S.r.l.' } } })))
      expect(plain).toContain('Alpha Racing S.r.l.')
    })
  })
})

describe('W5 — the department dots after the number, and the "+"', () => {
  it('an ORDER row passes its route’s departments (done · now · later); a request none (no strip, no chip)', () => {
    const order = sheetOrderOf(readRow({ departments: [{ no: 1, state: 'DONE' }, { no: 4, state: 'NOW' }, { no: 5, state: 'TO_COME' }] }), PREFIX, t)
    expect(order.departments).toEqual([{ no: 1, state: 'done' }, { no: 4, state: 'now' }, { no: 5, state: 'later' }])
    expect(sheetOrderOf(readRow({ departments: null }), PREFIX, t).departments).toEqual([])
    expect(sheetOrderOf(SENT_ROW, PREFIX, t).departments).toEqual([])
  })

  // owb-of-wf3 (moved pin): was "a draft to its own page" (its Overview, which only reads) — its Lines tab, where "Add a line" is.
  // owr-s2-addline (pin moved, the lead's Q2): + `&add=1` — the page opens its "Add a line" window (P sheet.js:127 → core.js:705).
  it('the "+" leads a draft to its Lines tab and a confirmed order to its Lines tab', () => {
    expect(addLinePageOf(PREFIX, DRAFT_ROW)).toBe('/w/demo/sales/orders/new?draft=req-draft&tab=lines&add=1')
    expect(addLinePageOf(PREFIX, CONFIRMED_ROW)).toBe('/w/demo/sales/orders/order-1?tab=lines&add=1')
    expect(hook).toContain('router.push(addLinePageOf(prefix, row))')
  })
})

describe('O6 — the office bulk bar is the design’s: Confirm · Give to the designer · Restrict on the floor · Export', () => {
  it('no "Delete the drafts" in the bar; ONE draft is still deleted through its P row’s bin (Delete this draft)', () => {
    const bar = [...hook.matchAll(/\{ id: '([a-zA-Z]+)', words: t\('office\.bulk\./g)].map((match) => match[1])
    // N15 (owner round 2026-12-17, Session 3; pin moved): + Mark as read · Mark as not read.
    expect(bar).toEqual(['confirm', 'designer', 'restrict', 'markRead', 'markUnread', 'export'])
    expect(hook).not.toContain('deleteDrafts')
    expect(hook).toContain("if (row.kind === 'REQUEST' && row.life === 'DRAFT' && row.may.deleteDraft) setShown({ kind: 'delete', rows: [row] })")
    const cells = read('../../../../../lib/orders-sheet/view/SheetCells.tsx')
    expect(cells).toContain("{order.life === 'DRAFT' && order.may.deleteDraft && (")
    expect(cells).toContain("onClick={() => ctx.onOpen(targetOf('deleteDraft', order.key))}")
    const words = JSON.parse(read('../../../../../../messages/en/orders-sheet.json')) as { office: { bulk: Record<string, string> } }
    expect(words.office.bulk['deleteDrafts']).toBeUndefined()
  })
})
