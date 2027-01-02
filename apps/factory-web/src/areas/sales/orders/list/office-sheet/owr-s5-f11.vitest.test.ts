import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { fixedDepartments } from '../../../../../lib/department/model'
import { departmentWordsFor } from '../../../../../lib/department/words'
import { line as partLine, order as partOrder } from '../../../../../lib/orders-sheet/fixtures'
import { targetOf } from '../../../../../lib/orders-sheet/rows'
import { ValueCell, type SheetContext } from '../../../../../lib/orders-sheet/view/SheetCells'
import { todayTilesOf } from '../../../../home/today/orders-now/model'
import { NO_NEWS, TILES as TILE_COUNTS, readLine, readRow } from './fixtures'
import { sheetLineSchema, type SheetRowRead } from './api'
import { LATE_ASK, PROBLEM_ASK, TILES, asksProblems, newsChipsOf, problemsOf, sheetOrderOf, termWithout, tilePressed, tileTermOf, tilesOf } from './map'
import { ORDER_SHEET_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales' // video fix PR-1 (O1)
import { dayPasses, readTerm, type DayAsk } from '@nexus/factory-domain/views/filters/spec' // video fix PR-1 (O1)

/**
 * owr-s5-f1011 PR W2 (plan-S2 F11 rows 40, 43, 44; plan-S5-s2f10f11.md; prototype sheet.js:15, :18, :105, office.js:24, :47) — the office
 * sheet's doors: a piece row says where ITS pieces are (PR S's `place`: the department of its basket furthest behind, the red "Problem"
 * only where the read sends it) and opens the order's Production; "n new" / "With the designer" open the order's chat in the ONE panel
 * (a Draft: its page); the "Problems" tile opens the Baskets board for a reader of work orders, on the sheet and on Today. Made-up data.
 */

const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const tIt = createTranslator('it', messagesFor('it', ['orders-sheet'])['orders-sheet']!)
const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
const noop = () => undefined
const ctx: SheetContext = { kind: 'office', withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: (no) => depts.get(no) ?? null, onToggle: noop, onOpen: noop, onNewOrder: noop }
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture', 'order-life']) }, createElement(ReaderProvider, { reader: 'office' }, element)))
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const PREFIX = '/w/demo'

describe('row 40 — a piece row says where its own pieces are, and opens the order’s Production', () => {
  const order = partOrder('ORDER:o-1', { life: 'IN_PRODUCTION', number: 'SO-2026-0101' })
  const where = (line: ReturnType<typeof partLine>) => draw(createElement(ValueCell, { data: { key: line.key, kind: 'C', order: { ...order, lines: [line] }, line, index: 0 }, context: ctx, sheetColumn: 'where' } as never))
  const dept = depts.get(3)!

  it('the read takes `place` (additive: absent or another shape reads as none); the door maps it as it came', () => {
    expect(sheetLineSchema.parse({ ...readLine(1), place: { departmentNo: 3, problem: true } }).place).toEqual({ departmentNo: 3, problem: true })
    expect(sheetLineSchema.parse({ ...readLine(1), place: null }).place).toBeNull()
    expect(sheetLineSchema.parse(readLine(1)).place).toBeUndefined()
    expect(sheetLineSchema.parse({ ...readLine(1), place: 'Sewing' }).place).toBeUndefined()
    const row = readRow({ life: 'IN_PRODUCTION', lines: [readLine(1, { place: { departmentNo: 3, problem: false } }), readLine(2, { place: null }), readLine(3)] })
    expect(sheetOrderOf(row, PREFIX, t).lines.map((line) => line.place)).toEqual([{ departmentNo: 3, problem: false }, null, undefined])
  })

  it('its department’s chip and, where the read says so, the red "Problem"; a door to Production with the order’s number', () => {
    const html = where(partLine(order.key, 1, { place: { departmentNo: 3, problem: true } }))
    expect(html).toContain(`data-dept="${dept.no}"`)
    expect(html).toContain('>Problem<')
    expect(html).toContain('aria-label="Open the production of SO-2026-0101"')
    expect(where(partLine(order.key, 1, { place: { departmentNo: 3, problem: false } }))).not.toContain('>Problem<')
    expect(targetOf('production', order.key)).toBe('production:ORDER:o-1')
  })

  it('no department (every basket Ready to ship): "Ready to ship"; no basket: "—"; absent: the order’s chip as before', () => {
    expect(where(partLine(order.key, 1, { place: { departmentNo: null, problem: false } }))).toContain('Ready to ship')
    const none = where(partLine(order.key, 1, { place: null }))
    expect(none).toContain('—')
    expect(none).not.toContain('<button')
    expect(where(partLine(order.key, 1))).toContain('aria-label="Open SO-2026-0101"')
  })

  it('the office opens the order’s Production tab (that page keeps its own wall)', () => {
    expect(read('./use-office-sheet.ts')).toContain("case 'production':\n          // owr-s5-f1011 (row 40; prototype sheet.js:105 door `order|<id>|production`): a piece's place opens the order's Production (its wall).\n          router.push(pageOf(prefix, row, 'production'))")
  })
})

describe('row 43 — "n new" and "With the designer" open the order’s chat', () => {
  const doorOf = (row: ReturnType<typeof readRow>, words: string) => newsChipsOf(row, PREFIX, t).find((chip) => chip.words === words)
  it('an ORDER and a Sent order: the chat window door and the chat hints; the chip words stay', () => {
    for (const row of [readRow({ news: { ...NO_NEWS, unread: 2, withDesigner: true } }), readRow({ kind: 'REQUEST', id: 'req-sent', life: 'SENT', number: 'RQ-0007', news: { ...NO_NEWS, unread: 1, withDesigner: true } })]) {
      const key = `${row.kind}:${row.id}`
      const fresh = doorOf(row, t('office.chip.new', { count: row.news.unread }))
      expect(fresh).toMatchObject({ door: { kind: 'window', target: `chat:${key}` }, hint: t('office.chip.newChatHint', { count: row.news.unread }) })
      expect(doorOf(row, 'With the designer')).toMatchObject({ door: { kind: 'window', target: `chat:${key}` }, hint: 'The designer works on the graphics: open the chat' })
    }
  })

  it('a Draft has no chat yet: the page door and the hints as before', () => {
    const draft = readRow({ kind: 'REQUEST', id: 'req-draft', life: 'DRAFT', number: null, news: { ...NO_NEWS, unread: 1, withDesigner: true } })
    expect(doorOf(draft, '1 new')).toMatchObject({ door: { kind: 'page', target: 'page:/w/demo/sales/orders/new?draft=req-draft' }, hint: 'A new message: open the order' })
    expect(doorOf(draft, 'With the designer')).toMatchObject({ door: { kind: 'page' }, hint: 'The designer works on the graphics' })
  })

  it('the office opens the ONE chat panel at the order (the design desk’s record), else — no panel — the order’s page', () => {
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain('const chatPanel = useChatPanel()')
    expect(hook).toContain("if (chatPanel && (row.kind === 'ORDER' || row.life === 'SENT')) chatPanel.open(deskChatOf(row, row.number ?? t('part.noNumber')))")
    expect(hook).toContain('else router.push(pageOf(prefix, row))')
  })
})

describe('the "Problems" tile opens the orders it counted (the sheet and Today)', () => {
  const picksOf = (seesWork: boolean) => {
    const picks: unknown[] = []
    for (const tile of tilesOf(TILE_COUNTS, t, (filter, bar) => picks.push(bar ? [filter, bar] : [filter]), seesWork)) tile.onPick()
    return picks
  }

  it('the sheet: All with `problem:yes` for who sees the work; anyone else (their number is 0) the tab, never a filter they are refused', () => {
    expect(picksOf(true)).toEqual([['incoming'], ['confirmed'], ['production'], ['all', PROBLEM_ASK], ['all', LATE_ASK], ['ready']])
    expect(picksOf(false)[3]).toEqual(['production'])
    expect(readTerm(ORDER_SHEET_FILTERS, tileTermOf('', PROBLEM_ASK), () => true).asks.get('problem')).toEqual({ kind: 'choice', values: ['yes'] })
    expect(read('./OfficeSheetPage.tsx')).toContain("tilesOf(model.tiles, t, actions.onFilter, session.permissions.includes('workorders.view'))")
  })

  it('a list of problems says them first on each row: a question of the work, or a basket the floor called about', () => {
    const base = readRow({ life: 'IN_PRODUCTION', lines: [readLine(1), readLine(2)] })
    const asked = { ...base, news: { ...base.news, problems: 1 } }
    const called = { ...base, news: { ...base.news, problems: 0 }, lines: base.lines.map((line, at) => ({ ...line, place: at === 0 ? { departmentNo: 2, problem: true } : null })) }
    for (const row of [asked, called]) {
      expect(problemsOf(row)).toBe(1)
      expect(newsChipsOf(row, PREFIX, t, undefined, true)[0]).toMatchObject({ tone: 'danger', words: '1 problem', door: { kind: 'page', target: `page:/w/demo/sales/orders/${row.id}?tab=production` } })
      expect(newsChipsOf(row, PREFIX, t).filter((chip) => chip.words === '1 problem')).toHaveLength(1)
    }
    expect([asksProblems('problem:yes'), asksProblems('customer:0190f0e2-6666-7000-8000-000000000001;problem:yes'), asksProblems(''), asksProblems('promised:late')]).toEqual([true, true, false, false])
    const problems = TILES.find((tile) => tile.id === 'problems')!
    expect([tilePressed(problems, 'all', 'problem:yes'), tilePressed(problems, 'all', ''), tilePressed(problems, 'all', 'promised:late')]).toEqual([true, false, false])
    expect(read('./use-office-sheet.ts')).toContain('asksProblems(')
  })

  it('Today: one problem opens itself, more of them their list', () => {
    const base = readRow({ life: 'IN_PRODUCTION', lines: [readLine(1), readLine(2)] })
    const row = { ...base, news: { ...base.news, problems: 1 } }
    const doorOf = (problems: number, rows: readonly SheetRowRead[], seesWork = true) => todayTilesOf({ ...TILE_COUNTS, problems }, PREFIX, seesWork, rows).find((tile) => tile.id === 'problems')!.href
    expect(doorOf(1, [base, row].map((entry, at) => (at === 0 ? { ...entry, news: { ...entry.news, problems: 0 } } : entry)))).toBe(`/w/demo/sales/orders/${row.id}?tab=production`)
    expect(doorOf(2, [row])).toBe('/w/demo/sales/orders?f=problem%3Ayes')
    // Not among the orders Today has read: the list finds it.
    expect(doorOf(1, [])).toBe('/w/demo/sales/orders?f=problem%3Ayes')
    expect(doorOf(1, [row], false)).toBe('/w/demo/sales/orders?life=production')
  })

  it('Today: the same doors', () => {
    expect(todayTilesOf(TILE_COUNTS, PREFIX, true).map((tile) => [tile.id, tile.href])).toEqual([
      ['incoming', '/w/demo/sales/orders?life=incoming'],
      ['waitingForPrint', '/w/demo/sales/orders?life=confirmed'],
      ['inProduction', '/w/demo/sales/orders?life=production'],
      ['problems', '/w/demo/sales/orders?f=problem%3Ayes'],
      ['late', '/w/demo/sales/orders?f=promised%3Alate'],
      ['readyToShip', '/w/demo/sales/orders?life=ready'],
    ])
    expect(todayTilesOf(TILE_COUNTS, PREFIX).find((tile) => tile.id === 'problems')!.href).toBe('/w/demo/sales/orders?life=production')
    expect(read('../../../../home/today/orders-now/OrdersNow.tsx')).toContain("todayTilesOf(first.status === 'ready' ? first.value.tiles : NOT_COUNTED, prefix, session.permissions.includes('workorders.view'), first.status === 'ready' ? first.value.rows : [])")
  })
})

// Video fix PR-1 (O1; the Owner's yes 2026-12-20): "Late" = every open order past its promise — All + the filter bar's promised:late.
describe('O1 — the "Late" tile opens the late orders (the sheet and Today), no longer "In production"', () => {
  it('Late is All with its own field of the bar, as Problems is', () => {
    expect(TILES.find((tile) => tile.id === 'late')).toEqual({ id: 'late', tone: 'danger', filter: 'all', bar: LATE_ASK })
    expect(TILES.filter((tile) => tile.bar).map((tile) => tile.id)).toEqual(['problems', 'late'])
    expect(tileTermOf('', LATE_ASK)).toBe('promised:late')
  })

  it('the term is the sheet list’s own Promised · Late: an open order whose promise is before today (the tile’s count, orders.ts lateWhere)', () => {
    const parsed = readTerm(ORDER_SHEET_FILTERS, tileTermOf('', LATE_ASK), () => true)
    expect([parsed.problems, parsed.refused, [...parsed.asks.entries()]]).toEqual([[], [], [['promised', { kind: 'day', words: ['late'], from: null, to: null }]]])
    // The one rule (views/filters/spec dayPasses, the API's dayWhere): before today, still open — not today itself, not a closed order.
    const ask = parsed.asks.get('promised') as DayAsk
    expect([dayPasses(ask, '2026-12-19', '2026-12-20'), dayPasses(ask, '2026-12-20', '2026-12-20'), dayPasses(ask, '2026-12-19', '2026-12-20', false)]).toEqual([true, false, false])
  })

  it('a press hands over the tab and the field; the sheet puts it beside the other fields of the bar', () => {
    const picked: Array<[string, unknown]> = []
    tilesOf(TILE_COUNTS, t, (filter, bar) => picked.push([filter, bar ?? null])).forEach((tile) => tile.onPick())
    expect(picked).toEqual([['incoming', null], ['confirmed', null], ['production', null], ['production', null], ['all', LATE_ASK], ['ready', null]])
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain('onFilter(filter: SheetFilter, bar?: TileAsk): void')
    expect(hook).toContain('go(bar ? { ...picked, f: tileTermOf(picked.f ?? address.f, bar) } : picked)')
  })

  it('Late is pressed while All shows with promised:late in the bar; the four tab tiles by their tab; Problems never', () => {
    const late = TILES.find((tile) => tile.id === 'late')!
    expect(tilePressed(late, 'all', 'promised:late')).toBe(true)
    expect(tilePressed(late, 'all', 'customer:0190f0e2-6666-7000-8000-000000000001;promised:late')).toBe(true)
    expect([tilePressed(late, 'all', ''), tilePressed(late, 'production', 'promised:late'), tilePressed(late, 'all', 'promised:late,today')]).toEqual([false, false, false])
    expect(TILES.map((tile) => tilePressed(tile, tile.filter, ''))).toEqual([true, true, true, false, false, true])
    expect(read('./OfficeSheetPage.tsx')).toContain('pressed: own ? tilePressed(own, model.filter, model.bar) : false')
    // Pressed once more it lets go: its own field goes out, every other filter stays; a tab gives way to All.
    expect(termWithout('customer:0190f0e2-6666-7000-8000-000000000001;promised:late', LATE_ASK)).toBe('customer:0190f0e2-6666-7000-8000-000000000001')
    expect(termWithout('promised:late', LATE_ASK)).toBe('')
    expect(read('./OfficeSheetPage.tsx')).toContain('onClick: on.pressed ? () => actions.onFilterOff(own?.bar) : tile.onPick')
  })

  it('Today’s Late tile opens the same address the sheet writes (`f`, URL-encoded as URLSearchParams writes it)', () => {
    expect(todayTilesOf(TILE_COUNTS, PREFIX).find((tile) => tile.id === 'late')).toMatchObject({ filter: 'all', href: '/w/demo/sales/orders?f=promised%3Alate' })
    expect(new URL('/w/demo/sales/orders?f=promised%3Alate', 'http://x').searchParams.get('f')).toBe('promised:late')
  })
})

describe('the words (en + it)', () => {
  it('say the new hints and the place in both languages', () => {
    expect([t('office.chip.newChatHint', { count: 1 }), t('office.chip.newChatHint', { count: 3 }), t('office.chip.withDesignerChatHint'), t('part.problem'), t('part.openProduction', { number: 'SO-1' })]).toEqual(['A new message: open the chat', '3 new messages: open the chat', 'The designer works on the graphics: open the chat', 'Problem', 'Open the production of SO-1'])
    expect([tIt('office.chip.newChatHint', { count: 1 }), tIt('office.chip.newChatHint', { count: 3 }), tIt('office.chip.withDesignerChatHint'), tIt('part.problem'), tIt('part.openProduction', { number: 'SO-1' })]).toEqual(['Un nuovo messaggio: apri la chat', '3 nuovi messaggi: apri la chat', 'Il designer lavora sulla grafica: apri la chat', 'Problema', 'Apri la produzione di SO-1'])
  })
})
