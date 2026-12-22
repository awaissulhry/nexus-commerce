import type { MenuItemDef } from '@nexus/ui/components'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, CATALOGUE, type Translate } from '../../../lib/i18n/messages'
import type { SheetCase, SheetRead } from '../../../lib/returns-grid'
import { OFFICE_READ } from '../../../lib/returns-grid/fixtures'
import { OPTIONAL_COLUMNS } from '../../../lib/returns-grid/model'
import type { RepairRow } from './api'
import { canFor, PEOPLE, PREFIX, REPAIR_COUNTS, REPAIR_ROWS, RETURN_COUNTS } from './demo/fixtures'
import { returnsCan } from './model'
import { addressOf, barMoved, caseItemsOf, casesCsv, countedUnder, hiddenAfter, hiddenFromStore, HOME, lateOf, movedTo, queryOf, returnsBar, repairCaseOf, repairNextOf, repairsIn, SHEET_VIEWS, shownRead, tilesOf, viewKeyOf, type SheetRepairs, type SheetView } from './sheet'

/** s4 (N28) — Sales › Returns on THE RETURNS SHEET: the list's rules (its address, the repairs, the tiles, a case's ⋯, the CSV). */

const wordsIn = (locale: 'en' | 'it'): Translate => {
  const t = createTranslator(locale, CATALOGUE[locale]['sales-returns'] ?? {})
  const depth = createTranslator(locale, CATALOGUE[locale]['sales-returns-depth'] ?? {})
  return (key, params) => (key.startsWith('depth:') ? depth(key.slice(6), params) : t(key, params))
}
const t = wordsIn('en')
const params = (query: string) => new URLSearchParams(query)
const open = (query: string, price = true) => addressOf(params(query), price)
const PARTY = '0190a1b2-0000-7000-8000-00000000000a'
const NAMES = new Map(PEOPLE.map((person) => [person.id, person.name]))
const asCase = (row: RepairRow) => repairCaseOf(row, { prefix: PREFIX, people: NAMES, t })

const SHIPPED: RepairRow = { ...REPAIR_ROWS[0]!, id: 'rep-shipped', number: 'REP-DEMO-0090', stage: 'SHIPPED', shippedAt: '2026-11-02T10:00:00.000Z' }
const REPAIRS: SheetRepairs = { open: REPAIR_ROWS.map(asCase), closed: [asCase(SHIPPED)], truncated: false }
const RETURNS = OFFICE_READ.cases.filter((item) => item.kind === 'RETURN')
const readWith = (repairs: SheetRepairs = REPAIRS): SheetRead => ({ ...OFFICE_READ, cases: [...RETURNS, ...repairsIn('OPEN', repairs)] })
const numbers = (read: SheetRead | null) => read?.cases.map((item) => item.number)

describe('the address: a tab, one view inside Open, the search, the filter bar', () => {
  it('every old ?view= link opens the right tab, and its view or its filter where it has one', () => {
    const was: Readonly<Record<string, { tab: string; view: SheetView | null; f?: string }>> = {
      open: { tab: 'OPEN', view: null },
      openReturns: { tab: 'OPEN', view: null, f: 'kind:RETURN' },
      openRepairs: { tab: 'OPEN', view: null, f: 'kind:REPAIR,ALTERATION' },
      toInspect: { tab: 'OPEN', view: 'toInspect' },
      closed: { tab: 'CLOSED', view: null },
      all: { tab: 'ALL', view: null },
      waiting: { tab: 'OPEN', view: null, f: 'status:AUTHORISED,AWAITING_GOODS' },
      inRepair: { tab: 'OPEN', view: null, f: 'status:IN_REPAIR' },
      replacement: { tab: 'OPEN', view: 'replacement' },
      late: { tab: 'OPEN', view: null, f: 'due:late' },
      arrivedLate: { tab: 'OPEN', view: 'arrivedLate' },
    }
    for (const [view, to] of Object.entries(was)) expect(open(`view=${view}&q=RMA`), view).toEqual({ f: '', ...to, q: 'RMA', party: null })
    expect(open('')).toEqual(HOME)
    expect(open('view=nonsense&tab=nonsense')).toEqual(HOME)
    expect(open('view=constructor')).toEqual(HOME)
  })

  it('an old view the bar says joins the bar beside what it asks already; who reads no repair opens "Open returns" as every open case', () => {
    expect(open('view=late&f=status:AUTHORISED').f).toBe('status:AUTHORISED;due:late')
    expect(open('view=waiting&f=status:RECEIVED').f).toBe('status:RECEIVED')
    expect(addressOf(params('view=openReturns'), true, false).f).toBe('')
    expect(addressOf(params('view=openRepairs'), true, false).f).toBe('kind:REPAIR,ALTERATION')
  })

  it('?tab= wins; a view is a part of Open; "Amounts differ" is nobody’s without the price right', () => {
    expect(open('tab=ASKED')).toMatchObject({ tab: 'ASKED', view: null })
    expect(open('tab=CLOSED&view=toInspect')).toMatchObject({ tab: 'CLOSED', view: null })
    expect(open('tab=WAITING').tab).toBe('OPEN') // the portal's own tab
    expect(open('tab=NOT_EQUAL').tab).toBe('NOT_EQUAL')
    expect(open('tab=NOT_EQUAL', false).tab).toBe('OPEN')
  })

  // B-TH-201 (SHEET-G11): Sales › Reports' drill opens one customer's returns and repairs by `?party=<id>`; N33: the bar's Customer.
  it('reads ?party= (an id only), and the customer page’s ?partyId=; the bar shows it as its Customer', () => {
    expect(open(`view=all&party=${PARTY}`)).toEqual({ tab: 'ALL', view: null, q: '', party: PARTY, f: '' })
    expect(open(`partyId=${PARTY.toUpperCase()}`).party).toBe(PARTY)
    expect(open('party=DEMO-C1').party).toBeNull()
    expect(returnsBar.term(open(`party=${PARTY}&f=status:RECEIVED`))).toBe(`status:RECEIVED;customer:${PARTY}`)
  })

  it('writes what it read, and leaves out what is usual', () => {
    expect(queryOf(HOME)).toBe('')
    expect(queryOf({ ...HOME, view: 'toInspect', q: ' x ' }, { new: 'return', gone: null })).toBe('?view=toInspect&q=x&new=return')
    expect(queryOf({ ...HOME, tab: 'ALL', party: PARTY })).toBe(`?tab=ALL&party=${PARTY}`)
    expect(queryOf({ ...HOME, f: 'due:late' })).toBe('?f=due%3Alate')
    for (const query of ['tab=ASKED', 'view=arrivedLate&q=abc', `tab=CLOSED&party=${PARTY}`, 'f=status:RECEIVED;owner:x']) expect(open(queryOf(open(query)).slice(1)), query).toEqual(open(query))
  })

  it('a press moves it: a view opens Open and takes the bar’s states, another tab drops the view, the search and the customer stay', () => {
    const here = { ...HOME, tab: 'CLOSED' as const, q: 'x', party: PARTY, f: 'status:CLOSED;due:today' }
    expect(movedTo(here, { view: 'toInspect' })).toEqual({ tab: 'OPEN', view: 'toInspect', q: 'x', party: PARTY, f: 'due:today' })
    expect(movedTo({ ...here, tab: 'OPEN', view: 'toInspect', f: '' }, { tab: 'ASKED' })).toEqual({ tab: 'ASKED', view: null, q: 'x', party: PARTY, f: '' })
    expect(movedTo({ ...HOME, view: 'toInspect' }, { q: 'y' })).toEqual({ ...HOME, view: 'toInspect', q: 'y' })
    expect(movedTo({ ...HOME, view: 'toInspect', party: PARTY }, { party: null })).toEqual({ ...HOME, view: 'toInspect' })
    expect(movedTo({ ...HOME, view: 'toInspect' }, { view: null })).toEqual(HOME)
  })

  it('N33: a tab drops the bar’s states only when it can show none of them', () => {
    const picked = { ...HOME, tab: 'ALL' as const, f: 'status:REQUESTED,CLOSED' }
    expect(movedTo(picked, { tab: 'ASKED' }).f).toBe('status:REQUESTED,CLOSED')
    expect(movedTo(picked, { tab: 'OPEN' }).f).toBe('status:REQUESTED,CLOSED')
    expect(movedTo({ ...picked, f: 'status:CLOSED,SHIPPED;owner:x' }, { tab: 'OPEN' }).f).toBe('owner:x')
    expect(movedTo({ ...picked, f: 'status:IN_REPAIR' }, { tab: 'NOT_EQUAL' }).f).toBe('status:IN_REPAIR')
  })

  it('N33: a state picked in the bar takes the view’s place, and looks in every case when the tab cannot show it', () => {
    expect(barMoved({ ...HOME, view: 'toInspect' }, 'status:RECEIVED')).toEqual({ ...HOME, f: 'status:RECEIVED' })
    expect(barMoved(HOME, 'status:CLOSED')).toEqual({ ...HOME, tab: 'ALL', f: 'status:CLOSED' })
    expect(barMoved({ ...HOME, tab: 'CLOSED' }, 'status:SHIPPED,REJECTED')).toEqual({ ...HOME, tab: 'CLOSED', f: 'status:SHIPPED,REJECTED' })
    expect(barMoved({ ...HOME, view: 'arrivedLate' }, 'owner:x')).toEqual({ ...HOME, view: 'arrivedLate', f: 'owner:x' })
    // One customer is `?party=` (Sales › Reports' links), two are the bar's own.
    expect(barMoved(HOME, `customer:${PARTY}`)).toEqual({ ...HOME, party: PARTY, f: '' })
    expect(barMoved({ ...HOME, party: PARTY }, `customer:${PARTY},x`)).toEqual({ ...HOME, party: null, f: `customer:${PARTY},x` })
    expect(barMoved({ ...HOME, party: PARTY, f: 'due:late' }, '')).toEqual(HOME)
  })

  it('N33: the tiles count under every field but the states; the notice’s link opens the late ones under the same filters', () => {
    const here = { ...HOME, tab: 'ALL' as const, party: PARTY, f: 'status:CLOSED;due:today;owner:x', q: 'abc' }
    expect(countedUnder(here)).toBe(`due:today;owner:x;customer:${PARTY}`)
    expect(lateOf(here)).toEqual({ ...HOME, party: PARTY, f: 'due:late;owner:x' })
  })

  it('every view has its words for the chip, in both languages', () => {
    for (const view of SHEET_VIEWS) for (const locale of LOCALES) expect(wordsIn(locale)(viewKeyOf(view)), `${view} (${locale})`).not.toContain('.')
  })
})

describe('the repairs: read-only lines of the sheet', () => {
  it('All shows every repair, Open the open ones, Closed the closed ones, the other tabs none', () => {
    expect(repairsIn('ALL', REPAIRS)).toHaveLength(REPAIR_ROWS.length + 1)
    expect(repairsIn('OPEN', REPAIRS)).toBe(REPAIRS.open)
    expect(repairsIn('CLOSED', REPAIRS).map((entry) => entry.number)).toEqual(['REP-DEMO-0090'])
    for (const tab of ['ASKED', 'NOT_EQUAL', 'WAITING'] as const) expect(repairsIn(tab, REPAIRS), tab).toEqual([])
  })

  it('is one line with no money, opens its own page, and holds every cell', () => {
    const item = asCase(REPAIR_ROWS[3]!)
    expect(item.opened).toBe(REPAIR_ROWS[3]!.createdAt)
    expect(item).toMatchObject({ key: `REPAIR:${REPAIR_ROWS[3]!.id}`, kind: 'REPAIR', readOnly: true, href: `${PREFIX}/sales/returns/repairs/${REPAIR_ROWS[3]!.id}`, status: { code: 'AWAITING_GOODS', tone: 'info' }, next: { words: { en: 'Wait for the garment.' }, yours: false }, owner: 'Alex Demo' })
    expect(item.lines).toHaveLength(1)
    expect(item.lines[0]).toMatchObject({ pieces: 1, received: 0, money: null, reason: { words: { en: 'Alteration: Shorten the legs by 3 cm (made-up).' } } })
    for (const held of [...Object.values(item.may), ...Object.values(item.lines[0]!.may)]) expect(held).toEqual({ en: 'This is a repair already.', it: 'This is a repair already.' })
  })

  it('its last change is the newest of its moments; a person not read has no name, never an id', () => {
    expect(asCase(SHIPPED).lastUpdate).toBe('2026-11-02T10:00:00.000Z')
    expect(repairCaseOf(REPAIR_ROWS[0]!, { prefix: PREFIX, people: new Map(), t }).owner).toBeNull()
  })

  it('says what it waits for, in both languages; nothing once it ended', () => {
    const workOrder = { id: 'w', number: 'WO-1', status: 'RELEASED' }
    const next = (over: Partial<RepairRow>) => repairNextOf({ ...REPAIR_ROWS[0]!, workOrder: null, ...over })
    const keys = [next({ stage: 'AWAITING_GOODS' }), next({ stage: 'RECEIVED' }), next({ stage: 'ESTIMATED' }), next({ stage: 'APPROVED' }), next({ stage: 'APPROVED', workOrder }), next({ stage: 'IN_REPAIR' }), next({ stage: 'REPAIRED', safety: 'NOT_CHECKED' }), next({ stage: 'REPAIRED', safety: 'FAILED' }), next({ stage: 'REPAIRED', safety: 'PASSED' })]
    expect(keys).toEqual(['next.AWAITING_GOODS', 'next.RECEIVED', 'next.ESTIMATED', 'next.APPROVED', 'next.START', 'next.IN_REPAIR', 'next.CHECK', 'next.FAILED', 'next.SEND'])
    for (const key of keys) for (const locale of LOCALES) expect(wordsIn(locale)(key!), `${key} (${locale})`).not.toBe(key)
    expect([next({ stage: 'SHIPPED' }), next({ stage: 'CANCELLED' })]).toEqual([null, null])
  })
})

describe('what the sheet shows', () => {
  const shown = (view: SheetView | null, over: Partial<Parameters<typeof shownRead>[1]> = {}) => shownRead(readWith(), { view, named: null, q: '', repairs: REPAIRS, ...over })

  it('the tabs count the repairs too; with no filter every case stays', () => {
    const read = shown(null)!
    const countOf = (tab: string) => read.tabs.find((entry) => entry.id === tab)!.count
    expect([countOf('ALL'), countOf('OPEN'), countOf('ASKED'), countOf('NOT_EQUAL'), countOf('CLOSED')]).toEqual([6 + 5, 5 + 4, 2, 1, 1 + 1])
    expect(read.cases).toHaveLength(RETURNS.length + 4)
  })

  it('the returns the server names: nothing under the chip before they are read, then only those', () => {
    for (const view of SHEET_VIEWS) {
      expect(shown(view)).toBeNull()
      expect(numbers(shown(view, { named: { ids: ['r35'], truncated: false } }))).toEqual(['R-2026-0035'])
    }
  })

  it('says it was cut when any read was, or a named return is not in the read — never because of the search', () => {
    expect(shown(null)!.truncated).toBe(false)
    expect(shown(null, { repairs: { ...REPAIRS, truncated: true } })!.truncated).toBe(true)
    const named = { ids: ['r35', 'elsewhere'], truncated: false }
    expect(shown('arrivedLate', { named })!.truncated).toBe(true)
    expect(shown('arrivedLate', { named, q: 'DRT' })!.truncated).toBe(false)
    expect(shown('arrivedLate', { named: { ids: ['r35'], truncated: true }, q: 'DRT' })!.truncated).toBe(true)
  })
})

describe('the five tiles', () => {
  const COUNTS = { returns: RETURN_COUNTS, repairs: REPAIR_COUNTS, arrivedLate: 3 }

  it('in order, with their counts: waiting counts the returns and the repairs, amounts the read’s', () => {
    expect(tilesOf(COUNTS, OFFICE_READ, HOME, true).map((tile) => [tile.key, tile.count])).toEqual([
      ['asked', RETURN_COUNTS.asked],
      ['waiting', RETURN_COUNTS.waiting + REPAIR_COUNTS.awaiting],
      ['toInspect', RETURN_COUNTS.toInspect],
      ['notEqual', 1],
      ['arrivedLate', 3],
    ])
    expect(tilesOf({ ...COUNTS, repairs: null }, OFFICE_READ, HOME, true)[1]!.count).toBe(RETURN_COUNTS.waiting)
  })

  it('a count not read is null ("—"), never 0', () => {
    expect(tilesOf({ returns: null, repairs: null, arrivedLate: null }, null, HOME, true).map((tile) => tile.count)).toEqual([null, null, null, null, null])
  })

  it('without the price right there is no "Amounts differ" tile at all', () => {
    expect(tilesOf(COUNTS, OFFICE_READ, HOME, false).map((tile) => tile.key)).toEqual(['asked', 'waiting', 'toInspect', 'arrivedLate'])
  })

  it('a press opens its tab, its view or its states; the pressed one goes back to every open case; the bar’s other fields stay', () => {
    const at = (key: string, address = HOME) => tilesOf(COUNTS, OFFICE_READ, address, true).find((tile) => tile.key === key)!
    expect(movedTo({ ...HOME, q: 'x' }, at('asked').to)).toEqual({ ...HOME, tab: 'ASKED', q: 'x' })
    expect(movedTo(HOME, at('notEqual').to)).toEqual({ ...HOME, tab: 'NOT_EQUAL' })
    for (const view of ['toInspect', 'arrivedLate'] as const) {
      const there = movedTo({ ...HOME, tab: 'ASKED', f: 'owner:x' }, at(view).to)
      expect(there).toEqual({ ...HOME, view, f: 'owner:x' })
      expect(at(view, there)).toMatchObject({ pressed: true })
      expect(movedTo(there, at(view, there).to)).toEqual({ ...HOME, f: 'owner:x' })
    }
    // Waiting for goods: the two states in the bar (a return authorised, a repair waiting for its garment).
    const waiting = movedTo({ ...HOME, tab: 'ASKED', view: null, f: 'status:CLOSED;owner:x' }, at('waiting', { ...HOME, tab: 'ASKED', f: 'status:CLOSED;owner:x' }).to)
    expect(waiting).toEqual({ ...HOME, f: 'status:AUTHORISED,AWAITING_GOODS;owner:x' })
    expect(at('waiting', waiting)).toMatchObject({ pressed: true })
    expect(at('waiting', { ...waiting, f: 'status:AUTHORISED' })).toMatchObject({ pressed: false })
    expect(movedTo(waiting, at('waiting', waiting).to)).toEqual({ ...HOME, f: 'owner:x' })
    expect(tilesOf(COUNTS, OFFICE_READ, HOME, true).some((tile) => tile.pressed)).toBe(false)
  })
})

describe('a case’s ⋯: a held act stays and says why', () => {
  const ALL = canFor('owner')
  const [asked, , authorised, received] = RETURNS as [SheetCase, SheetCase, SheetCase, SheetCase]
  const closed: SheetCase = { ...received, status: { ...received.status, code: 'CLOSED' } }
  const waiting = asCase(REPAIR_ROWS[3]!)
  const pressed: string[] = []
  const items = (item: SheetCase, can = ALL): Record<string, MenuItemDef> => Object.fromEntries(caseItemsOf(item, can, t, { onClose: (picked) => void pressed.push(`close ${picked.number}`), onCopy: (text) => void pressed.push(`copy ${text}`) }).map((entry) => [entry.id, entry]))
  const whyOf = (entry: MenuItemDef | undefined) => (entry?.disabled ? entry.description : null)

  it('in order, after Open', () => {
    expect(Object.values(items(asked)).map((entry) => entry.label)).toEqual(['Open in a new tab', 'Mark received', 'Make a repair', 'Close the return…', 'Copy number'])
    expect(items(asked).tab).toMatchObject({ href: asked.href, target: '_blank' })
  })

  it('Mark received: only while the goods are awaited, and with its own right for a return and for a repair', () => {
    expect(items(authorised).receive).toMatchObject({ href: `${authorised.href}?do=receive` })
    expect(items(waiting).receive).toMatchObject({ href: `${waiting.href}?do=receive` })
    expect(whyOf(items(asked).receive)).toBe('Not waiting for goods.')
    expect(whyOf(items(authorised, returnsCan(['sales.returns.view'])).receive)).toBe(t('held.right.receive'))
    expect(whyOf(items(waiting, returnsCan(['sales.returns.view', 'sales.returns.receive'])).receive)).toBe(t('held.right.repairsReceive'))
  })

  it('Make a repair: never from a repair, only with its right', () => {
    expect(items(received).repair).toMatchObject({ href: `${received.href}?tab=inspection`, description: t('row.makeRepairHint') })
    expect(whyOf(items(waiting).repair)).toBe('This is a repair already.')
    expect(whyOf(items(received, returnsCan(['sales.returns.view'])).repair)).toBe(t('held.right.repairsManage'))
  })

  it('Close the return: an open return, with its right; a repair ends on its own', () => {
    expect(whyOf(items(closed).close)).toBe('It is not open.')
    expect(whyOf(items(waiting).close)).toBe(t('held.repairsNoClose'))
    expect(whyOf(items(asked, returnsCan(['sales.returns.view'])).close)).toBe(t('held.right.manage'))
    items(asked).close!.onSelect!()
    items(waiting).copy!.onSelect!()
    expect(pressed).toEqual([`close ${asked.number}`, `copy ${waiting.number}`])
  })
})

describe('Export (CSV): one line per row', () => {
  const cases = [RETURNS[0]!, asCase(REPAIR_ROWS[0]!)]
  const csv = (price: boolean) => casesCsv(cases, price, t, 'en').trimEnd().split(/\r?\n/)

  it('with the price right: the currency and both amounts, in their plain form', () => {
    const [head, ...rows] = csv(true)
    expect(head).toBe('Case;Customer;Their ref.;Order;Item;Size;Pieces;Received;Reason;They want;Status;Decision;Owner;Currency;Brand amount;Factory amount')
    expect(rows).toHaveLength(RETURNS[0]!.lines.length + 1)
    expect(rows[0]).toMatch(/^R-2026-0041;Brand Alpha S\.r\.l\.;BA-RET-07;.*;EUR;480\.00;440\.00$/)
    expect(rows.at(-1)).toMatch(/^REP-DEMO-0001;Moto Demo Srl;.*;Demo touring jacket;52;1;1;.*;Received;;Alex Demo;;;$/)
  })

  it('without the price right: no amount and no column for one', () => {
    const [head, ...rows] = csv(false)
    expect(head!.split(';').at(-1)).toBe('Owner')
    expect(rows.join('\n')).not.toMatch(/480|440|EUR/)
  })

  it('a customer’s own words never become a formula', () => {
    const typed = { ...RETURNS[0]!, yourRef: '=HYPERLINK("x")' }
    expect(casesCsv([typed], false, t, 'en')).toContain("'=HYPERLINK")
  })
})

describe('the columns a person hid', () => {
  it('only columns that may be hidden, whatever the store holds', () => {
    expect([...hiddenFromStore(null)]).toEqual([])
    expect([...hiddenFromStore('not json')]).toEqual([])
    expect([...hiddenFromStore('{"a":1}')]).toEqual([])
    expect([...hiddenFromStore(JSON.stringify([OPTIONAL_COLUMNS[0], 'item', 7]))]).toEqual([OPTIONAL_COLUMNS[0]])
  })

  it('each change starts from the last one', () => {
    const [first, second] = OPTIONAL_COLUMNS as readonly [(typeof OPTIONAL_COLUMNS)[number], (typeof OPTIONAL_COLUMNS)[number]]
    const both = hiddenAfter(hiddenAfter(new Set(), first, false), second, false)
    expect([...both]).toEqual([first, second])
    expect([...hiddenAfter(both, first, true)]).toEqual([second])
  })
})
