/** The changes of a copy: each one on the plan, in words, and back alone. Made-up names. */
import { describe, expect, it } from 'vitest'
import { changesOf, decide, fightsOf, linesOut, lookOf, putLine, setKeyed, setOut, verdictOf, type Plan, type PlanAnswer, type PlanEdits } from './edits'

const wordOf = (id: string, expression: string, o: object = {}) => ({ id, expression, expressionType: 'EXACT', kind: 'KEYWORD', bidCents: 50 as number | null, isNegative: false, negativeLevel: null, ...o })
const RIVAL = [{ campaignName: 'Beta old', campaignId: 'x' }]
const plan: Plan = {
  productToken: 'Beta', allowed: false, blockers: [], warnings: [], conflicts: [], excluded: { keywords: 0, negatives: 0, productTargets: 0, autoClauses: 0 }, totals: { campaigns: 2, adGroups: 2, positives: 4, negatives: 1, productAds: 2, dailyBudgetTotal: 10 },
  campaigns: [{ id: 'c0', role: 'r', name: 'Beta Exact', dailyBudget: 5, targetingType: 'MANUAL', biddingStrategy: null, placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 50 }], adGroups: [{ id: 'c0.g0', name: 'Main', defaultBidCents: 40, asins: ['B0B'], targets: [wordOf('l1', 'beta glove', { conflictsWith: RIVAL }), wordOf('l2', 'glove', { bidCents: null }), wordOf('l3', 'kids', { isNegative: true, bidCents: null })] }] },
    { id: 'c1', role: 'r', name: 'Beta Broad', dailyBudget: 5, targetingType: 'MANUAL', biddingStrategy: null, placementBidding: [], adGroups: [{ id: 'c1.g0', name: 'Main', defaultBidCents: 40, asins: ['B0B'], targets: [wordOf('l4', 'Beta Glove', { expressionType: 'BROAD', conflictsWith: RIVAL })] }] }],
}
const A: PlanAnswer = { plan, source: { orphanedInSource: 0 }, renames: [{ from: 'Alfa Exact', to: 'Beta Exact' }, { from: 'Alfa Broad', to: 'Beta Broad' }] }
const look = (e: PlanEdits, d = {}, a = A) => lookOf(a, e, d), line = (e: PlanEdits, id: string, d = {}) => look(e, d).lines.find((l) => l.id === id)!

describe('what the person sees', () => {
  it('a line without a bid shows the one of its ad group; what is left out stays to be put back', () => {
    expect(line({}, 'l2')).toMatchObject({ bidCents: null, paysCents: 40, out: false }); expect(line({ adGroupBids: [{ id: 'c0.g0', defaultBidCents: 70 }] }, 'l2').paysCents).toBe(70)
    const e = setOut({}, 'removedCampaigns', ['c0'], true); expect(look(e).campaigns[0]).toMatchObject({ out: true, from: 'Alfa Exact' }); expect(line(e, 'l1').out).toBe(true); expect(setOut(e, 'removedCampaigns', ['c0'], false)).toEqual({})
  })
  it('a line is written; a blocked one is never broad; the numbers that count are the server’s', () => {
    const e = putLine(putLine({}, line({}, 'l3'), { match: 'BROAD' }), line({}, 'l1'), { text: 'warm glove', bidCents: 61 })
    expect(line(e, 'l3')).toMatchObject({ match: 'PHRASE', changed: true }); expect(line(e, 'l1')).toMatchObject({ text: 'warm glove', bidCents: 61, rivals: null }); expect(verdictOf({ ...A, edited: { ...plan, allowed: true } })!.allowed).toBe(true); expect(verdictOf(A)).toBe(plan)
  })
  it('a word that was written or added gets its rivals from the second plan', () => {
    const e = putLine({ addedTargets: [{ adGroupId: 'c1.g0', expression: 'winter glove', expressionType: 'EXACT', bidCents: null }] }, line({}, 'l2'), { text: 'winter glove' })
    const l = look(e, {}, { ...A, edited: { ...plan, conflicts: [{ expression: 'Winter glove', existing: RIVAL, resolution: 'UNRESOLVED' }] } }).lines.filter((x) => x.rivals && x.text === 'winter glove'); expect(l.map((x) => x.id)).toEqual(['l2', 'add:c1.g0:0'])
  })
  it('own words are changed where they stand and go away for good', () => {
    const e: PlanEdits = { addedTargets: [{ adGroupId: 'c1.g0', expression: 'a', expressionType: 'EXACT' }, { adGroupId: 'c0.g0', expression: 'b', expressionType: 'EXACT' }, { adGroupId: 'c1.g0', expression: 'c', expressionType: 'EXACT' }] }, mine = look(e).lines.filter((l) => l.added), c = mine.find((l) => l.text === 'c')!
    expect(putLine(e, c, { bidCents: 9 }).addedTargets!.map((x) => x.bidCents)).toEqual([undefined, undefined, 9]); expect(linesOut(e, [c], true).addedTargets!.map((x) => x.expression)).toEqual(['a', 'b']); expect(linesOut(e, mine, true)).toEqual({})
  })
})
describe('a word that two campaigns would want', () => {
  it('is one question for all its lines, and holds the start until it is answered', () => {
    const [f, ...more] = fightsOf(look({})); expect(more).toEqual([]); expect(f).toMatchObject({ key: 'beta glove', open: true }); expect(f!.lines.map((l) => l.id)).toEqual(['l1', 'l4'])
    const out = decide({}, {}, [f!], 'skip'); expect(out).toEqual({ edits: { removedTargets: ['l1', 'l4'] }, decided: { 'beta glove': 'skip' } }); expect(fightsOf(look(out.edits, out.decided))[0]!.open).toBe(false)
    const kept = decide(out.edits, out.decided, [f!], 'accept'); expect(kept).toEqual({ edits: {}, decided: { 'beta glove': 'accept' } }); expect(fightsOf(look(kept.edits, kept.decided))[0]!.open).toBe(false); expect(decide(kept.edits, kept.decided, [f!], 'open')).toEqual({ edits: {}, decided: {} })
  })
  it('one line left out is not enough while the word is in another campaign', () => expect(fightsOf(look({ removedTargets: ['l1'] }))[0]!.open).toBe(true))
})
it('every change is said, and each one goes back alone', () => {
  let e: PlanEdits = { removedTargets: ['l2'], renamedCampaigns: [{ id: 'c0', name: 'Mine' }], campaignBudgets: [{ id: 'c0', dailyBudget: 6 }], campaignPlacements: [{ id: 'c0', placementBidding: [] }], targetBids: [{ id: 'l1', bidCents: 61 }, { id: 'l2', bidCents: 30 }], targetMatchTypes: [{ id: 'l1', expressionType: 'PHRASE' }], addedTargets: [{ adGroupId: 'c0.g0', expression: 'a', expressionType: 'EXACT', isNegative: true }] }
  e = setKeyed(e, 'adGroupBids', { id: 'c0.g0', defaultBidCents: 45 })
  const all = changesOf(plan, e, 'EUR')
  expect(all.map((c) => c.says)).toEqual(['“glove” left out', '“Beta Exact” → “Mine”', 'Budget of “Beta Exact” €5.00 → €6.00', 'Places of “Beta Exact”: nothing on top', 'Start bid of the ad group “Main” €0.40 → €0.45', '“beta glove”: Exact → Phrase', 'Bid of “beta glove” €0.50 → €0.61', 'Bid of “glove” the one of its ad group → €0.30', '“a” blocked in the ad group “Main”'])
  expect(all.find((c) => c.says.startsWith('Bid of “beta'))!.undo(e).targetBids).toEqual([{ id: 'l2', bidCents: 30 }]); expect(all.reduce((x, c) => c.undo(x), e)).toEqual({}); expect(new Set(all.map((c) => c.key)).size).toBe(all.length)
})
