import { describe, expect, it } from 'vitest'

import {
  amazonWords, approveLine, approvedWords, bandPill, bandSegments, bandSummary, cardSubline, changedLines, coverAfter, decidedThisWeek, draftFor,
  editBody, editStep, editedTotal, inboxOrder, keyAction, openCard, readApprove, readOpenDrafts, readProposal, readProposalList, readRuns,
  runLine, runwayProps, stepCard, waterfallSteps, type Edits, type Proposal,
} from './proposalsModel'

const snapshot = {
  band: 'CRITICAL', cover: 2, need: 594, ours: 6, decision: 'PROPOSE', reason: 'band CRITICAL',
  inputs: { speed: 12.4, settings: { packMode: 'CASE_AND_LOOSE', daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, keepBackDays: 14 }, amazonSays: null, fbaAvailable: 12 },
  result: { band: 'CRITICAL', need: 594, speed: 12.4, fbaCover: 2, keepBack: 0, limitedBy: 'WAREHOUSE', inOpenPlans: 3, fbaAvailable: 12, fbaInTransit: 24, warehouseFree: 6, inOpenPlansOrDrafts: 3 },
  steps: ['FBA in transit = max(Amazon 24, marked shipped 10) = 24', 'Send qty = 6 (1 × 6), capped by the warehouse'],
}
const raw = {
  id: 'p4', ruleId: 'r1', ruleName: 'GALE jackets → Amazon DE', runId: 'run7', market: 'DE', from: { id: 'loc', code: 'IT-MAIN' },
  runDay: '2026-12-13', status: 'PENDING', units: 9, skus: 2, worstBand: 'CRITICAL', planId: null, decidedByName: null, decidedAt: null,
  skipReason: null, expiresAt: '2026-12-16T06:00:00.000Z', createdAt: '2026-12-13T06:00:40.000Z',
  lines: [
    { productId: 'a', sku: 'GALE-L', name: 'GALE jacket', cases: [{ cases: 1, unitsPerCase: 6 }], units: 6, looseUnits: 0, proposedUnits: 6, skipped: false, snapshot },
    { productId: 'b', sku: 'GALE-S', name: 'GALE jacket', cases: [], units: 3, looseUnits: 3, proposedUnits: 3, skipped: false, snapshot: { ...snapshot, band: 'HIGH', cover: 6, need: 3, ours: 3, result: { ...snapshot.result, limitedBy: null, need: 3 } } },
    { productId: 'c', sku: 'GALE-X', cases: [], units: 2, looseUnits: 2, proposedUnits: 2, skipped: true, snapshot: null },
  ],
}
const p = readProposal(raw) as Proposal

describe('readers', () => {
  it('reads a card with its snapshot (inputs, result, steps)', () => {
    expect(p.fromCode).toBe('IT-MAIN')
    expect(p.lines).toHaveLength(3)
    const s = p.lines[0].snapshot!
    expect(s.speed).toBe(12.4)
    expect(s.fbaInTransit).toBe(24)
    expect(s.limitedBy).toBe('WAREHOUSE')
    expect(s.settings?.daysToAmazon).toBe(9)
    expect(s.steps).toHaveLength(2)
  })
  it('refuses junk and failed answers', () => {
    expect(readProposal({ id: 'x', status: 'NOPE' })).toBeNull()
    expect(readProposalList(500, {})).toBeNull()
    expect(readProposalList(200, { proposals: [raw], counts: { PENDING: 1 } })?.counts).toEqual({ PENDING: 1, OBSERVED: 0, APPROVED: 0, SKIPPED: 0, EXPIRED: 0 })
  })
  it('keeps only DRAFT plans as open drafts and finds the one for From → To', () => {
    const drafts = readOpenDrafts(200, { plans: [
      { id: 'd1', name: 'IT restock', status: 'DRAFT', market: 'DE', from: { code: 'IT-MAIN' }, skus: 2, units: 48 },
      { id: 'd2', name: '', status: 'CLOSED', market: 'DE', from: { code: 'IT-MAIN' } },
    ] })!
    expect(drafts.map((d) => d.id)).toEqual(['d1'])
    expect(draftFor(p, drafts)?.name).toBe('IT restock')
    expect(draftFor({ fromCode: 'IT-MAIN', market: 'FR' }, drafts)).toBeNull()
  })
  it('the server says which draft Approve fills: the newest, whatever the plan list has first', () => {
    const drafts = readOpenDrafts(200, { plans: [{ id: 'old', name: 'Draft IT-MAIN → Amazon DE', status: 'DRAFT', market: 'DE', from: { code: 'IT-MAIN' }, skus: 2, units: 48 }] })!
    const told = readProposal({ ...raw, goesInto: { id: 'new', name: 'Draft IT-MAIN → Amazon DE · 2', skus: 1, units: 10, older: 1 } })!
    expect(draftFor(told, drafts)).toEqual({ id: 'new', name: 'Draft IT-MAIN → Amazon DE · 2', fromCode: 'IT-MAIN', market: 'DE', skus: 1, units: 10 })
    expect(approveLine(told, draftFor(told, drafts))).toEqual({
      lead: '2 drafts are open for IT-MAIN → Amazon DE. Approve adds these lines to the newest one:', draftName: 'Draft IT-MAIN → Amazon DE · 2',
      tail: '(1 SKU, 10 units). Nothing goes to Amazon until a person presses Send there.',
    })
    // The server says that none is open: no draft of the list is guessed.
    expect(draftFor(readProposal({ ...raw, goesInto: null })!, drafts)).toBeNull()
  })
  it('reads an approve answer', () => {
    expect(readApprove(200, { planId: 'pl', added: ['a'], refused: [{ productId: 'b', code: 'ALREADY_IN_DRAFT' }] })).toEqual({ planId: 'pl', added: ['a'], refused: ['b'] })
    expect(readApprove(409, { planId: 'pl' })).toBeNull()
  })
})

describe('words', () => {
  it('says only what the server sent on the card line', () => {
    expect(cardSubline(p, 'Europe/Rome')).toBe('Rule "GALE jackets → Amazon DE" · 2 SKUs · 9 units · 1 case · run 13 Dec 07:00')
    expect(cardSubline(p, 'Europe/Rome', true)).toBe('2 SKUs · 9 units · 1 case')
  })
  it('names the open draft Approve adds to, or says a new one is made', () => {
    expect(approveLine(p, { id: 'd', name: 'IT restock', fromCode: 'IT-MAIN', market: 'DE', skus: 2, units: 48 }).tail).toContain('(2 SKUs, 48 units)')
    expect(approveLine(p, null).lead).toBe('Approve makes a new draft for IT-MAIN → Amazon DE.')
  })
  it('sums the newest run day into the run line', () => {
    const runs = readRuns(200, { runs: [
      { id: '1', ruleId: 'a', level: 'PROPOSE', runDay: '2026-12-13', status: 'DONE', startedAt: '2026-12-13T05:30:00.000Z', counts: { looked: 30, proposals: 2, skipped: 2, inDraft: 1 } },
      { id: '2', ruleId: 'b', level: 'OBSERVE', runDay: '2026-12-13', status: 'DONE', startedAt: '2026-12-13T05:30:00.000Z', counts: { looked: 12, proposals: 1 } },
      { id: '3', ruleId: 'a', level: 'PROPOSE', runDay: '2026-12-12', status: 'DONE', counts: { looked: 99, proposals: 9 } },
    ] })
    expect(runLine(runs, 'Europe/Rome')).toEqual({ when: '13 Dec 06:30', parts: ['2 rules', '42 SKUs checked', '2 proposals', '1 watch only', '2 skipped', '1 already in a draft'] })
    expect(runLine([], 'Europe/Rome')).toBeNull()
    // Snoozed SKUs are told apart from the skipped ones, and a stock-out among them is said.
    const sleepy = readRuns(200, { runs: [{ id: '1', ruleId: 'a', level: 'PROPOSE', runDay: '2026-12-13', status: 'DONE', startedAt: '2026-12-13T05:30:00.000Z', counts: { looked: 30, proposals: 0, skipped: 3, snoozed: 2, snoozedOut: 1 } }] })
    expect(runLine(sleepy, 'Europe/Rome')!.parts).toEqual(['1 rule', '30 SKUs checked', '0 proposals', '1 skipped', '2 snoozed (1 sold out)'])
  })
  it('band strip: the one ladder Critical · Low · OK (Low = High + Reorder) and "18 low or critical"', () => {
    const bands = { CRITICAL: 4, HIGH: 6, REORDER: 8, OK: 24 }
    expect(bandSegments(bands).map((s) => [s.id, s.label, s.value, s.tone])).toEqual([['critical', 'Critical', 4, 'bad'], ['low', 'Low', 14, 'warn'], ['ok', 'OK', 24, 'good']])
    expect(bandSummary(bands)).toEqual({ total: 42, below: 18, belowWords: '18 low or critical' })
    expect(bandSummary({ CRITICAL: 0, HIGH: 0, REORDER: 0, OK: 3 }).belowWords).toBeNull()
    expect(bandPill('HIGH')).toEqual({ words: 'Low', tone: 'warning' })
    expect(bandPill('REORDER')).toEqual({ words: 'Low', tone: 'warning' })
    expect(bandPill('OK')).toEqual({ words: 'OK', tone: 'success' })
  })
  it('Amazon says is advice: not read, or stale after 7 days', () => {
    expect(amazonWords(p.lines[0], 6, new Date()).text).toBe('Ours 6 · Amazon says: not read')
    const line = { ...p.lines[0], snapshot: { ...p.lines[0].snapshot!, amazonSays: { qty: 80, asOf: '2026-12-01T00:00:00Z' } } }
    expect(amazonWords(line, 4, new Date('2026-12-14T00:00:00Z'))).toEqual({ text: 'You 4 · ours 6 · Amazon says 80 (stale)', short: 'ours 6 · Amazon says 80 (stale)', says: 80, stale: true })
  })
})

describe('maths', () => {
  it('cover after = (at Amazon + on the way + units) ÷ speed, floored', () => {
    expect(coverAfter(p.lines[0].snapshot, 6)).toBe(3)
    expect(coverAfter(null, 6)).toBeNull()
  })
  it('waterfall adds up to the need, then steps to Ours and You', () => {
    const steps = waterfallSteps(p.lines[0], 4)!
    expect(steps.map((s) => [s.id, s.amount])).toEqual([
      ['speed', 633], ['fba', -12], ['transit', -24], ['plans', -3], ['need', 594], ['pack', -588], ['ours', 6], ['you', -2], ['youTotal', 4],
    ])
    expect(steps.find((s) => s.id === 'pack')?.label).toBe('− Capped by the warehouse')
    // One form with the SKU window: '−' rows, '= Need', '= Ours', '= You'.
    expect(steps.filter((s) => s.kind === 'total').every((s) => s.label.startsWith('= '))).toBe(true)
  })
  it('runway: on hand counts in transit, the send lands after the days to Amazon, the cap is drawn', () => {
    const r = runwayProps(p.lines[0], 6, 'IT-MAIN')!
    expect(r.onHand).toBe(36)
    expect(r.send.arriveDay).toBe(9)
    expect(r.targetDays).toBe(51)
    expect(r.cap).toEqual({ units: 6, reason: 'IT-MAIN free 6' })
    expect(r.send.units).toBe(6 + 36)
    expect(runwayProps(p.lines[1], 3, 'IT-MAIN')?.cap).toBeNull()
  })
})

describe('edits', () => {
  const edits: Edits = { a: { units: 6, chip: null, other: '' }, b: { units: 1, chip: null, other: '' } }
  it('a changed line needs a reason before the PATCH body exists', () => {
    expect(changedLines(p, edits).map((c) => c.line.sku)).toEqual(['GALE-S'])
    expect(editBody(p, edits)).toBeNull()
    expect(editBody(p, { ...edits, b: { units: 1, chip: 'Other', other: '  ' } })).toBeNull()
    expect(editBody(p, { ...edits, b: { units: 1, chip: 'Other', other: 'Promo ends 20 Dec' } })).toEqual({ lines: [{ productId: 'b', units: 1, reason: 'Promo ends 20 Dec' }] })
    expect(editedTotal(p, edits)).toBe(7)
  })
  it('steps by the case size only for whole cases', () => {
    expect(editStep(p.lines[0])).toBe(1)
    const caseOnly = { ...p.lines[0], snapshot: { ...p.lines[0].snapshot!, settings: { ...p.lines[0].snapshot!.settings!, packMode: 'CASE_ONLY' } } }
    expect(editStep(caseOnly)).toBe(6)
  })
})

describe('inbox', () => {
  it('worst band first, then units; the open card; J / K', () => {
    const cards = [{ id: 'x', worstBand: 'HIGH', units: 72, status: 'PENDING' }, { id: 'y', worstBand: 'CRITICAL', units: 4, status: 'PENDING' }, { id: 'z', worstBand: 'HIGH', units: 90, status: 'OBSERVED' }] as const
    const order = inboxOrder(cards)
    expect(order.map((c) => c.id)).toEqual(['y', 'z', 'x'])
    expect(openCard(order, null)).toBe('y')
    expect(openCard(order, 'x')).toBe('x')
    expect(openCard(order, 'gone')).toBe('y')
    expect(stepCard(['y', 'z', 'x'], 'y', 1)).toBe('z')
    expect(stepCard(['y', 'z', 'x'], 'y', -1)).toBe('y')
    expect(keyAction('J')).toBe('next')
    expect(keyAction('q')).toBeNull()
  })
  it('decided this week counts by decidedAt (expired by expiresAt)', () => {
    const now = new Date('2026-12-14T12:00:00Z')
    const at = (d: string) => ({ ...p, decidedAt: d, expiresAt: d })
    expect(decidedThisWeek({ APPROVED: [at('2026-12-13T00:00:00Z'), at('2026-11-01T00:00:00Z')], SKIPPED: [at('2026-12-10T00:00:00Z')], EXPIRED: [at('2026-12-12T00:00:00Z')] }, now))
      .toEqual({ approved: 1, skipped: 1, expired: 1 })
  })
  it('approved card: the refused SKUs are said', () => {
    const approved = { ...p, status: 'APPROVED' as const, planId: 'pl', decidedByName: 'S. Demo', decidedAt: '2026-12-14T07:12:00Z' }
    const w = approvedWords(approved, { planId: 'pl', added: ['a'], refused: ['b'] }, { id: 'pl', name: 'IT restock 12-12', fromCode: 'IT-MAIN', market: 'DE', skus: 3, units: 54 }, 'Europe/Rome', 'S. Demo')
    expect(w.banner.tone).toBe('warning')
    expect(w.banner.title).toBe('1 of 2 lines added · GALE-S was already in an open draft')
    expect(w.title).toBe('Draft IT restock 12-12 · 54 units')
    const ok = approvedWords(approved, { planId: 'pl', added: ['a', 'b'], refused: [] }, null, 'Europe/Rome', 'S. Demo')
    expect(ok.banner.tone).toBe('success')
    expect(ok.line).toContain('Approved by S. Demo')
    // Nobody's name is known: a person, never "you" and never an e-mail.
    expect(approvedWords(approved, null, null, 'Europe/Rome', null).line).toContain('Approved by a person')
  })
})
