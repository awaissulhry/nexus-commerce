import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONFIRMED_ROW, PRODUCTION_ROW, TILES, readRow } from '../../../sales/orders/list/office-sheet/fixtures'
import { BOARD_RIGHT, LAST_CHANGES, basketProblemsOf, basketsByDepartmentOf, doesOrderActs, lastChangeFaceOf, lastChangeOrderOf, lastChangePartOf, mailCardOf, needHrefOf, needKeyOf, needsOf, needsOfReader, needSubOf, numberedDeptOf, piecesByDepartmentOf, problemKindOf, readsBoard, readsTodayQueue, rowHrefOf, rowToneOf, sheetHrefOf, shortWhenOf, showsTodayList, todayTilesOf, whoseYesText } from './model'
import { TILE_LOOK } from '../../../sales/orders/list/office-sheet/tile-look'
import { fixedDepartments } from '../../../../lib/department/model'
import { departmentWordsFor } from '../../../../lib/department/words'
import { latestChangesSchema } from '../../../../lib/change-log/api'
import { actionKeyOf, whatWordKeyOf } from '../../../../lib/change-log/model' // owr-s2-29
import { ORDER_LOG_ACTIONS } from '@nexus/factory-domain/sales/order-log/faces' // owr-s2-29
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'

describe('owb-of4 step 2 — Today’s six tiles are the Orders sheet’s, each a door to the sheet’s filter', () => {
  it('each tile’s door = the sheet filter id (the same six as the sheet, the same counts)', () => {
    const tiles = todayTilesOf(TILES, '/w/demo')
    expect(tiles.map((tile) => [tile.id, tile.count, tile.href])).toEqual([
      ['incoming', 3, '/w/demo/sales/orders?life=incoming'],
      ['waitingForPrint', 2, '/w/demo/sales/orders?life=confirmed'],
      ['inProduction', 7, '/w/demo/sales/orders?life=production'],
      ['problems', 1, '/w/demo/sales/orders?life=production'],
      ['late', 4, '/w/demo/sales/orders?f=promised%3Alate'], // video fix PR-1 (O1): All + the bar's Promised · Late
      ['readyToShip', 5, '/w/demo/sales/orders?life=ready'],
    ])
    expect(sheetHrefOf('/w/demo', 'all')).toBe('/w/demo/sales/orders')
    expect(sheetHrefOf('/w/demo', 'production', 'promised:late')).toBe('/w/demo/sales/orders?life=production&f=promised%3Alate')
  })

  it('"The factory now": pieces of the orders in production by department (their stage); none in production → null, never a made-up number', () => {
    const rows = [PRODUCTION_ROW, readRow({ id: 'order-3', life: 'IN_PRODUCTION', where: { stage: 'SEWING', health: null, held: false }, pieces: 4 }), readRow({ id: 'order-4', life: 'IN_PRODUCTION', where: { stage: 'CUTTING', health: null, held: false }, pieces: 10 }), CONFIRMED_ROW]
    expect([...(piecesByDepartmentOf(rows) ?? new Map())]).toEqual([
      [4, PRODUCTION_ROW.pieces + 4],
      [2, 10],
    ])
    expect(piecesByDepartmentOf([CONFIRMED_ROW])).toBeNull()
  })

  // owr-s2-5 (O5 b, pin moved): "Last changes" is no longer the five orders changed last — it is ONE read of the 7 newest log lines.
  it('a row is a door to its page (a Draft or Sent order the office draft page)', () => {
    expect(rowHrefOf('/w/demo', { kind: 'REQUEST', id: 'r 1' })).toBe('/w/demo/sales/orders/new?draft=r%201')
    expect(rowHrefOf('/w/demo', { kind: 'ORDER', id: 'o1' })).toBe('/w/demo/sales/orders/o1')
  })

  it('Today is the prototype’s for every person with home.view; today’s list only by its deep links (owb-of-lm11, pin moved)', () => {
    const today = readFileSync(new URL('../Today.tsx', import.meta.url), 'utf8')
    expect(today).toContain("if (!session.permissions.includes('home.view') || showsTodayList(search)) return <TodayLists />")
    expect(today).toContain('return <OrdersNow />')
    // the orders' parts only for a reader of every order (the designer's orders.view.own has the Design desk)
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toContain("const orders = session.permissions.includes('orders.view')")
  })
})

describe('owb-of-lm1 — Today is the prototype’s (office.js officeToday): tiles, The factory now, Needs you, Last changes', () => {
  it('the six tiles carry the prototype’s icon tiles and tones (blue · violet · orange · red · red · emerald)', () => {
    expect(todayTilesOf(TILES, '/w/demo').map((tile) => TILE_LOOK[tile.id].tone)).toEqual(['blue', 'violet', 'orange', 'red', 'red', 'emerald'])
  })
  it('"Needs you": all to confirm, then to print, the problems, to ship, the labels — the read’s order inside', () => {
    const sent = readRow({ id: 's1', life: 'SENT', may: { confirm: true, deleteDraft: false, editLines: null } })
    const ready = readRow({ id: 'r1', life: 'READY_TO_SHIP' })
    const confirmed = readRow({ id: 'c1', life: 'CONFIRMED' })
    const trouble = readRow({ id: 'p1', life: 'IN_PRODUCTION', news: { ...PRODUCTION_ROW.news, problems: 2 } })
    const warehouse = readRow({ id: 'w1', life: 'AT_OUR_WAREHOUSE', news: { ...PRODUCTION_ROW.news, problems: 0, label: 'RECEIVED' } })
    expect(needsOf([ready, trouble, warehouse, confirmed, sent]).map((need) => `${need.kind}:${need.row?.id}`)).toEqual(['confirm:s1', 'print:c1', 'problem:p1', 'ship:r1', 'labelHere:w1'])
    expect(needsOf([readRow({ id: 'd1', life: 'DELIVERED' })])).toEqual([])
    // How it ships was chosen: every piece is on a shipment, and the warehouse has it.
    expect(needsOf([readRow({ id: 'r2', life: 'READY_TO_SHIP', news: { ...PRODUCTION_ROW.news, problems: 0, design: null, shipChosen: true } })])).toEqual([])
    // Somebody else must say yes first (credit, a price): never "Confirm the order", which its page does not offer.
    const kindsOf = (over: Partial<Parameters<typeof readRow>[0]>) => needsOf([readRow({ id: 's2', life: 'SENT', may: { confirm: false, deleteDraft: false, editLines: null }, ...over })]).map((need) => need.kind)
    const waits = { what: 'YES' as const, asked: true, changed: null, role: null, people: [] as string[] }
    // Not known for whom (a long list): to be looked at, never "somebody else".
    expect(kindsOf({})).toEqual(['yesUnknown'])
    expect(kindsOf({ waitsFor: { ...waits, asked: null } })).toEqual(['yesUnknown'])
    // It changed after the yes was asked: it waits for who manages the order.
    const changed = { by: 'Seed Anna', mine: false, takeBack: true }
    expect(kindsOf({ waitsFor: { ...waits, changed } })).toEqual(['yesAgain'])
    expect(kindsOf({ waitsFor: { ...waits, what: 'CREDIT', changed } })).toEqual(['creditAgain'])
    // The measures of a rider: in front for who reviews them, also beside another yes; for everyone else they wait for somebody.
    expect(kindsOf({ waitsFor: { ...waits, what: 'MEASUREMENTS' }, measuresToReview: true })).toEqual(['measures'])
    expect(kindsOf({ waitsFor: { ...waits }, measuresToReview: true })).toEqual(['waitsYes', 'measures'])
    for (const what of ['MEASUREMENTS', 'MORE_MEASURES'] as const) expect(kindsOf({ waitsFor: { ...waits, what } })).toEqual(['waitsYes'])
    // The production manager reviews and manages no order: the measures alone.
    const reviewer = needsOf([readRow({ id: 's2', life: 'SENT', may: { confirm: false, deleteDraft: false, editLines: null }, measuresToReview: true })])
    expect(needsOfReader(reviewer, ['orders.view', 'sales.mtm.review']).map((need) => need.kind)).toEqual(['measures'])
    const held = (asked: boolean) => readRow({ id: 's3', life: 'SENT', may: { confirm: false, deleteDraft: false, editLines: null }, waitsFor: { what: 'CREDIT', asked, changed: null, role: { key: 'finance', name: 'Finance' }, people: ['Seed Fiona', 'Seed Marco'] } })
    expect(needsOf([held(true)]).map((need) => need.kind)).toEqual(['waitsYes'])
    expect(whoseYesText(held(true), (role) => role.name)).toBe('Finance: Seed Fiona, Seed Marco')
    // Nobody asked for it yet: that is the reader's next act.
    expect(needsOf([held(false)]).map((need) => need.kind)).toEqual(['askYes'])
  })
  it('"Needs you" says that a design waits for the customer, or that they want another one, until the work is ready', () => {
    const design = (id: string, life: 'SENT' | 'CONFIRMED' | 'IN_PRODUCTION' | 'READY_TO_SHIP', word: 'WAITS' | 'APPROVED' | 'CHANGE' | null) => readRow({ id, life, may: { confirm: true, deleteDraft: false, editLines: null }, news: { ...PRODUCTION_ROW.news, problems: 0, design: word } })
    const kinds = (rows: Parameters<typeof needsOf>[0]) => needsOf(rows).map((need) => `${need.kind}:${need.row?.id}`)
    expect(kinds([design('w1', 'CONFIRMED', 'WAITS'), design('c1', 'IN_PRODUCTION', 'CHANGE'), design('s1', 'SENT', 'WAITS')])).toEqual(['confirm:s1', 'designChange:c1', 'print:w1', 'designWaits:w1', 'designWaits:s1'])
    expect(kinds([design('a1', 'IN_PRODUCTION', 'APPROVED'), design('n1', 'IN_PRODUCTION', null)])).toEqual([])
    expect(kinds([design('r1', 'READY_TO_SHIP', 'WAITS')])).toEqual(['ship:r1'])
    // Who does not manage orders does not read it.
    expect(needsOfReader(needsOf([design('w2', 'IN_PRODUCTION', 'WAITS')]), ['orders.view', 'shipping.manage'])).toEqual([])
  })
  it('"Needs you" holds a card only for who may do its act, by the real roles: nobody reads "Confirm the order" who may not confirm', () => {
    const all = needsOf([
      readRow({ id: 's1', life: 'SENT', may: { confirm: true, deleteDraft: false, editLines: null } }),
      readRow({ id: 'c1', life: 'CONFIRMED' }),
      readRow({ id: 'p1', life: 'IN_PRODUCTION', news: { ...PRODUCTION_ROW.news, problems: 1 } }),
      readRow({ id: 'r1', life: 'READY_TO_SHIP' }),
      readRow({ id: 'w1', life: 'AT_OUR_WAREHOUSE', news: { ...PRODUCTION_ROW.news, problems: 0, label: 'RECEIVED' } }),
      readRow({ id: 'w2', life: 'AT_OUR_WAREHOUSE', news: { ...PRODUCTION_ROW.news, problems: 0, label: 'WAITS' } }),
    ])
    const kindsOf = (permissions: readonly string[]) => needsOfReader(all, permissions).map((need) => need.kind)
    const role = (code: string): readonly string[] => templateOf(code)!.permissions
    expect(kindsOf(role('owner'))).toEqual(['confirm', 'print', 'problem', 'ship', 'labelHere', 'labelWaits'])
    expect(kindsOf(role('sales'))).toEqual(expect.arrayContaining(['confirm', 'print', 'problem', 'ship']))
    expect(kindsOf(role('warehouse'))).not.toContain('confirm')
    expect(kindsOf(role('warehouse'))).not.toContain('print')
    expect(kindsOf(role('warehouse'))).toEqual(expect.arrayContaining(['ship', 'labelHere']))
    // Each act alone, by its own right.
    expect(kindsOf(['orders.view', 'production.print.start'])).toEqual(['print'])
    expect(kindsOf(['orders.view', 'production.calls.answer'])).toEqual(['problem'])
    expect(kindsOf(['orders.view', 'shipping.plan'])).toEqual(['ship', 'labelWaits'])
    // Finance reads the orders and does none of these acts: its card holds what waits for it (today's queue), never "nothing needs you".
    expect(kindsOf(role('finance'))).toEqual([])
    expect([doesOrderActs(role('finance')), doesOrderActs(role('sales')), doesOrderActs(['orders.view'])]).toEqual([false, true, false])
  })
  it('"The factory now": every basket of the board by department', () => {
    const by = basketsByDepartmentOf([{ department: { number: 2 }, baskets: [{ bundleId: 'b1', salesOrderId: 'o1' }] }, { department: { number: 4 }, baskets: [] }])
    expect(by.get(2)).toEqual([{ bundleId: 'b1', salesOrderId: 'o1' }])
    expect(by.get(4)).toEqual([])
  })
  it('owb-of-lm11: today’s list opens only by ?open= / ?kind= / ?tile=; a row’s tone by its severity; My projects is off Today', () => {
    const at = (query: string) => showsTodayList(new URLSearchParams(query))
    expect([at(''), at('open=k1'), at('kind=QUOTE_APPROVAL'), at('tile=ALERT'), at('q=x')]).toEqual([false, true, true, true, false])
    expect([rowToneOf('HIGH'), rowToneOf('MEDIUM'), rowToneOf('LOW')]).toEqual(['red', 'yellow', 'slate'])
    const view = readFileSync(new URL('../view/TodayView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('MyProjects')
    expect(view).not.toContain('{top')
    const close = readFileSync(new URL('../../../../../tests/golden-flow/16-close.ts', import.meta.url), 'utf8')
    expect(close).toContain("page.getByRole('region', { name: 'Needs you' })")
  })
})

describe('owr-s2-5 step 1 — Today as the prototype (office.js:46, :51): a problem is ONE basket’s; Last changes = the 7 newest log lines', () => {
  const board = [
    { baskets: [{ bundleId: 'b1', code: 'B-0401', salesOrderId: 'order-1', customer: { name: 'Alpha Racing' }, flags: { problem: null } }] },
    {
      baskets: [
        { bundleId: 'b2', code: 'B-0405', salesOrderId: 'order-1', customer: { name: 'Alpha Racing' }, flags: { problem: { typeCode: 'MATERIAL' } } },
        { bundleId: 'b3', code: 'B-0406', salesOrderId: 'order-9', customer: { name: 'Beta Moto' }, flags: { problem: { typeCode: 'UNCLEAR' } } },
      ],
    },
    { baskets: [{ bundleId: 'b4', code: 'B-0407', salesOrderId: null, customer: null, flags: { problem: { typeCode: 'SOMETHING_NEW' } } }] },
  ]

  it('every basket of the board with an open problem, in the board’s order, its code and kind (the board read’s own facts)', () => {
    expect(basketProblemsOf(board)).toEqual([
      { bundleId: 'b2', code: 'B-0405', typeCode: 'MATERIAL', salesOrderId: 'order-1', customer: 'Alpha Racing' },
      { bundleId: 'b3', code: 'B-0406', typeCode: 'UNCLEAR', salesOrderId: 'order-9', customer: 'Beta Moto' },
      { bundleId: 'b4', code: 'B-0407', typeCode: 'SOMETHING_NEW', salesOrderId: null, customer: null },
    ])
    expect(['MATERIAL', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER', 'SOMETHING_NEW'].map(problemKindOf)).toEqual(['MATERIAL', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER', null])
  })

  it('with the board: one need per basket, after the prints and before the ships (pin moved: never "n problems on the floor" per order)', () => {
    const trouble = readRow({ id: 'order-1', number: 'SO-2026-0101', life: 'IN_PRODUCTION', news: { ...PRODUCTION_ROW.news, problems: 2 } })
    const ready = readRow({ id: 'r1', life: 'READY_TO_SHIP' })
    const confirmed = readRow({ id: 'c1', life: 'CONFIRMED' })
    const needs = needsOf([ready, trouble, confirmed], basketProblemsOf(board))
    expect(needs.map(needKeyOf)).toEqual(['print:ORDER:c1', 'problem:basket:b2', 'problem:basket:b3', 'problem:basket:b4', 'ship:ORDER:r1'])
    // the basket's order among the sheet's rows: its row (picture, number, customer); not among them: its order's page by id; none: the board
    expect(needs[1]).toMatchObject({ row: { id: 'order-1' }, basket: { code: 'B-0405' } })
    expect(needs.every((need) => need.problems === undefined)).toBe(true)
    expect(needHrefOf('/w/demo', needs[1]!)).toBe('/w/demo/sales/orders/order-1')
    expect(needHrefOf('/w/demo', needs[2]!)).toBe('/w/demo/sales/orders/order-9')
    expect(needHrefOf('/w/demo', needs[3]!)).toBe('/w/demo/production/baskets?f=mark%3APROBLEM')
    // The credit is checked again in a window, open on arrival; a yes that is asked again opens the order.
    expect(needHrefOf('/w/demo', { ...needs[1]!, kind: 'creditAgain' })).toBe('/w/demo/sales/orders/order-1?credit=again')
    expect(needHrefOf('/w/demo', { ...needs[1]!, kind: 'yesAgain' })).toBe('/w/demo/sales/orders/order-1')
    expect(needSubOf(needs[1]!, 'Draft')).toBe('SO-2026-0101 · Alpha Racing')
    expect(needSubOf(needs[2]!, 'Draft')).toBe('Beta Moto')
    expect(needSubOf(needs[3]!, 'Draft')).toBe('')
    // without the board (a reader who has none): today's count per order stays
    expect(needsOf([trouble]).map((need) => [need.kind, need.problems])).toEqual([['problem', 2]])
  })

  it('the words: "Problem on B-0405: Material missing" in en and it; a code Today does not word says "Problem on B-0407"', () => {
    const en = JSON.parse(readFileSync(new URL('../../../../../messages/en/today.json', import.meta.url), 'utf8')).orders
    const it_ = JSON.parse(readFileSync(new URL('../../../../../messages/it/today.json', import.meta.url), 'utf8')).orders
    expect(en.need.problemOn).toBe('Problem on {code}: {kind}')
    expect(en.problemKind).toEqual({ MATERIAL: 'Material missing', DAMAGED: 'Damaged piece', UNCLEAR: 'Design not clear', MACHINE: 'Machine problem', PAPER: 'Page lost or damaged' })
    expect(Object.keys(it_.problemKind).sort()).toEqual(Object.keys(en.problemKind).sort())
    expect([en.need.problemOnOnly, it_.need.problemOn, it_.need.problemOnOnly]).toEqual(['Problem on {code}', 'Problema su {code}: {kind}', 'Problema su {code}'])
  })

  it('Last changes: ONE read of 7 (GET /sales/orders/latest-changes), never the five order logs; the list is the prototype’s (letters · what · basket · from → to · who · order · time)', () => {
    expect(LAST_CHANGES).toBe(7)
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toContain('readLatestChanges(api, LAST_CHANGES, control.signal)')
    expect(part).not.toContain('readOrderLog')
    expect(part).not.toContain('OrderChangeLog')
    const list = readFileSync(new URL('./LastChanges.tsx', import.meta.url), 'utf8')
    expect(list).toContain('<PeoplePicture')
    expect(list).toContain('<FromTo')
    expect(list).toContain("{who} · {lastChangeOrderOf(row, noNumber)} · <time")
  })

  // owr-s2-29 (look round 3, S2-21; pin moved: the bold "what" was the action's words — "Floor restriction changed", "Cancelled", "Changed
  // on the floor" — and a change with no from → to drew "—"): the design's noun (office.js:51 `l.what`) and no "—" line.
  it('owr-s2-29: what = the design\'s noun ("Status · Draft → Sent", "Basket · Packing → Ready to ship"); no from → to: no line at all', () => {
    const list = readFileSync(new URL('./LastChanges.tsx', import.meta.url), 'utf8')
    expect(list).toContain('{words.t(whatWordKeyOf(row.action))}')
    expect(list).not.toContain('actionWordKeyOf')
    expect(list).toContain("{row.from || row.to ? <FromTo row={row}")
    expect(whatWordKeyOf('SENT')).toBe('what.SENT')
    expect(whatWordKeyOf('orders.changePromise')).toBe(`what.${actionKeyOf('orders.changePromise')}`)
    const en = JSON.parse(readFileSync(new URL('../../../../../messages/en/change-log.json', import.meta.url), 'utf8')) as { what: Record<string, string> }
    const it_ = JSON.parse(readFileSync(new URL('../../../../../messages/it/change-log.json', import.meta.url), 'utf8')) as { what: Record<string, string> }
    for (const key of ORDER_LOG_ACTIONS) {
      expect(en.what[key], `en ${key}`).toBeTruthy()
      expect(it_.what[key], `it ${key}`).toBeTruthy()
    }
    for (const key of ['SENT', 'CONFIRMED', 'CANCELLED', 'WITHDRAWN', 'SHIPPED', 'DELIVERED', 'AT_OUR_WAREHOUSE']) expect(en.what[key], key).toBe('Status')
    expect([en.what.CHANGED_ON_FLOOR, en.what.PROMISE_MOVED, en.what.RESTRICTION_CHANGED, en.what.LABEL_RECEIVED, en.what.DESIGNER_GIVEN]).toEqual(['Basket', 'Promised date', 'Who sees it on the floor', 'Shipping label', 'Design'])
    expect([it_.what.SENT, it_.what.CHANGED_ON_FLOOR]).toEqual(['Stato', 'Cesto'])
  })

  it('a row parses with its order; who is drawn from the face only — a department, never a worker’s name (the wall)', () => {
    const answer = latestChangesSchema.parse({
      rows: [
        { id: 'l1', at: '2026-11-26T06:40:00Z', who: { face: 'PERSON', name: 'Sam Example', departmentNo: null }, action: 'STATUS_CHANGED', icon: 'send', subject: { kind: 'ORDER', label: null }, from: { kind: 'LIFE', life: 'DRAFT' }, to: { kind: 'LIFE', life: 'SENT' }, reason: null, order: { kind: 'REQUEST', id: 'rq1', number: null } },
        { id: 'l2', at: '2026-11-26T05:25:00Z', who: { face: 'DEPARTMENT', name: 'Omar Example', departmentNo: 4 }, action: 'MOVED', icon: 'factory', subject: { kind: 'BASKET', label: 'B-0402' }, from: { kind: 'DEPT', no: 4 }, to: { kind: 'DEPT', no: 5 }, reason: null, order: { kind: 'ORDER', id: 'o1', number: 'SO-2026-0103' } },
      ],
    })
    const departments = fixedDepartments(departmentWordsFor('en'))
    const [person, floor] = answer.rows
    expect(lastChangeFaceOf(person!, departments)).toEqual({ kind: 'name', name: 'Sam Example' })
    const face = lastChangeFaceOf(floor!, departments)
    expect(face.kind).toBe('department')
    expect(JSON.stringify(face)).not.toContain('Omar')
    expect(lastChangeOrderOf(person!, 'Draft')).toBe('Draft')
    expect(lastChangeOrderOf(floor!, 'Draft')).toBe('SO-2026-0103')
    expect(lastChangeFaceOf({ who: { face: 'SYSTEM', name: null, departmentNo: null } }, departments)).toEqual({ kind: 'word', key: 'who.SYSTEM' })
  })

  it('the time as the prototype writes it: "26/11 07:40" (day/month, 24 hours, the site’s zone)', () => {
    expect(shortWhenOf('2026-11-26T06:40:00Z', 'en')).toBe('26/11 07:40')
    expect(shortWhenOf('2026-11-26T06:40:00Z', 'it')).toBe('26/11 07:40')
  })
})

describe('owr-s2-18 — look round 2 (S2-21): Needs you as the prototype, the department tiles numbered, an empty tile "—"', () => {
  it('who does the orders’ next acts: these first, then what only this person can solve — the whole queue is drawn for everyone else', () => {
    expect([readsTodayQueue(true), readsTodayQueue(false)]).toEqual([false, true])
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toContain('const acts = orders && doesOrderActs(session.permissions)')
    expect(part).toContain('const queued = readsTodayQueue(acts)')
    // the queue's read waits for a reader of no order; its rows and its "Show more" follow it
    expect(part).toMatch(/useEffect\(\(\) => \{\s*if \(!queued\) return\s*const control = new AbortController\(\)\s*fetchToday\(/)
    // … and beside the orders' acts, what only this person can solve (needs-all.vitest.test).
    expect(part).toContain("const asked = queued ? (queue.status === 'ready' ? queue.value : null) : mine.status === 'ready' ? mine.value : null")
    // Both lists stand in one row for each order (one-order.vitest.test).
    expect(part).toContain('items: asked?.items ?? [], ...(asked ? { first: asked.first } : {}), numbers: numbersOf(rows ?? []) }))')
    expect(part).toContain("{queued && queue.status === 'ready' && queue.value.cursor ? (")
    // ready and failed by what the reader reads: the sheet + the board, or the queue
    expect(part).toContain("const ready = (acts ? first.status !== 'loading' && board.status !== 'loading' && mine.status !== 'loading' : queue.status !== 'loading') && lacks !== null && toReady !== null")
    expect(part).toContain("const needsFailed = acts ? first.status === 'failed' || mine.status === 'failed' : queue.status === 'failed'")
    // pin moved: under Needs you no "The last changes could not be read now." line (Last changes says its own failure)
    expect(part).not.toContain("orders && first.status === 'failed' ? <p className=\"fw-onow-quiet\">{t('orders.changesFailed')}</p>")
  })

  it('"The factory now": a tile says "7 · Design" (office.js:49) — the number, then the short name; the long name stays the hint', () => {
    const departments = fixedDepartments(departmentWordsFor('en'))
    const design = departments.find((dept) => dept.no === 7)!
    const tile = numberedDeptOf(design, (no, name) => `${no} · ${name}`)
    expect(tile).toMatchObject({ no: 7, shortName: '7 · Design', name: design.name, tone: design.tone, icon: design.icon })
    expect(numberedDeptOf(departments[0]!, (no, name) => `${no} · ${name}`).shortName).toBe('1 · Pattern')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../../../messages/${locale}/today.json`, import.meta.url), 'utf8')).orders
      expect(words.deptTile, locale).toBe('{no} · {name}')
    }
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toContain("numberedDeptOf(dept, (no, name) => t('orders.deptTile', { no, name }))")
    expect(part).toContain('dept: numbered(departmentOfAnswer(column.department, locale)),')
    expect(part).toContain('({ dept: numbered(dept), count: strip.get(dept.no) ?? 0 })')
  })

  it('an empty tile says "—" (office.js:49), never "None here"; the tiles are the board’s columns (Design, Molding when a basket goes there)', () => {
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toMatch(/<span className="fw-onow-dash" aria-hidden>\s*—\s*<\/span>/)
    expect(part).toContain('const tiles = board.value.columns.map((column) => {')
    const css = readFileSync(new URL('./orders-now.css', import.meta.url), 'utf8')
    const rule = css.slice(css.indexOf('.fw-onow-dash {'), css.indexOf('}', css.indexOf('.fw-onow-dash {')))
    expect(rule).toContain('color: var(--nds-text-2);')
    expect(rule).toContain('font-size: var(--nds-font-size-sm);')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

// ---- owr-s2-32 step 2 (look S2-21; prototype office.js:51 "Basket B-0408" · "6 Packing → Ready to ship"): the server's read now names the
// basket on its order's floor row (subject label) and the move's departments (from → to); the part draws what it gets ----------------------
describe('owr-s2-32 step 2 — Last changes: the basket\'s number and from → to on a basket line', () => {
  it('the read\'s new row parses whole: "Basket" + its code, from a department to Ready to ship', () => {
    const answer = latestChangesSchema.parse({
      rows: [{ id: 'l3', at: '2026-11-30T09:00:00Z', who: { face: 'DEPARTMENT', name: null, departmentNo: 6 }, action: 'CHANGED_ON_FLOOR', icon: 'factory', subject: { kind: 'ORDER', label: 'B-0408' }, from: { kind: 'DEPT', no: 6 }, to: { kind: 'LIFE', life: 'READY_TO_SHIP' }, reason: null, order: { kind: 'ORDER', id: 'o1', number: 'SO-2026-0002' } }],
    })
    expect(answer.rows[0]).toMatchObject({ subject: { label: 'B-0408' }, from: { kind: 'DEPT', no: 6 }, to: { kind: 'LIFE', life: 'READY_TO_SHIP' } })
    expect(whatWordKeyOf('CHANGED_ON_FLOOR')).toBe('what.CHANGED_ON_FLOOR') // "Basket" / "Cesto", then the code
  })
  it('the part draws the label after the noun and the from → to chips whenever the row has them (no web rule of its own)', () => {
    const part = readFileSync(new URL('./LastChanges.tsx', import.meta.url), 'utf8')
    expect(part).toContain('{part ? <span className="fw-onow-logi-sub">{part}</span> : null}')
    expect(lastChangePartOf({ kind: 'ORDER', label: 'B-0408' }, 'Line')).toBe('B-0408')
    // A line is named by its number: "Pieces · Line 2 · 3 → 5", never a bare "2".
    expect(lastChangePartOf({ kind: 'LINE', label: '2' }, 'Line')).toBe('Line 2')
    expect(lastChangePartOf({ kind: 'ORDER', label: null }, 'Line')).toBeNull()
    expect(part).toContain('{row.from || row.to ? <FromTo row={row}')
  })
})

// L1 (the look of the next round 2026-12-18, row 0): Finance › Today asked GET /production/baskets/board without the right — a 403 in the
// console on every open, then the pieces from the sheet. The board is asked only by a person with its own right; anyone else gets the
// pieces at once, with no forbidden request.
describe('L1 row 0 — "The factory now" asks the Baskets board only with its right', () => {
  it('the right is the board page’s own (Production › Baskets board) and its read’s (the API’s workorders.view)', async () => {
    const { officeArea } = await import('../../../production/nav')
    const rows = (officeArea.area.sections ?? []).flatMap((section) => section.items)
    expect(rows.find((row) => row.id === 'production-baskets')?.permission).toBe(BOARD_RIGHT)
    const { WORKORDERS_VIEW } = await import('@nexus/factory-domain/production/work-orders/permissions')
    expect(BOARD_RIGHT).toBe(WORKORDERS_VIEW)
  })

  it('a person with it reads the board; Finance (orders, no work orders) and a person with no rights never do', () => {
    expect(readsBoard(['home.view', 'orders.view', 'workorders.view'])).toBe(true)
    expect(readsBoard(['home.view', 'orders.view', 'finance.view'])).toBe(false)
    expect(readsBoard([])).toBe(false)
  })

  it('the page asks the board only behind the right; without it the sheet’s pieces at once (the same fallback as a failed board)', () => {
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toContain('const boardRight = readsBoard(session.permissions)')
    expect(part.match(/readBoard\(api/g)).toHaveLength(1)
    expect(part).toMatch(/if \(boardRight\)\s*readBoard\(api, \{\}, control\.signal\)[^]*?\.catch\(\(\) => !control\.signal\.aborted && noBoard\(\)\)\s*else noBoard\(\)/)
    expect(part).toMatch(/const noBoard = \(\) => \{\s*setBoard\(\{ status: 'failed' \}\)\s*readSheet\(api, \{ life: 'production'/)
    expect(part).toContain('}, [api, orders, boardRight])')
  })
})

describe('the mailbox that lets no mail out', () => {
  it('is a card for who can repair it, and for nobody else; a pause, or no mailbox yet, is no alarm', () => {
    const mail = { because: 'STOPPED' as const, canConnect: true, href: '/w/SCA/admin/connections' }
    expect(mailCardOf(mail, true)).toEqual({ href: '/w/SCA/admin/connections?connect=1', silent: false })
    // Nobody answers there: seen too, with nothing to repair at once.
    expect(mailCardOf({ ...mail, because: 'NO_ANSWER' }, true)).toEqual({ href: '/w/SCA/admin/connections', silent: true })
    expect([mailCardOf(mail, false), mailCardOf({ ...mail, canConnect: false }, true), mailCardOf({ ...mail, because: 'NOT_CONNECTED' }, true), mailCardOf({ ...mail, because: 'PAUSED' }, true), mailCardOf(null, true)]).toEqual([null, null, null, null, null])
  })
})
