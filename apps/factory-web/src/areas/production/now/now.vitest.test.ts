import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { tabsFor } from '../_shared/view/ProductionTabs'
import { CUTTING } from '../baskets/fixtures'
import { nearDayOf } from '../baskets/model'
import type { Now, NowRow } from './api'
import { nowSchema } from './api'
import { basket, CALL_ROW, designScreen, HELD_ROW, LATE_ROW, now, PACKING, PART_ROW, QUALITY, READY_ROW, row, SITE, START_ROW, STITCHING } from './fixtures'
import { actFor, answersTo, cutOf, departmentsOf, dueWords, editsOf, firstPane, firstTicks, groupsOf, nextOpen, NO_ROUTE_CHANGE, NOW_NAMESPACES, nowRights, openRowOf, panesFor, peopleFor, placesFor, pressLine, routeLines, rowsShown, SHOW_ALL, sinceOf, teamsFor, workOf } from './model'
import { NowView, type NowModel } from './view/NowView'
import { askWords } from './view/words'

/** Production › Now: the page's rules, and what each person sees on it. Made-up data only (./fixtures.ts). */

const rightsOf = (key: string) => nowRights(ROLE_TEMPLATES.find((role) => role.key === key)!.permissions)
const manager = rightsOf('production_manager')
const sales = rightsOf('sales')
const NEVER = (): void => undefined
const actions = new Proxy({}, { get: () => NEVER }) as never

function draw(answer: Now, extra: Partial<NowModel> = {}, locale: 'en' | 'it' = 'en'): string {
  const open = extra.row === undefined ? openRowOf(answer.rows, null) : extra.row
  const model: NowModel = {
    prefix: '/w/SA',
    now: answer,
    departments: departmentsOf(answer, locale),
    problem: null,
    show: SHOW_ALL,
    rows: answer.rows,
    row: open,
    side: false,
    ticks: open ? firstTicks(open) : [],
    pane: open ? firstPane(open, extra.rights ?? manager) : null,
    route: NO_ROUTE_CHANGE,
    hold: { whole: false, reason: null, note: '' },
    askText: '',
    busy: false,
    said: null,
    restStops: [],
    rights: manager,
    siteId: SITE,
    canBuy: true,
    canChat: true,
    read: new Date(answer.asOf),
    ...extra,
  }
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NOW_NAMESPACES) }, createElement(NowView, { model, actions })))
}

describe('the one piece that is made first', () => {
  const first = (step: 'WAITS' | 'YES' | 'CHANGE', note: string | null = null) =>
    row('0120', { reason: step === 'YES' ? 'FIRST_YES' : step === 'CHANGE' ? 'FIRST_CHANGE' : 'FIRST_WAITS', act: step === 'YES' ? 'REST' : 'FIRST', group: 'DO', filters: [], firsts: [{ id: 'piece-1', version: 2, step, note, other: null, ask: null, lost: false, label: 'Race suit · Black', size: '50' }] })

  it('made: Sales writes the answer with one press; the production manager asks Sales, never answers for the customer', () => {
    expect(actFor(first('WAITS'), sales)).toBe('FIRST')
    expect(actFor(first('WAITS'), manager)).toBe('ASK_SALES')
    const [bySales, byManager] = [draw(now([first('WAITS')]), { rights: sales }), draw(now([first('WAITS')]))]
    expect(bySales).toContain('The customer says yes')
    expect(bySales).toContain('They want a change…')
    expect(byManager).not.toContain('The customer says yes')
    expect(byManager).toContain('Ask Sales…')
    expect(askWords(first('WAITS'), (key, params) => `${key}:${String(params?.order)}`)).toBe('ask.first:SO-0120')
  })

  it('a yes: the row’s one button makes the rest; a change says what, in the customer’s words, and never offers it', () => {
    expect(actFor(first('YES'), manager)).toBe('REST')
    expect(draw(now([first('YES', 'Very nice.')]))).toContain('Make the rest')
    const change = draw(now([first('CHANGE', 'The logo higher.')]), { rights: sales }, 'it')
    expect(change).toContain('The logo higher.')
    expect(change).toContain('È cambiato: chiedi di nuovo')
    // Only "without the yes…", in words, never as the row's button.
    expect(change.replaceAll('Fai il resto senza il sì…', '')).not.toContain('Fai il resto')
  })

  it('a yes to another version is no plain yes: which one, and what changed, in the reader’s language', () => {
    const yes = first('YES')
    const other = { ...yes, firsts: [{ ...yes.firsts[0]!, other: { en: 'The customer said yes to version 3. This is version 4.', it: 'Il cliente ha detto di sì alla versione 3. Questa è la versione 4.' } }] }
    const text = draw(now([other]))
    expect(text).toContain('The yes was for another version')
    expect(text).toContain('This is version 4.')
    expect(text).not.toContain('The customer said yes to the first piece')
    expect(draw(now([other]), {}, 'it')).toContain('Questa è la versione 4.')
  })

  it('after a change the yes asks one thing, and another piece can be made first; without a difference it asks nothing', () => {
    // Who speaks for the customer and may start the work too, as an owner does.
    const rights = { ...manager, promise: true }
    const change = first('CHANGE', 'Another zip.')
    const plain = draw(now([change]), { rights })
    expect(plain).toContain('The customer says yes')
    expect(plain).toContain('Make another one first…')
    const asked = draw(now([{ ...change, firsts: [{ ...change.firsts[0]!, ask: { en: 'Is this piece changed too?', it: 'È cambiato anche questo pezzo?' } }] }]), { rights })
    expect(asked).toContain('Is this piece changed too?')
    expect(asked).toContain('Yes, and this piece is changed')
    expect(asked).toContain('Yes, to the piece as it was')
    expect(asked).not.toContain('The customer says yes')
  })

  it('a first piece that nobody makes any more waits for no answer: another one is made first', () => {
    const lost = { ...START_ROW, firsts: [{ ...first('WAITS').firsts[0]!, step: 'MAKING' as const, lost: true }] }
    const text = draw(now([lost]))
    expect(text).toContain('The first piece is not made any more')
    expect(text).toContain('Make another one first…')
    expect(text).not.toContain('Make one first…')
    expect(text).not.toContain('They want a change…')
  })

  it('two first pieces: each has its own name and answer; what waits for none of them can start', () => {
    const rights = { ...manager, promise: true }
    const one = first('WAITS').firsts[0]!
    const text = draw(now([{ ...first('WAITS'), others: 10, firsts: [one, { ...one, id: 'piece-2', step: 'YES' as const, label: 'Race suit · Red', size: '52' }] }]), { rights })
    expect(text).toContain('Race suit · Black · 50')
    expect(text).toContain('Race suit · Red · 52')
    expect(text).toContain('10 other pieces of this order do not wait for this.')
    expect(text).toContain('Make the rest without a yes…')
    expect(draw(now([first('WAITS')]), { rights })).not.toContain('Race suit · Black')
  })

  it('an order that is not started offers one piece first, when it is more than one', () => {
    expect(draw(now([START_ROW]))).toContain('Make one first…')
    // Two products of one piece each: there is no rest that could wait for a first one.
    expect(draw(now([{ ...START_ROW, pieces: 2, oneFirst: false }]))).not.toContain('Make one first…')
  })

  it('its team has it and only the team leader gives baskets out: said so, and nobody is asked to give; what never started is said with its why', () => {
    const one = row('0111', { act: 'LOOK', group: 'WELL', leftOut: 1 })
    const text = draw(now([one]), { row: one })
    expect(text).toContain('Team One has it')
    expect(text).toContain('2 baskets wait for the team leader')
    expect(text).not.toContain('2 baskets: nobody has them')
    expect(draw(now([row('0101')]))).toContain('2 baskets: nobody has them')
    expect(text).toContain('1 piece has no size yet')
    expect(text).toContain('It did not start with the others. Write its size, then start it.')
    expect(draw(now([row('0101')]))).not.toContain('has no size yet')
  })

  it('a piece of a printed order that has no work: said on the row and in the panel, with the one press; who may not print reads who does it', () => {
    const text = draw(now([PART_ROW]))
    expect(text).toContain('1 piece has no work yet')
    expect(text).toContain('The rest of the order was started')
    expect(text).toContain('One press starts it and prints its papers.')
    expect(text.split('Start the rest').length - 1).toBeGreaterThanOrEqual(2)
    expect(actFor(PART_ROW, manager)).toBe('START_REST')
    expect(actFor(PART_ROW, { ...manager, start: false })).toBe('LOOK')
    expect(draw(now([PART_ROW]), { restStops: ['No valid certificate covers it.'] })).toContain('No valid certificate covers it.')
  })

  it('two work orders on hold for one reason: the reason stands there once', () => {
    const hold = HELD_ROW.holds[0]!
    const text = draw(now([{ ...HELD_ROW, holds: [hold, { ...hold, workOrderId: 'wo-2' }] }]))
    const panel = text.slice(text.lastIndexOf('On hold'))
    expect(panel.split('Material').length - 1).toBe(1)
  })

  it('what stops the rest is said on the row', () => {
    expect(draw(now([first('YES')]), { restStops: ['No valid certificate covers it.'] })).toContain('No valid certificate covers it.')
  })
})

describe('the list', () => {
  it('a repair is work of its own: "Repair" beside its number; done, it asks for "Complete", and nobody ships it', () => {
    const model = designScreen.cases.find((item) => item.id === 'repair')!.model
    const drawn = (locale: 'en' | 'it') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NOW_NAMESPACES) }, createElement(NowView, { model, actions: new Proxy({}, { get: () => () => undefined }) as never }))).replace(/<!-- -->/g, '')
    const [en, it] = [drawn('en'), drawn('it')]
    for (const words of ['Repair · WO-00031', 'Repair · WO-00030', 'The repair is done', 'Press Complete on its work order: the repair’s page says what comes next']) expect(en, words).toContain(words)
    expect(it).toContain('Riparazione · WO-00031')
    // Its row leads to the work order, never to a shipment of the order it was sold on.
    const row = en.slice(en.indexOf('Repair · WO-00030'), en.indexOf('Repair · WO-00031'))
    expect(row).not.toContain('tab=shipments')
    expect(row).toContain('/production/work-orders/wo-r2')
    expect(en).toContain('the repair is done')
    expect(en).not.toContain('ready to ship')
  })
  const rows = [CALL_ROW, row('0101'), LATE_ROW, START_ROW, HELD_ROW, READY_ROW]

  it('a chip, a department and the search keep the rows that answer to them; a code as the paper or the scanner says it', () => {
    const numbers = (show: Partial<typeof SHOW_ALL>) => rowsShown(rows, { ...SHOW_ALL, ...show }).map((one) => one.number)
    expect(numbers({ filter: 'LATE' })).toEqual(['SO-0104', 'SO-0106'])
    expect(numbers({ filter: 'START' })).toEqual(['SO-0107'])
    expect(numbers({ departmentId: CUTTING.id })).toEqual(['SO-0106'])
    expect(numbers({ find: 'b-0409' })).toEqual(['SO-0106'])
    expect(numbers({ find: 'BN-SD-0409-1' })).toEqual(['SO-0106'])
    expect(answersTo(row('0101', { title: 'Città jackets' }), 'citta')).toBe(true)
    expect(numbers({ find: 'nothing like it' })).toEqual([])
  })

  it('the rows keep the server’s order under "Do these first" and "Goes well", or under their customer; the well ones are cut, never while filtered', () => {
    expect(groupsOf(rows, 'ORDER').map((group) => [group.kind, group.rows.length])).toEqual([['DO', 5], ['WELL', 1]])
    const other = row('0200', { customer: { code: 'APEX', name: 'Apex Moto Club' } })
    expect(groupsOf([rows[0]!, other, rows[1]!], 'CUSTOMER').map((group) => [group.name, group.rows.map((one) => one.number)])).toEqual([['Seed Racing', ['SO-0104', 'SO-0101']], ['Apex Moto Club', ['SO-0200']]])
    const well = { key: 'WELL', kind: 'WELL' as const, name: null, rows: Array.from({ length: 9 }, (_, index) => ({ ...READY_ROW, key: `r${index}` })) }
    expect(cutOf(well, false, false)).toHaveLength(3)
    expect(cutOf(well, true, false)).toHaveLength(9)
    expect(cutOf(well, false, true)).toHaveLength(9)
  })

  it('after an act the row that is done goes down and the next one opens; one with more to do stays; nothing left: it stays as it is', () => {
    const [a, b, c] = [row('1'), row('2'), row('3')]
    const well = (one: NowRow): NowRow => ({ ...one, group: 'WELL', reason: 'GIVEN', act: 'LOOK' })
    expect(nextOpen([a, b, c], [a, c, well(b)], b.key)).toBe(c.key)
    expect(nextOpen([a, b, c], [a, b, well(c)], c.key)).toBe(a.key)
    expect(nextOpen([a, b, c], [a, b, c], b.key)).toBe(b.key)
    expect(nextOpen([a], [well(a)], a.key)).toBe(a.key)
    expect(nextOpen([a, b], [b], a.key)).toBe(b.key)
  })
})

describe('the panel’s choices', () => {
  const open = row('0101')

  it('opens with the baskets the reason is about ticked, at the pane its button asks for', () => {
    expect(firstTicks(open)).toEqual(['bundle-0401', 'bundle-0402'])
    expect(firstTicks(row('0101', { about: [] }))).toEqual(['bundle-0401', 'bundle-0402', 'bundle-0398'])
    expect(firstPane(open, manager)).toBe('GIVE')
    expect(firstPane(CALL_ROW, manager)).toBeNull()
  })

  it('people: the baskets’ department first, the free ones before; another site’s never', () => {
    const answer = now([open])
    const other = { ...answer.people![2]!, workerId: 'w-far', name: 'Fara Way', siteId: 'site-b' }
    const choices = peopleFor([...answer.people!, other], open.baskets.slice(0, 2), SITE)
    expect(choices.map((choice) => [choice.person.name, choice.free])).toEqual([['Stan Stitcher', true], ['Nora Needle', false], ['Carla Cutter', true]])
    expect(peopleFor(null, open.baskets, SITE)).toEqual([])
    expect(teamsFor(answer.teams, open, SITE).map((team) => team.id)).toEqual(['team-2'])
  })

  it('move: every department of the route, back or on from where they stand, then Ready; mixed baskets go back when one of them would', () => {
    const at = (list: ReturnType<typeof placesFor>) => list.map((place) => `${place.departmentId ?? 'READY'}:${place.where}`)
    expect(at(placesFor([open.baskets[0]!]))).toEqual([`${CUTTING.id}:BACK`, `${STITCHING.id}:HERE`, `${QUALITY.id}:FORWARD`, `${PACKING.id}:FORWARD`, 'READY:FORWARD'])
    expect(at(placesFor([open.baskets[0]!, open.baskets[2]!]))).toEqual([`${CUTTING.id}:BACK`, `${STITCHING.id}:BACK`, `${QUALITY.id}:FORWARD`, `${PACKING.id}:FORWARD`, 'READY:FORWARD'])
    expect(at(placesFor([basket('1', STITCHING.id, {}, { [QUALITY.id]: 'SKIPPED' })]))).not.toContain(`${QUALITY.id}:FORWARD`)
  })

  it('route: what is done, where they stand and the last one stay; a press leaves out or puts back, a second one takes that back', () => {
    const lines = routeLines([basket('1', STITCHING.id)])
    expect(lines.map((line) => line.state)).toEqual(['DONE', 'HERE', 'IN', 'LAST'])
    const once = pressLine(NO_ROUTE_CHANGE, lines[2]!)
    expect(editsOf(once)).toEqual([{ kind: 'SKIP', departmentId: QUALITY.id }])
    expect(pressLine(once, lines[2]!)).toEqual(NO_ROUTE_CHANGE)
    expect(pressLine(NO_ROUTE_CHANGE, lines[0]!)).toEqual(NO_ROUTE_CHANGE)
    const out = routeLines([basket('1', STITCHING.id, {}, { [QUALITY.id]: 'SKIPPED' }), basket('2', STITCHING.id)])
    expect(out[2]).toMatchObject({ state: 'IN', some: true })
    expect(editsOf(pressLine(NO_ROUTE_CHANGE, routeLines([basket('1', STITCHING.id, {}, { [QUALITY.id]: 'SKIPPED' })])[2]!))).toEqual([{ kind: 'PUT_BACK', departmentId: QUALITY.id }])
  })

  it('hold: the whole order only when every open basket of its work is ticked', () => {
    expect(workOf(open, ['bundle-0401'])).toEqual({ ids: ['wo-1'], whole: false })
    expect(workOf(open, open.baskets.map((one) => one.bundleId)).whole).toBe(true)
  })

  it('the day in words, and since when', () => {
    expect(dueWords('2027-03-10', '2027-03-10').key).toBe('due.today')
    expect(dueWords('2027-03-11', '2027-03-10').key).toBe('due.tomorrow')
    expect(dueWords('2027-03-19', '2027-03-10')).toEqual({ key: 'due.days', count: 9 })
    expect(dueWords('2027-04-14', '2027-03-10')).toEqual({ key: 'due.weeks', count: 5 })
    const day = (date: Date) => date.toISOString().slice(0, 10)
    const at = new Date('2027-03-10T09:00:00Z')
    expect(sinceOf('2027-03-10T08:25:00Z', at, day)).toEqual({ kind: 'minutes', minutes: 35 })
    expect(sinceOf('2027-03-10T06:00:00Z', at, day).kind).toBe('time')
    expect(sinceOf('2027-03-09T06:00:00Z', at, day).kind).toBe('yesterday')
    expect(sinceOf('2027-03-01T06:00:00Z', at, day).kind).toBe('day')
  })
})

describe('who may do what', () => {
  it('the production manager gives, moves, holds and prints; the date and the shipping are other people’s, so those buttons ask', () => {
    expect(panesFor(manager, row('0101'))).toEqual(['GIVE', 'MOVE', 'ROUTE', 'HOLD', 'PRINT', 'ASK'])
    expect(actFor(LATE_ROW, manager)).toBe('ASK_SALES')
    expect(actFor(LATE_ROW, sales)).toBe('LATE')
    expect(actFor(row('0101'), sales)).toBe('LOOK')
    expect(manager.promise).toBe(false)
    expect(manager.ship).toBe(false)
    expect(sales.promise).toBe(true)
  })

  it('the tabs: who had what stands only for who may read it', () => {
    expect(tabsFor(['workorders.view'])).toEqual(['now', 'baskets', 'teams'])
    expect(tabsFor(['workorders.view', 'production.dispatch.view'])).toEqual(['now', 'baskets', 'teams', 'history'])
  })
})

describe('the page', () => {
  it('for the production manager: why it waits, the one button, the people, and no button they may not press', () => {
    const html = draw(now([row('0101'), LATE_ROW, READY_ROW]))
    expect(html).toContain('2 baskets: nobody has them')
    expect(html).toContain('Stan Stitcher')
    expect(html).toContain('Ask Sales…')
    expect(html).toContain('The warehouse sends it')
    expect(html).not.toContain('>Ship…<')
    expect(html).toContain('4 days of work · 2 with nobody')
    const late = draw(now([LATE_ROW]))
    expect(late).toContain('The floor says: about 2 days late')
    expect(late).not.toContain('The date holds')
    expect(late).toContain('Ask to buy…')
  })

  it('for Sales: the date is theirs to answer; giving is not', () => {
    const html = draw(now([LATE_ROW]), { rights: sales })
    expect(html).toContain('The date holds')
    expect(html).toContain('Change the promise…')
    expect(html).not.toContain('Give to…')
  })

  it('a call, a hold and an order to start each stand with their answer; a site with no names says who gives', () => {
    expect(draw(now([CALL_ROW]))).toMatch(/The logo is missing[\s\S]*I am on my way[\s\S]*Solved/)
    expect(draw(now([CALL_ROW]))).toContain('The designer has it on the Design desk too.')
    expect(draw(now([HELD_ROW]))).toContain('Let it go on')
    expect(draw(now([{ ...HELD_ROW, holds: [{ ...HELD_ROW.holds[0]!, kind: 'QUALITY', workOrderId: null }] }]))).toContain('Quality lets it go on, with their code.')
    expect(draw(now([START_ROW]))).toContain('Print and start…')
    expect(draw(now([row('0101')], { people: null }))).toContain('The team leader gives baskets to people on the phone.')
  })

  it('nothing to do: it says so, with the next day; no order at all: one sentence', () => {
    const calm = draw(now([READY_ROW]), { row: null })
    expect(calm).toContain('Nothing to do now')
    expect(calm).toContain('11/03')
    expect(draw(now([]), { row: null })).toContain('No work in production')
  })

  it('reads in Italian, every key there; and shows no amount', () => {
    const html = draw(now([row('0101'), CALL_ROW, LATE_ROW, START_ROW, HELD_ROW, READY_ROW]), {}, 'it')
    expect(html).toContain('non ce li ha nessuno')
    expect(html).not.toMatch(/€|EUR/)
    expect(Object.keys(CATALOGUE.it['production-now']!).sort()).toEqual(Object.keys(CATALOGUE.en['production-now']!).sort())
  })

  it('what Sales is asked is written from the facts', () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>) => `${key}:${params?.order}:${params?.count ?? ''}`
    expect(askWords(LATE_ROW, t)).toBe('ask.floorSays:SO-0106:2')
    expect(askWords(CALL_ROW, t)).toBe('ask.dayOver:SO-0104:4')
    expect(askWords(row('0101'), t)).toBe('ask.about:SO-0101:')
  })
})

describe('the answer and the board', () => {
  it('the answer is read as the server gives it; an amount in it is never kept', () => {
    const answer = nowSchema.parse({ ...now([row('0101')]), rows: [{ ...row('0101'), amountMinor: 1200 }] })
    expect(JSON.stringify(answer)).not.toContain('amountMinor')
  })

  it('a board card says today or tomorrow, a day that is over is "late" alone', () => {
    expect(nearDayOf({ due: '2027-03-10', lateBy: null }, '2027-03-10')).toBe('today')
    expect(nearDayOf({ due: '2027-03-11', lateBy: { why: 'FLOOR_SAYS', days: 2 } }, '2027-03-10')).toBe('tomorrow')
    expect(nearDayOf({ due: '2027-03-06', lateBy: { why: 'DAY_OVER', days: 4 } }, '2027-03-10')).toBeNull()
    expect(nearDayOf({ due: '2027-03-20', lateBy: null }, '2027-03-10')).toBeNull()
  })

  it('one press is one act: every command sends the key it was given', () => {
    const source = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('newIdempotencyKey')
  })
})
