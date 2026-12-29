import { describe, expect, it } from 'vitest'
import { waste } from './fixtures'
import { actsOf, aMonth, askedSaid, badBlock, checksOf, countsOf, expectOf, expectSaid, fits, groupOf, holdFrom, holdOf, nameOf, noteOf, ownerWord, reachesSaid, rowOf, spanSaid, stateOf, stopHeld, stopItem, together, unblockItem, underState, untilDay, wastedOf, type Show } from './rows'
import type { WasteRow } from './wasteTypes'

const ask = (over: Partial<NonNullable<WasteRow['waiting']>> = {}): NonNullable<WasteRow['waiting']> => ({ approvalId: 'suggestion:s1', by: { id: 'r1', name: 'Clear waste' }, at: '2026-12-01T06:00:00Z', expiresAt: null, action: 'NEGATE_EXACT', match: 'EXACT', level: 'AD_GROUP', text: 'cheap tent', changes: 1, ...over })
const held = (label: string, reason: string) => ({ action: 'NEGATE_EXACT' as const, where: 'adGroup' as const, held: { label, reason } })

describe('in which list a row stands', () => {
  it('one list for each, the question first', () => {
    const at = (over: Partial<WasteRow>, block: string | null = null) => groupOf(waste(over), block)
    expect(at({})).toBe('wasting')
    expect(at({ waiting: ask(), clash: { kind: 'BLOCKS_SOLD', label: 'x' } })).toBe('waiting')
    expect(at({ skipped: { until: '2027-01-02T00:00:00Z', by: 'You', at: null } })).toBe('skipped')
    expect(at({ state: 'TURNED_ON_ELSEWHERE' })).toBe('on')
    expect(at({ clash: { kind: 'NEG_OVER_OWN_KEYWORD', label: 'x' } })).toBe('clash')
    expect(at({ state: 'PROTECTED' })).toBe('protected')
    expect(at({ verb: held('New place', 'The ad group is 5 days old: nothing is stopped in a place younger than 14 days.') })).toBe('held')
    expect(at({ test: { ...waste().test, met: false } })).toBe('runs')
    expect(at({ state: 'NEGATED' })).toBe('runs')
  })
  it('a market that is only read: what waits and what wastes stands apart, and nothing there can be sent', () => {
    const r = rowOf(waste({ waiting: ask() }), 'Reading only')
    expect(r.group).toBe('read')
    expect(fits(r, 'waiting')).toBe(false)
    expect(actsOf(r, null)).toEqual([expect.objectContaining({ kind: 'accounts', held: null })])
    expect(groupOf(waste({ skipped: { until: '2027-01-02T00:00:00Z', by: null, at: null } }), 'Reading only')).toBe('skipped')
  })
  it('money that waits for a yes is wasted money too; a row that is only there for its question is not', () => {
    const a = rowOf(waste({ waiting: ask() }), null), b = rowOf(waste({ id: 'kw:1', askOnly: true, waiting: ask() }), null)
    expect([fits(a, 'wasting'), fits(a, 'ready'), fits(b, 'wasting'), fits(b, 'waiting')]).toEqual([true, false, false, true])
    const counts = countsOf([a, b, rowOf(waste({ id: 'x' }), null)], 41)
    expect([counts.wasting, counts.ready, counts.waiting, counts.all]).toEqual([2, 1, 2, 41])
  })
})

describe('the money', () => {
  it('a search inside a wasting keyword is counted once, and currencies are never added', () => {
    const kw = waste({ id: 'kw:t9', kind: 'KEYWORD', text: 'tent', d: { ...waste().d!, spendCents: 5000 } }), inside = waste({ via: { id: 't9', name: 'tent' } }), uk = waste({ id: 'uk', market: 'UK', currency: 'GBP', d: { ...waste().d!, spendCents: 300 } })
    const said = wastedOf([kw, inside, uk].map((w) => rowOf(w, null)))!
    // Two currencies stand beside each other, in the words of every page (`sideBySide`).
    expect(said).toBe('€50.00 + £3.00')
  })
  it('hidden money is not zero', () => {
    expect(wastedOf([rowOf(waste({ d: { ...waste().d!, spendCents: undefined } }), null)])).toBeNull()
  })
  it('what it should have brought: from the target, and nothing is said without one', () => {
    expect(expectOf(waste())).toEqual({ orders: 0, sales: 2, perSaleCents: 1000 })
    expect(expectSaid(expectOf(waste()))).toBe('0 of 2')
    expect(expectSaid(expectOf(waste({ d: { ...waste().d!, xCpa: null } })))).toBe('0 sold')
    expect(aMonth(2000, 60)).toBe(1000)
  })
})

describe('why Nexus may not stop it', () => {
  it('each reason of the server in small words, with the button that helps', () => {
    expect(holdOf({ label: 'New place', reason: 'The ad group is 5 days old: nothing is stopped in a place younger than 14 days.' })).toEqual({ word: 'New place', why: 'The ad group is 5 days old. Nexus stops nothing in the first 14 days', fix: { kind: 'skip7', label: 'Skip 7 days' } })
    expect(holdOf({ label: 'Sold here', reason: '"red lamp" and 2 more terms sold here: a negative phrase would block them.' })!.why).toBe('“red lamp” and 2 more searches sold here: the block would stop them too'); expect(holdOf({ label: 'Sold here', reason: '"red lamp" sold here: a negative phrase would block it.' })!.why).toBe('“red lamp” sold here: the block would stop it too')
    expect(holdOf({ label: 'Harvested lately', reason: 'Harvest made "cheap tent" a keyword 1 day ago: Harvest judges it until 30 days have passed.' })!.why).toBe('Harvest made it a keyword 1 day ago. It needs 30 days before anybody can judge it')
    expect(holdOf({ label: 'Its terms sell', reason: '2 search terms under this keyword sold: negate its wasting terms instead of pausing it.' })!.why).toContain('2 searches under it sold')
    expect(holdOf({ label: 'Our keyword', reason: 'Our keyword "red tent" holds "tent": a negative phrase here would block it.' })!.why).toContain('“red tent”')
  })
  it('the same reason alone, as an answer to a change carries it', () => {
    expect(holdFrom('"cheap tent" is our own keyword in this ad group: a negative here would block it. Pause the keyword instead.')!.word).toBe('Your own keyword')
    expect(holdFrom('The campaign advertises several products and no one owns its stops: nothing is stopped here alone.')!.word).toBe('Several products')
    expect(holdFrom('Amazon said something else')).toBeNull()
  })
  it('a held row cannot be stopped, a row that is no waste can', () => {
    expect(stopHeld(rowOf(waste({ verb: held('Shared campaign', 'x') }), null))).toContain('several products')
    expect(stopHeld(rowOf(waste({ test: { ...waste().test, met: false } }), null))).toBeNull()
    expect(stopHeld(rowOf(waste({ state: 'KEPT_PAUSED', kind: 'KEYWORD' }), null))).toBe('It is paused, and stays paused')
  })
})

describe('what a press sends', () => {
  it('a search is blocked where Nexus says, a page as a product in its ad group, your own keyword is paused', () => {
    expect(stopItem(waste({ verb: { action: 'NEGATE_EXACT', where: 'campaign', held: null } }))).toEqual({ rowId: waste().id, action: 'NEGATE_EXACT', where: 'campaign' })
    expect(stopItem(waste(), 'phrase', 'adGroup')).toEqual({ rowId: waste().id, action: 'NEGATE_PHRASE', where: 'adGroup' })
    expect(stopItem(waste({ match: 'ASIN', text: 'b0abcdefgh' }), 'phrase', 'campaign')).toEqual({ rowId: waste().id, action: 'NEGATE_ASIN' })
    expect(stopItem(waste({ kind: 'KEYWORD' }), 'phrase', 'campaign', '2027-01-08')).toEqual({ rowId: waste().id, action: 'PAUSE', keepUntil: '2027-01-08' })
    expect(untilDay(7, Date.parse('2026-12-25T12:00:00Z'))).toBe('2027-01-01')
  })
  it('a bad block goes away by its own id, or from the row of your keyword; Harvest and the Brain keep theirs', () => {
    const negative = { rowId: 'neg:n1', text: 'tent', match: 'PHRASE' as const, level: 'AD_GROUP' as const, campaign: { id: 'c1', name: 'x' }, adGroup: null, owner: { kind: 'PERSON' as const, name: 'You', id: 'u' } }
    const sold = waste({ clash: { kind: 'BLOCKS_SOLD', label: 'x', negative } }), own = waste({ id: 'kw:1', kind: 'KEYWORD', clash: { kind: 'NEG_OVER_OWN_KEYWORD', label: 'x', negative } })
    expect(unblockItem(sold)).toEqual({ rowId: 'neg:n1', action: 'REMOVE_NEGATIVE' })
    expect(unblockItem(own)).toEqual({ rowId: 'kw:1', action: 'REMOVE_NEGATIVE', targetRowId: 'neg:n1' })
    expect(badBlock({ ...sold, clash: { kind: 'BLOCKS_SOLD', label: 'x', negative: { ...negative, owner: { kind: 'HARVEST', name: 'Harvest', id: null } } } })!.held).toContain('Harvest keeps this block')
    expect(unblockItem(waste())).toBeNull()
  })
  it('the buttons of each list, and all of them shut for a person who may only look', () => {
    const kinds = (over: Partial<WasteRow>, no: string | null = null) => actsOf(rowOf(waste(over), null), no).map((a) => [a.kind, a.held])
    expect(kinds({})).toEqual([['stop', null]])
    expect(kinds({ waiting: ask() })).toEqual([['yes', null], ['no', null]])
    expect(kinds({ state: 'PROTECTED' })).toEqual([['safe', null], ['free', null]])
    expect(kinds({}, 'Look only')).toEqual([['stop', 'Look only']])
    expect(kinds({ verb: held('Harvested lately', 'Harvest made "x" a keyword 3 days ago: Harvest judges it until 30 days have passed.') }, 'Look only')).toEqual([['fix', null]])
    expect(kinds({ verb: held('New place', 'The ad group is 5 days old: nothing is stopped in a place younger than 14 days.') }, 'Look only')).toEqual([['fix', 'Look only']])
  })
  it('one answer decides every row of its question', () => {
    const all = ['a', 'b', 'c'].map((id, i) => rowOf(waste({ id, waiting: ask({ approvalId: i < 2 ? 'suggestion:s1' : 'suggestion:s2' }) }), null))
    expect(together([all[0]!], all).map((r) => r.id)).toEqual(['a', 'b'])
  })
})

describe('words', () => {
  it('says how far one yes goes, and how a stop that waited for its protection ended', () => {
    expect(reachesSaid(waste({ waiting: ask({ changes: 3 }) }))).toBe('One yes: 3 changes')
    expect(reachesSaid(waste({ waiting: ask({ level: 'CAMPAIGN', rows: 2 }) }))).toBe('In the whole campaign')
    expect(underState(rowOf(waste({ state: 'PROTECTED', followUp: { status: 'WAITING', why: null, at: '' } }), null))).toEqual({ words: 'Its protection goes', whole: 'Nexus stops it when the protection is gone' })
    expect(underState(rowOf(waste({ followUp: { status: 'REFUSED', why: 'the campaign is archived', at: '' } }), null))).toMatchObject({ bad: true })
  })
  it('who looks after it, and nobody', () => {
    expect([ownerWord({ kind: 'NONE', name: '—' }), ownerWord({ kind: 'NONE', name: 'Unknown' }), ownerWord({ kind: 'NONE', name: 'Playbook' }), ownerWord({ kind: 'RULE', name: 'Clear waste' }), ownerWord({ kind: 'BRAIN', name: 'Brain' })]).toEqual(['Nobody', 'Nobody', 'Playbook', 'Clear waste', 'The Brain'])
  })
  it('every state has a word, and no word of the server is left in it', () => {
    const rows = [waste(), waste({ state: 'KEPT_PAUSED' }), waste({ state: 'PAUSED' }), waste({ state: 'NEGATED' }), waste({ state: 'PROTECTED', protection: { terms: [{ id: 'p', term: 'tent', match: 'CONTAINS', market: null, campaign: null, reason: 'Main word' }], then: null } }), waste({ test: { ...waste().test, met: false }, d: { ...waste().d!, orders: 2 } })].map((w) => rowOf(w, null))
    for (const r of rows) { const s = stateOf(r); expect(s.word).toBeTruthy(); expect(`${s.word} ${s.why ?? ''} ${noteOf(r)}`).not.toMatch(/negat|term\b|undefined|null/i) }
    expect(askedSaid(waste())).toBe('')
  })
  it('every check of a waste is true, and a search that sold breaks one', () => {
    expect(checksOf(waste()).every((c) => c.met)).toBe(true)
    expect(checksOf(waste({ kind: 'KEYWORD', verb: { action: 'PAUSE', where: 'adGroup', held: { label: 'Its terms sell', reason: '2 search terms under this keyword sold: x' } } })).at(-1)).toMatchObject({ has: '2', met: false })
  })
  it('knows every chip', () => { for (const s of ['wasting', 'waiting', 'ready', 'on', 'clash', 'held', 'protected', 'read', 'skipped', 'all'] as Show[]) expect(typeof fits(rowOf(waste(), null), s)).toBe('boolean') })
  it('a place whose numbers cover other days than the table says which', () => {
    expect([spanSaid({ d: {}, windowDays: 90 }, 60), spanSaid({ d: {}, windowDays: 60 }, 60), spanSaid({ d: null, windowDays: 90 }, 60), spanSaid({ d: {} }, 60), spanSaid({ d: {}, windowDays: 60 }, null)]).toEqual(['in 90 days', null, null, null, 'in 60 days'])
  })
})

describe('the name of a row', () => {
  it('the four aims of an automatic campaign have words; a search and a page keep theirs', () => {
    expect([nameOf({ kind: 'KEYWORD', text: 'QUERY_BROAD_REL_MATCHES', match: 'AUTO' } as never), nameOf({ kind: 'SEARCH_TERM', text: 'garden lamp', match: 'EXACT' } as never)]).toEqual(['Loose match', 'garden lamp'])
  })
})
