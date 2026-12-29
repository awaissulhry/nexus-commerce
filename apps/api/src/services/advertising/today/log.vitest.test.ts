/** The change log, the helpers and the weeks: the pure parts, with made-up names and numbers. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../db.js', () => ({ default: {} }))

import { digestWeek } from '../ads-weekly-digest.service.js'
import { spanOf } from '../../../routes/advertising-today.routes.js'
import { strongest, troubleOf } from './helpers.js'
import { amazonLine, fits, goalOf, headOf, inPlaces, makerOf, onlyChanges, romeDay, sortedLog, wentOf, wholeFrom, withHelp, type LogLine, type LogQuery } from './log.js'
import { movesOf } from './weeks.js'

const job = { source: 'automation', origin: { kind: 'job', id: null, name: null } } as never, rule = { source: 'automation', origin: { kind: 'rule', id: 'r1', name: 'Too dear' } } as never
const line = (p: Partial<LogLine>): LogLine => ({ id: 'amazon:1', at: '2026-03-10T09:00:00Z', channel: 'amazon', market: 'IT', currency: 'EUR', maker: 'you', by: 'Ada', makerId: null, what: 'bid', name: 'red lamp', campaign: { id: 'c1', name: 'Lamp exact' }, unit: 'money', before: '50', after: '40', why: null, evidence: null, went: 'arrived', error: null, tries: null, back: { can: 'no', why: '' }, count: 1, run: null, product: 'p1', portfolio: null, ...p })
const all: LogQuery = { from: new Date(0), to: new Date(), hourly: false, channels: null, markets: null, places: null, maker: [], what: [], went: [], by: null, campaign: null, portfolio: null, product: null, help: [], q: '', canBack: false, noName: false, noReason: false, page: 1, per: 50 }

describe('who did it', () => {
  it('🔴 a goal finds its own changes: by its plan, and with the ids of its rules in one question', () => {
    expect(['automation:autopilot-p1', 'automation:automation:autopilot-p1', 'automation:autopilot', 'user:1', null].map(goalOf)).toEqual(['p1', 'p1', null, null, null])
    const of = (makerId: string | null) => fits(line({ maker: 'goal', by: null, makerId } as never), { ...all, by: 'p1,r1,r2' })
    expect(['p1', 'r2', 'p2', null].map(of)).toEqual([true, true, false, false])
  })
  it('a person, a rule, a plan, the money of the day, a goal, Claude and the shop each have their own name', () => {
    expect(makerOf('user:1', { source: 'operator', origin: { kind: 'operator' } } as never, 'person')).toBe('you')
    expect(makerOf('automation:r1', rule, 'rule')).toBe('rule')
    expect(['automation:rank-defend-s1', 'automation:budget-schedule-b1', 'automation:budget-pacing', 'automation:autopilot-x', 'automation:anything'].map((a) => makerOf(a, job, 'engine'))).toEqual(['plan', 'schedule', 'budget', 'goal', 'engine'])
    expect([makerOf('automation:bid-brain', job, 'brain'), makerOf(null, job, 'claude'), makerOf(null, job, 'shop')]).toEqual(['brain', 'claude', 'shop'])
  })
})
describe('whose line it is', () => {
  it('🔴 the tax switch of eBay stands in the log of Amazon, and its line belongs to eBay', () => {
    const of = (id: string) => amazonLine({ source: 'operator', origin: { kind: 'operator' }, actor: 'user:1', entity: { type: 'TAX_SWITCH', id, name: null }, field: 'set_tax_out', marketplace: null, delivery: null } as never, { id: 'a:1', at: '2026-03-10T09:00:00Z', who: { kind: 'person', name: null }, what: 'limit', about: 'the switch', campaign: null, unit: 'word', before: null, after: null, shop: 'nexus', back: { can: 'no', why: '' }, count: 1 } as never, 'Ada', null, null)
    expect([of('EBAY').channel, of('AMAZON').channel, of('EBAY').went]).toEqual(['ebay', 'amazon', 'nexus'])
  })
})
describe('what became of it', () => {
  it('Nexus holding one back is not the shop refusing it, and one a newer change replaced is neither', () => {
    expect([wentOf({ what: 'bid', shop: 'refused' }, 'FAILED'), wentOf({ what: 'bid', shop: 'refused' }, 'CANCELLED'), wentOf({ what: 'bid', shop: 'refused' }, 'SUPERSEDED')]).toEqual(['refused', 'held', 'replaced'])
  })
  it('without a word about the delivery nobody says it arrived', () => expect([wentOf({ what: 'bid', shop: 'nexus' }, null), wentOf({ what: 'goal', shop: 'nexus' }, null), wentOf({ what: 'note', shop: 'nexus' }, null)]).toEqual(['not_known', 'nexus', 'note']))
})
describe('the choice of a person', () => {
  it('places: one market of a channel, or channels and markets; a line without a market belongs to its channel', () => {
    expect(inPlaces({ channel: 'amazon', market: 'IT' }, { channels: null, markets: null, places: ['ebay-IT'] })).toBe(false)
    expect(inPlaces({ channel: 'ebay', market: 'IT' }, { channels: null, markets: null, places: ['ebay-IT'] })).toBe(true)
    expect(inPlaces({ channel: 'amazon', market: null }, { channels: ['amazon'], markets: ['DE'], places: null })).toBe(true)
    expect(inPlaces({ channel: 'amazon', market: 'IT' }, { channels: ['amazon'], markets: ['DE'], places: null })).toBe(false)
  })
  it('every filter, and the search in names, campaigns and reasons', () => {
    const l = line({ why: 'ACoS over the goal' })
    for (const yes of [{}, { maker: ['you'] }, { what: ['bid'] }, { went: ['arrived'] }, { by: 'Ada' }, { campaign: 'c1' }, { product: 'p1' }, { q: 'RED' }, { q: 'goal' }, { q: 'exact' }]) expect(fits(l, { ...all, ...(yes as object) }), JSON.stringify(yes)).toBe(true)
    for (const no of [{ maker: ['rule'] }, { what: ['budget'] }, { went: ['bad'] }, { went: ['back'] }, { by: 'Bo' }, { campaign: 'c2' }, { portfolio: 'f' }, { product: 'p2' }, { q: 'blue' }, { canBack: true }, { noName: true }, { noReason: true }]) expect(fits(l, { ...all, ...(no as object) }), JSON.stringify(no)).toBe(false)
  })
  it('"did not arrive" is what Nexus held back and what the shop refused; "no name" is a person or a rule nobody can name', () => {
    expect(['held', 'refused', 'stopped', 'replaced'].map((went) => fits(line({ went: went as never }), { ...all, went: ['bad'] }))).toEqual([true, true, false, false])
    expect([fits(line({ by: null }), { ...all, noName: true }), fits(line({ by: null, maker: 'shop' }), { ...all, noName: true })]).toEqual([true, false])
  })
})
describe('the order of the list', () => {
  const a = line({ id: 'a', at: '2026-03-10T09:00:00Z', maker: 'you', by: 'Ada', what: 'bid', name: 'red lamp', market: 'IT', went: 'arrived' }), b = line({ id: 'b', at: '2026-03-10T10:00:00Z', maker: 'rule', by: 'Too dear', what: 'budget', name: 'Lamps', market: 'DE', went: 'refused' }), c = line({ id: 'c', at: '2026-03-10T08:00:00Z', maker: 'you', by: 'Bo', what: 'bid', name: 'blue lamp', market: null, went: 'on_its_way' }), all3 = [b, a, c]
  const ids = (sort: Parameters<typeof sortedLog>[1], dir: 'asc' | 'desc') => sortedLog(all3, sort, dir).map((l) => l.id).join('')
  it('by time, by who did it, by what it is, by market and by what became of it, both ways', () => {
    expect([ids('when', 'desc'), ids('when', 'asc')]).toEqual(['bac', 'cab'])
    expect([ids('who', 'asc'), ids('who', 'desc')]).toEqual(['acb', 'bca'])
    expect([ids('name', 'asc'), ids('name', 'desc')]).toEqual(['cab', 'bac'])
    // What did not arrive stands first; a line without a market stands last, whatever the way.
    expect([ids('shop', 'asc'), ids('shop', 'desc')]).toEqual(['bca', 'acb'])
    expect([ids('market', 'asc'), ids('market', 'desc')]).toEqual(['bac', 'abc'])
  })
  it('what is the same keeps the newest first', () => { const old = { ...a, id: 'o', at: '2026-03-01T00:00:00Z' }; expect(sortedLog([a, old], 'who', 'asc').map((l) => l.id)).toEqual(['a', 'o']); expect(sortedLog([a, old], 'who', 'desc').map((l) => l.id)).toEqual(['a', 'o']) })
})

describe('did it help', () => {
  const judged = { entityId: 't1', lever: 'bid', changedAt: new Date('2026-03-10T09:00:20Z'), verdict: 'worse', outcome: 'worse', evidence: { window: { days: 7, entity: { before: { acos: 0.31 }, after: { acos: 0.475 } } } } }
  it('the answer of the judge stands beside the change it looked at, with the ACoS before and after', () => {
    const [a, b, c] = withHelp([line({ lever: 't1|bid' }), line({ lever: 't1|dailyBudget' }), line({ lever: 't1|bid', at: '2026-03-10T09:05:00Z' })], [judged])
    expect([a!.help, b!.help, c!.help]).toEqual([{ v: 'worse', was: 31, is: 47.5 }, undefined, undefined])
    expect([fits(a!, { ...all, help: ['worse'] }), fits(b!, { ...all, help: ['worse'] })]).toEqual([true, false])
  })
  it('🔴 who may not see money reads that it got worse, and no ACoS', () => expect(withHelp([line({ lever: 't1|bid' })], [judged], true)[0]!.help).toEqual({ v: 'worse', was: null, is: null }))
})
describe('more changes than are read', () => {
  const lines = [line({ id: 'amazon:2', at: '2026-03-10T09:00:00.000Z' }), line({ id: 'amazon:1', at: '2026-03-09T09:00:00.000Z' }), line({ id: 'ebay:1', channel: 'ebay', at: '2026-03-10T12:00:00.000Z' }), line({ id: 'ebay:0', channel: 'ebay', at: '2026-02-01T09:00:00.000Z' })]
  it('🔴 the other sources end where Amazon ends, so the time that is read is the time all of them are read', () => {
    const cut = wholeFrom(lines, new Date('2026-03-09T09:00:00Z'))
    expect([cut.lines.map((l) => l.id), cut.older]).toEqual([['ebay:1', 'amazon:2', 'amazon:1'], '2026-03-09T09:00:00.000Z'])
  })
  it('all of it is read: every line stays, and no date is named', () => { const whole = wholeFrom(lines, null); expect([whole.lines.length, whole.lines.at(-1)!.id, whole.older]).toEqual([4, 'ebay:0', null]) })
})
describe('a look is no change', () => {
  it('🔴 what Nexus only looked at is not in the list and not in its tiles: it would stand there as a change without a reason', () => {
    const all = [line({ id: 'a' }), line({ id: 'b', what: 'checked', maker: 'engine', why: null, before: null, after: null }), line({ id: 'c', what: 'page_one_saw', maker: 'engine', why: null })]
    expect(onlyChanges(all).map((l) => l.id)).toEqual(['a'])
  })
})
describe('the tiles', () => {
  it('count changes, not notes and not what the shop did; one line can be many changes', () => {
    const h = headOf([line({ count: 3 }), line({ at: '2026-03-09T09:00:00Z', maker: 'rule', by: 'Too dear', makerId: 'r1', went: 'refused', why: 'x' }), line({ maker: 'rule', by: 'Too dear', makerId: 'r1' }), line({ went: 'note' }), line({ went: 'changed_there', maker: 'shop' }), line({ went: 'on_its_way', back: { can: 'done' } })], '2026-03-10T00:00:00Z')
    expect(h).toMatchObject({ today: 5, byDay: [{ day: '2026-03-09', n: 1 }, { day: '2026-03-10', n: 5 }], byYou: 4, people: 1, onTheirWay: 1, notArrived: { held: 0, refused: 1 }, withReason: { n: 1, all: 6 }, takenBack: 1, by: [{ name: 'Too dear', id: 'r1', n: 2, bad: 1 }] })
    expect([h.makers.you, h.makers.rule, h.makers.shop, h.makers.claude]).toEqual([5, 2, 1, 0])
  })
  it('a change just after midnight in Rome belongs to its own day', () => expect([romeDay('2026-03-09T23:30:00Z'), romeDay('2026-07-09T22:30:00Z'), romeDay('2026-07-09T21:30:00Z')]).toEqual(['2026-03-10', '2026-07-10', '2026-07-09']))
  it('the days a person asks are days in Rome, 7 without a word and 92 at most', () => {
    const now = new Date('2026-07-10T09:00:00Z'), iso = (q: object) => { const s = spanOf(q, now); return [s.from.toISOString(), s.to.toISOString()] }
    expect(iso({ from: '2026-07-01', to: '2026-07-02' })).toEqual(['2026-06-30T22:00:00.000Z', '2026-07-02T21:59:59.999Z'])
    expect(iso({})).toEqual(['2026-07-03T22:00:00.000Z', now.toISOString()])
    expect(iso({ from: '2025-01-01', to: '2026-07-10' })[0]).toBe('2026-04-09T09:00:00.000Z')
  })
})
describe('the helpers of Nexus', () => {
  const now = new Date('2026-03-10T09:00:00Z'), h = (p: object) => troubleOf({ step: 'AUTO', everyMs: 15 * 60_000, lastAt: new Date('2026-03-10T08:50:00Z'), lastStatus: 'SUCCESS', ...p }, now)
  it('one that is off cannot be late; one that works is late after three times its rhythm', () => expect([h({}), h({ lastAt: new Date('2026-03-10T08:10:00Z') }), h({ lastStatus: 'FAILED' }), h({ lastAt: null }), h({ step: 'OFF', lastAt: null })]).toEqual([null, 'late', 'failed', 'never', null]))
  it('many parts: the step of the one that goes furthest', () => expect([strongest(['OFF', 'ASK', 'WATCH']), strongest([])]).toEqual(['ASK', 'OFF']))
})
describe('the weeks', () => {
  it('any week by its Monday; the running one is not finished', () => {
    const now = new Date('2026-03-11T09:00:00Z')
    expect(digestWeek('2026-02-23', now)).toMatchObject({ from: new Date('2026-02-23T00:00:00Z'), to: new Date('2026-03-01T23:59:59.999Z'), complete: true })
    expect(digestWeek('2026-03-09', now)).toMatchObject({ complete: false })
  })
  it('what moved most, up and down; a small one that doubled is no news', () => {
    const m = (id: string, sales: number, before: number) => ({ id, name: id, sales, before, currency: 'EUR' })
    const { up, down } = movesOf([m('a', 9000, 5000), m('b', 3000, 8000), m('c', 800, 100), m('d', 5000, 4000), m('e', 5000, 5000)])
    expect([up.map((x) => x.id), down.map((x) => x.id)]).toEqual([['a', 'd'], ['b']])
  })
})
