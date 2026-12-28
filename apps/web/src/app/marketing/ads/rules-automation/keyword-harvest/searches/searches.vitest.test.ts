import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HarvestCandidateRow } from '../_shared/types'
import { askLines } from '../harvestAsks'
import { afterAnswer, linesNow } from '../../../_shared/waitingList'
import { answered, askAgain, decideRows, harvestNow, stopOne, undoRows, type Answer } from './harvestCalls'
import { sentencesOf, writesOf } from './questionWrites'
import { actsOf, backHeld, barOf, bidSaid, checksOf, countsOf, fits, lowerBid, nameOf, NOW, repairOf, rowNow, rowOf, sendHeld, shownRow, SHOWS, skipAgain, stateOf, together, type Row } from './searchModel'

const DAY = 86_400_000, soon = (s = 20) => new Date(Date.now() + s * 1000).toISOString()
const cand = (over: Partial<HarvestCandidateRow> & { id?: string } = {}): HarvestCandidateRow => ({
  id: 'IT|p1|rain jacket', term: 'rain jacket', kind: 'keyword', market: 'IT', currency: 'EUR', product: { id: 'p1', name: 'Corvara' }, source: null,
  sources: [{ portfolio: null, campaign: { id: 'c1', name: 'Corvara Auto' }, adGroup: { id: 'g1', name: 'Auto 1' }, role: 'AUTO', clicks: 40, action: 'negate', why: '' }],
  metrics: { windowDays: 60, impressions: 900, clicks: 40, orders: 3, spendCents: 1800, salesCents: 12000, acosPct: 15, cpcCents: 45 },
  bar: { by: 'brain', label: '2+ orders · ACoS under band', passes: true }, state: 'READY', owner: { kind: 'NONE', id: null, name: 'Nobody' }, heldBy: null,
  destination: { kind: 'existing', how: 'own', portfolio: null, campaign: { id: 'c2', name: 'Corvara Exact' }, adGroup: { id: 'g2', name: 'Exact 1' }, match: 'EXACT', status: 'will-create' },
  funnel: [], startBidCents: 52, bidWhy: null, skipped: null, waiting: null, lastHarvest: null, ...over,
})
const waits = (approvalId: string, over: Partial<NonNullable<HarvestCandidateRow['waiting']>> = {}): Partial<HarvestCandidateRow> => ({ state: 'WAITING', waiting: { approvalId, op: 'harvest', kind: 'request', by: { kind: 'RULE', id: 'r1', name: 'Proven winners' }, at: new Date(Date.now() - DAY).toISOString(), expiresAt: null, ...over } })
const done = (over: Partial<NonNullable<HarvestCandidateRow['lastHarvest']>> = {}): Partial<HarvestCandidateRow> => ({ state: 'HARVESTED', lastHarvest: { harvestId: 'h1', at: new Date(Date.now() - 20 * DAY).toISOString(), by: { kind: 'PERSON', id: 'u' }, status: 'DONE', verdict: null, undo: { available: true, why: null }, keyword: { id: 'k1', state: 'ENABLED', bidCents: 52 }, judge: null, ...over } })
const row = (c: Partial<HarvestCandidateRow> = {}, block: string | null = null) => rowOf(cand(c), block)

describe('one search stands in one list', () => {
  it('to do is what waits, what is ready and what has no place; every state has its own list', () => {
    const rows = [row(), row({ state: 'NEEDS_CAMPAIGN' }), row({ state: 'NEEDS_DESTINATION' }), row(waits('a')), row(waits('b', { stale: { why: 'The rule changed' } })), row({ state: 'HELD', heldBy: { kind: 'source', label: 'Source paused', reason: 'x' } }), row({ state: 'AT_HOME' }), row({ state: 'SKIPPED', skipped: { until: null, by: null, at: null } }), row(done()), row(done({ status: 'HALF_DONE' })), row(done({ verdict: 'worse' }))]
    const n = Object.fromEntries(SHOWS.map((s) => [s, rows.filter((r) => fits(r, s)).length]))
    expect(n).toEqual({ todo: 4, waiting: 1, ready: 2, place: 1, harvested: 3, worse: 1, stale: 1, notready: 2, part: 1, read: 0, skipped: 1 })
  })
  it('a market Nexus may only read: nothing there is ready, and what is harvested stays where it is', () => {
    const no = 'Writes are not enabled for the account of this market'
    expect([row({}, no).group, row(waits('a'), no).group, row(done(), no).group, row({ state: 'AT_HOME' }, no).group]).toEqual(['read', 'read', 'harvested', 'notready'])
    const es = row({ market: 'ES' }, no), says = 'Nexus may only read Amazon Spain'
    expect([stateOf(es).why, sendHeld(es)]).toEqual([says, says])
  })
  it('a question about a harvest that goes back stands with the harvests, not with the searches that wait', () => {
    const r = row({ ...done({ status: 'UNDO_PROPOSED', verdict: 'worse' }), ...waits('u', { op: 'undo', by: { kind: 'BRAIN', id: null } }) })
    expect([r.group, fits(r, 'worse'), stateOf(r).word, stateOf(r).why, backHeld(r.c)]).toEqual(['harvested', true, 'Take it back?', 'The Brain asks you to take it back', null])
  })
  it('counts the lists that are not read yet with the number of the server, and with the rows once they are', () => {
    const totals = { atHome: 5, ownedBySibling: 1, belowBar: 40, skipped: 7 } as never, rows = [row({ state: 'HELD', heldBy: null })]
    expect([countsOf(rows, totals, new Set()).notready, countsOf(rows, totals, new Set()).skipped, countsOf(rows, totals, new Set(['notready', 'skipped'])).notready]).toEqual([47, 7, 1])
  })
})

describe('what it takes, and what repairs it', () => {
  const criteria = { label: 'Ads strategy', markets: [{ market: 'IT', by: 'strategy' as const, source: 'market', minOrders: 2, minClicks: 10, maxAcosPct: 30, windowDays: 60 }] }
  it('says the true numbers of your settings, or that it is the test of Nexus', () => {
    const own = row({ bar: { by: 'strategy', label: '2+ orders · 10+ clicks · ACoS cap', passes: true } })
    expect(checksOf(own, barOf(own.c, criteria)).map((c) => [c.what, c.has, c.must, c.good])).toEqual([['Orders in 60 days', '3', 'at least 2', true], ['Clicks in 60 days', '40', 'at least 10', true], ['ACoS', '15%', 'at most 30%', true], ['A keyword of its own', 'None', 'none yet', true], ['A place for it', 'Ready', 'an exact campaign', true]])
    const test = row()
    expect([barOf(test.c, criteria).by, checksOf(test, barOf(test.c, criteria))[1]]).toEqual(['test', { what: 'ACoS', has: '15%', must: 'under your target', good: true }])
  })
  it('each reason has its button; one without a repair says why', () => {
    const held = (kind: string) => row({ state: 'HELD', heldBy: { kind: kind as never, label: 'x', reason: 'because' } })
    expect(['source', 'bid', 'cap', 'destination', 'protected'].map((k) => repairOf(held(k).c)?.label ?? null)).toEqual(['Switch it on…', 'Write a bid…', 'Change the bid…', 'Pick a place…', null])
    expect([sendHeld(held('bid')), sendHeld(held('protected'))]).toEqual([null, 'because'])
  })
  it('🔴 why the first bid is what it is: a limit that decided it comes before the way it was counted', () => {
    const goal = 'the bid brain\'s goal bid — target ACoS (…) × …'
    expect([bidSaid(goal), bidSaid(`${goal}, held by the lowest bid of "Italy"`), bidSaid(`${goal}, held by the strategy highest bid`), bidSaid('the term\'s observed cost per click (no goal)'), bidSaid('The bid the waiting request names.'), bidSaid(null)]).toEqual([
      'it fits your target ACoS, and is careful while orders are few', 'raised to the lowest bid of “Italy”', 'held at the highest bid of your ads strategy', 'the price of a click now', 'the bid of the question', undefined])
  })
  it('a page of a product says what it is, and a lower bid is at least a tenth less', () => {
    expect(nameOf({ kind: 'asin', term: 'b0abc12345' })).toBe('Page B0ABC12345')
    expect([lowerBid(50, 20, 40), lowerBid(50, 20, 21), lowerBid(50, null, 40), lowerBid(5, 1, 90)]).toEqual([25, 45, 45, 5])
    const now = Date.parse('2026-05-10T00:00:00Z')
    expect([skipAgain(null, now), skipAgain('2026-05-14T00:00:00Z', now), skipAgain('2026-06-04T00:00:00Z', now)]).toEqual([null, 7, 30])
  })
})

describe('what a row offers, and why a button cannot be pressed', () => {
  const says = (r: Row, held: string | null = null, mine?: Row[]) => actsOf(r, held, mine).map((a) => (a.held ? `${a.kind} (${a.held})` : a.kind))
  it('one or two buttons for each state', () => {
    const plan = { kind: 'new' as const, how: 'new' as const, match: 'EXACT' as const, plan: { name: 'COR Harvest', adGroupName: 'COR 1', portfolio: null, dailyBudgetCents: 1000 } }
    expect([says(row()), says(row({ state: 'NEEDS_CAMPAIGN', destination: plan })), says(row({ state: 'NEEDS_DESTINATION', destination: null })), says(row(waits('q'))), says(row(waits('q', { stale: { why: 'The rule is off' } }))), says(row({ state: 'SKIPPED' })), says(row({ state: 'AT_HOME' }))]).toEqual([['harvest'], ['to'], ['pick'], ['yes', 'no'], ['no'], ['bring'], []])
    expect([says(row({ state: 'HELD', heldBy: { kind: 'source', label: 'Source paused', reason: 'x' } })), says(row({ state: 'HELD', heldBy: { kind: 'bid', label: 'No bid', reason: 'x' } }))]).toEqual([['source'], ['bid']])
    expect([says(row(done())), says(row(done({ status: 'HALF_DONE' }))), says(row({ ...done({ status: 'UNDO_PROPOSED' }), ...waits('u', { op: 'undo' }) }))]).toEqual([['back'], ['finish', 'back'], ['back', 'keep']])
  })
  it('a yes that makes a new campaign always opens a look first, also when another search of its question needs it', () => {
    const plan = { kind: 'new' as const, how: 'new' as const, match: 'EXACT' as const, plan: { name: 'COR Harvest', adGroupName: 'COR 1', portfolio: null, dailyBudgetCents: 1000 } }, a = row(waits('q')), b = row({ ...waits('q'), id: 'IT|p1|b', destination: plan })
    expect(says(a, null, [a, b])).toEqual(['look', 'no'])
  })
  it('who may only look, and a market that is only read, cannot press', () => {
    const no = 'You can see ads here, not change them'
    for (const r of [row(), row(waits('q')), row({ state: 'SKIPPED' }), row(done())]) for (const a of actsOf(r, no)) expect([a.kind, a.held]).toEqual([a.kind, no])
    const only = 'Nexus may only read Amazon Italy'
    expect([says(row({}, 'closed')), says(row({ state: 'SKIPPED' }, 'closed')), says(row(done(), 'closed'))]).toEqual([['accounts'], [`bring (${only})`], [`back (${only})`]])
    expect(says(row(done({ undo: { available: false, why: 'Nothing of it is left to put back.' } })))).toEqual(['back (It is taken back already)'])
  })
})

describe('every change of one yes', () => {
  const wide = { campaign: { id: 'c3', name: 'Corvara Phrase' }, adGroup: { id: 'g3', name: 'Phrase 1' }, match: 'EXACT' as const }
  it('the keyword with its place and its bid, each block where it was found, each wider block', () => {
    const list = writesOf([row({ ...waits('q1'), startBidCents: 130, funnel: [wide] })])
    expect(list.map((w) => [w.group, w.what, w.change, w.where.map((x) => x.name).join(', ')])).toEqual([['keywords', 'rain jacket', 'New exact keyword, €1.30', 'Corvara Exact, Exact 1'], ['negatives', 'rain jacket', 'Block, exact', 'Corvara Auto, Auto 1'], ['negatives', 'rain jacket', 'Block, exact', 'Corvara Phrase, Phrase 1']])
    expect(sentencesOf(list)).toEqual(['New exact keyword “rain jacket”, €1.30, in Corvara Exact, Exact 1', 'Block “rain jacket”, exact, in Corvara Auto, Auto 1', 'Block “rain jacket”, exact, in Corvara Phrase, Phrase 1'])
  })
  it('a new campaign stands first, once for its question, with its budget', () => {
    const plan = { ...waits('q9'), destination: { kind: 'new' as const, how: 'new' as const, match: 'EXACT' as const, plan: { name: 'COR Exact Harvest', adGroupName: 'COR 1', portfolio: { id: 'pf', name: 'Jackets' }, dailyBudgetCents: 1000 } }, funnel: [wide] }
    const list = writesOf([row({ ...plan, id: 'IT|p1|a', term: 'a' }), row({ ...plan, id: 'IT|p1|b', term: 'b' })])
    expect(list.filter((w) => w.group === 'campaign')).toMatchObject([{ what: 'COR Exact Harvest', change: '€10.00 a day, bidding down only', where: [{ name: 'Jackets' }] }])
    expect([list.filter((w) => w.group === 'keywords').map((w) => w.what), list.filter((w) => w.group === 'negatives').length, new Set(list.map((w) => w.id)).size]).toEqual([['a', 'b'], 4, 7])
  })
  it('each row in the money of its own market', () => {
    const uk = { ...waits('q2'), id: 'UK|p1|x', market: 'UK', currency: null, startBidCents: 130 }
    expect(writesOf([row({ ...waits('q1'), startBidCents: 130 }), row(uk)]).filter((w) => w.group === 'keywords').map((w) => w.change)).toEqual(['New exact keyword, €1.30', 'New exact keyword, £1.30'])
  })
  it('a question that makes a new campaign says its budget before the yes', () => {
    const plan = { kind: 'new' as const, how: 'new' as const, match: 'EXACT' as const, plan: { name: 'COR Harvest', adGroupName: 'COR 1', portfolio: null, dailyBudgetCents: 1250 } }
    expect(askLines([row({ ...waits('q1'), destination: plan })], null)[0]!.also!.tag).toBe('One yes: 3 changes, 1 is a new campaign, €12.50 a day')
  })
  it('one line for each question: how many searches and changes one yes sends; one that is out of date can only get a no', () => {
    const lines = askLines([row({ id: 'IT|p1|a', term: 'a', ...waits('q1') }), row({ id: 'IT|p1|b', term: 'b', ...waits('q1') }), row({ id: 'IT|p1|c', term: 'c', ...waits('q2', { stale: { why: 'The rule changed' } }) }), row({ ...done({ status: 'UNDO_PROPOSED' }), ...waits('u', { op: 'undo' }) })], null)
    expect(lines.map((l) => [l.id, l.name, l.group, l.also?.tag, l.effect, l.held])).toEqual([['q1', 'a and 1 more', 'r1', 'One yes: 2 searches, 4 changes', 'Exact, 2 blocks', null], ['q2', 'c', 'r1', 'One yes: 2 changes', 'Exact, 1 block', 'The rule changed']])
  })
})

describe('what is sent', () => {
  const asked: Array<[string, Record<string, unknown>]> = []
  afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })
  const stub = (answers: Record<string, unknown | [number, unknown]>) => vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => {
    const path = String(u).replace(/^.*\/api\//, ''); asked.push([path, JSON.parse(String(i?.body ?? '{}'))])
    const a = Object.entries(answers).find(([k]) => path.includes(k))?.[1] ?? {}, [status, body] = Array.isArray(a) ? a as [number, unknown] : [200, a]
    return new Response(JSON.stringify(body), { status })
  }))
  const plan = (over = {}) => ({ steps: [], items: [], blocked: [], totals: { items: 1, ok: 1, keywords: 1, enables: 0, sourceNegatives: 1, funnelNegatives: 0, campaigns: 0, portfolios: 0 }, planHash: 'hash-1234', approvals: { count: 1, codes: 0 }, raises: [], effect: '', ...over })

  it('one press looks, then asks with the plan it saw, and can be stopped until the server carries it out', async () => {
    stub({ 'harvest/preview': plan(), 'harvest/apply': { changeSetId: 'cs1', status: 'scheduled', expiresAt: null, executeAfter: soon(), approve: { ok: true } } })
    const out = await harvestNow([row()])
    expect(asked[1]).toEqual(['advertising/harvest/apply', { items: [{ candidateId: 'IT|p1|rain jacket', match: 'EXACT', shown: { bidCents: 52, adGroupId: 'g2', blocks: ['g1'] } }], planHash: 'hash-1234', approve: true, why: 'Harvested on the page Keyword harvest' }])
    expect(out).toMatchObject({ rows: { 'IT|p1|rain jacket': { ok: true, words: 'On its way' } }, queued: [{ queueId: 'own:cs1' }] })
  })
  it('a new campaign or a limit of your own never goes with one press', async () => {
    stub({ 'harvest/preview': plan({ totals: { ...plan().totals, campaigns: 1 } }) })
    expect(await harvestNow([row()])).toBe('look')
    stub({ 'harvest/preview': plan({ pastOwnLimits: [{ limit: 'bid', reason: 'over your highest bid' }] }) })
    expect(await harvestNow([row()])).toBe('look')
    expect(asked.some(([p]) => p.includes('apply'))).toBe(false)
  })
  it('🔴 a press sends what the row says; when it is another one by now nothing goes, and the row draws the new bid, which the next press sends', async () => {
    const now = cand({ startBidCents: 21, metrics: { ...cand().metrics, acosPct: 29 } })
    stub({ 'harvest/preview': plan(), 'harvest/apply': [409, { error: 'Changed since you looked. Nothing was sent. Look again.', changed: [now] }] })
    const read = [row(), row({ id: 'IT|p1|b' })], out = await harvestNow([read[0]!]) as Answer
    expect(out).toMatchObject({ rows: { 'IT|p1|rain jacket': { ok: false, words: 'Changed since you looked. Nothing was sent' } }, queued: [], codes: [] })
    const { newer } = afterAnswer(read, (r) => rowNow(r, out.changed)), list = linesNow(read, newer, NOW)
    expect(list.map((r) => [r.c.startBidCents, r.c.metrics.acosPct])).toEqual([[21, 29], [52, 15]])
    // The same reading in another list has it too; a later reading is newer than the answer.
    expect(linesNow(read.slice(0, 1).map((r) => ({ ...r })), newer, NOW)[0]!.c.startBidCents).toBe(21)
    expect(linesNow([row({ startBidCents: 33 })], newer, NOW)[0]!.c.startBidCents).toBe(33)
    stub({ 'harvest/preview': plan(), 'harvest/apply': { changeSetId: 'cs1', status: 'scheduled', executeAfter: soon() } })
    expect(await harvestNow([list[0]!])).toMatchObject({ rows: { 'IT|p1|rain jacket': { ok: true } } })
    expect((asked.at(-1)![1].items as Array<{ shown: unknown }>)[0]!.shown).toEqual({ bidCents: 21, adGroupId: 'g2', blocks: ['g1'] })
  })
  it('one search of a press moved: none goes, and each one says why', async () => {
    stub({ 'harvest/preview': plan(), 'harvest/apply': [409, { error: 'x', changed: [cand({ startBidCents: 21 })] }] })
    expect(await harvestNow([row(), row({ id: 'IT|p1|b' })])).toMatchObject({ rows: { 'IT|p1|rain jacket': { ok: false, words: 'Changed since you looked. Nothing was sent' }, 'IT|p1|b': { ok: false, words: 'Not sent: another search of this press changed. Press again' } }, queued: [] })
    // An older refusal brings no rows: its own words, for all of them.
    stub({ 'harvest/preview': plan(), 'harvest/apply': [409, { error: 'The plan moved.' }] })
    const old = await harvestNow([row(), row({ id: 'IT|p1|b' })])
    expect([old, 'changed' in (old as object)]).toMatchObject([{ rows: { 'IT|p1|b': { ok: false, words: 'The plan moved.' } } }, false])
  })
  it('what a row says of its press: a bid that is hidden is not said, and "Finish it" says only the place', () => {
    const hidden = cand(); delete (hidden as { startBidCents?: number }).startBidCents
    expect(shownRow(hidden)).toEqual({ adGroupId: 'g2', blocks: ['g1'] })
    expect(shownRow(cand({ destination: null, startBidCents: null, sources: [] }))).toEqual({ adGroupId: null, bidCents: null, blocks: [] })
    expect(shownRow(cand({ funnel: [{ campaign: { id: 'c3', name: 'Wide' }, adGroup: { id: 'g3', name: 'Broad' }, match: 'EXACT' }] }))).toEqual({ adGroupId: 'g2', bidCents: 52, blocks: ['g1', 'g3'] })
    expect(shownRow(cand({ ...done({ status: 'HALF_DONE' }), startBidCents: null }))).toEqual({ adGroupId: 'g2' })
  })
  it('🔴 "Finish it" sends the missing blocks; when its keyword would start again the person sees its bid first', async () => {
    const half = row({ ...done({ status: 'HALF_DONE' }), startBidCents: null }), step = (kind: string) => ({ i: 0, kind, candidateId: half.id, term: 'rain jacket' }), go = { 'harvest/apply': { changeSetId: 'cs1', status: 'scheduled', executeAfter: soon() } }
    for (const kind of ['keyword', 'enable']) { stub({ 'harvest/preview': plan({ steps: [step(kind)] }), ...go }); expect(await harvestNow([half])).toBe('look') }
    expect(asked.some(([p]) => p.includes('apply'))).toBe(false)
    stub({ 'harvest/preview': plan({ steps: [step('sourceNegative')] }), ...go })
    expect(await harvestNow([half])).toMatchObject({ rows: { [half.id]: { ok: true } } })
  })
  it('what the plan leaves out is refused with its reason and is not said to be on its way', async () => {
    stub({ 'harvest/preview': plan({ blocked: [{ candidateId: 'IT|p1|b', term: 'b', reason: 'It is protected' }] }), 'harvest/apply': { changeSetId: 'cs1', status: 'scheduled', executeAfter: soon() } })
    const out = await harvestNow([row({ id: 'a' }), row({ id: 'IT|p1|b' })])
    expect(out).toMatchObject({ rows: { a: { ok: true }, 'IT|p1|b': { ok: false, words: 'It is protected' } } })
  })
  it('one answer decides every search of a question, once; a no sends nothing to the shop', async () => {
    const two = [row({ id: 'x', ...waits('q1') }), row({ id: 'y', ...waits('q1') })]
    stub({ 'waiting/decide': { results: [{ approvalId: 'q1', ok: true, status: 'scheduled', executeAfter: soon() }] } })
    expect(await decideRows(two, true)).toMatchObject({ rows: { x: { ok: true }, y: { ok: true } }, queued: [{ queueId: 'ask:q1' }] })
    expect(asked[0]![1]).toEqual({ decisions: [{ approvalId: 'q1', decide: 'approve' }], stopWindow: 'person', pressId: expect.any(String) })
    const no = await decideRows(two, false)
    expect([no.rows, no.queued, asked[1]![1]]).toEqual([{ x: { ok: true, words: 'No, saved' }, y: { ok: true, words: 'No, saved' } }, [], { decisions: [{ approvalId: 'q1', decide: 'reject' }] }])
    expect(together([two[0]!], two)).toHaveLength(2)
  })
  it('a yes to many questions is one press: it stands once, with all its rows', async () => {
    const until = soon(), rows = [row({ id: 'x', ...waits('q1') }), row({ id: 'y', ...waits('q2') })]
    stub({ 'waiting/decide': { results: ['q1', 'q2'].map((approvalId) => ({ approvalId, ok: true, queued: [{ outboundQueueId: `o-${approvalId}`, stopUntil: until }] })), pressId: 'p1', stopUntil: until } })
    expect((await decideRows(rows, true)).queued).toMatchObject([{ queueId: 'press:p1', pressId: 'p1', rows: ['x', 'y'] }])
  })
  it('a yes to a rule goes at once, or can be stopped when the server names what it queued; a code is asked for', () => {
    expect(answered({ approvalId: 'a', ok: true, status: 'applied' }, true)).toMatchObject({ said: { ok: true }, queued: [] })
    expect(answered({ approvalId: 'a', ok: true, queued: [{ outboundQueueId: 'q9', stopUntil: soon() }] }, true).queued).toMatchObject([{ queueId: 'queue:q9' }])
    expect(answered({ approvalId: 'a', ok: false, code: 'mfa_required' }, true)).toMatchObject({ said: { ok: false }, code: true })
  })
  it('Stop: a yes waits again, what a person started is gone, too late is said', async () => {
    stub({ 'approvals/q1/undo': { ok: true } })
    expect(await stopOne('ask:q1')).toEqual({ ok: true, sent: false, words: 'Stopped. It waits for you again' })
    expect(asked).toHaveLength(1)
    stub({ 'approvals/cs1/undo': { ok: true }, 'waiting/decide': { results: [{ approvalId: 'cs1', ok: true }] } })
    expect(await stopOne('own:cs1')).toMatchObject({ ok: true, words: 'Stopped. Nothing was sent' })
    expect(asked.at(-1)).toMatchObject(['advertising/harvest/waiting/decide', { decisions: [{ approvalId: 'cs1', decide: 'reject' }] }])
    stub({ 'approvals/cs1/undo': [409, { error: 'too late: it is executing' }] })
    expect(await stopOne('own:cs1')).toEqual({ ok: false, sent: true, words: 'Too late to stop it: Amazon gets it now' })
  })
  it('🔴 Stop: no answer decides nothing, so it can be pressed again; a clear no has its reason', async () => {
    const lost = { ok: false, sent: false, again: true, words: 'Not stopped: no answer from Nexus. Press Stop again' }
    for (const id of ['ask:q1', 'own:cs1']) { stub({ undo: [500, { error: 'Internal server error' }] }); expect(await stopOne(id)).toEqual(lost); vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') })); expect(await stopOne(id)).toEqual(lost) }
    stub({ undo: [403, { error: 'Only its owner may do this' }] }); expect(await stopOne('ask:q1')).toMatchObject({ ok: false, sent: false, words: expect.stringMatching(/^Not stopped: /) })
  })
  it('take back names the harvests; a no that is closed cannot wait again, a no to a rule can', async () => {
    stub({ 'harvest/undo': { changeSetId: 'u1', status: 'scheduled', executeAfter: soon() }, 'suggestions/bulk': { ok: true, results: [{ id: 'r', kind: 'restore', ok: true }] } })
    expect(await undoRows([row(done())])).toMatchObject({ queued: [{ queueId: 'own:u1' }] })
    expect(asked[0]![1]).toMatchObject({ harvestIds: ['h1'], approve: true })
    expect(await askAgain([row({ id: 'rule', ...waits('r', { kind: 'rule-ask' }) }), row({ id: 'req', ...waits('q') })])).toMatchObject({ rule: { ok: true }, req: { ok: false } })
  })
})
