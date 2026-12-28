import { describe, expect, it } from 'vitest'

import { cardView, type TodayAnswer, type TodayCard } from '../today/todayModel'
import {
  ALL_EXCEPTIONS_HREF, asTodayCard, codeFilter, decideContext, defaultFixId, fixWords, exceptionsListRoute, isAllExceptions, listCards, listWords,
  readExceptionList, readExceptionWindow, skipFixId, windowCard, windowHref, windowNav, windowView,
} from './exceptionsModel'

/**
 * FBA v3 FW-22 — All exceptions (F35), the exception window (F36), the phone card (F43). Fixtures in the shapes of
 * GET /api/fba/inbound/automation/exceptions[/:id] (exceptions.service.ts) with the seed's story (scripts/isr2/seed-fba.mts:
 * one PENDING card per exception kind): the € per send card (€312.40 over €250, 7 SKUs, 216 u, 11 boxes) and the
 * hazmat card.
 */

const eurException = {
  code: 'EUR_PER_SEND', title: '€ per send', pass: false, state: 'STOP', override: 'OWNER', limit: 25_000, value: 31_240, skus: [], expiresAt: '2026-12-15T04:40:00.000Z',
  words: 'Stopped at the price: Amazon quoted €312.40; your limit is €250 a send (€62.40 over). Nothing was booked.',
  fixes: [
    { id: 'APPROVE_ONCE', kind: 'BOOK', words: 'Approve once · book €312.40', effect: 'this send only; the limit stays', who: 'OWNER', picked: true, insideLimits: false, comesWith: null },
    { id: 'SEND_LESS', kind: 'LATER', words: 'Send fewer cartons', effect: 'down to €250 or less', who: 'ROLE', picked: false, insideLimits: true, comesWith: 'Pallets are off for this market' },
    { id: 'RAISE_LIMIT', kind: 'RAISE_LIMIT', words: 'Raise the limit to €350', effect: 'Owner · counts from tonight', who: 'OWNER', picked: false, insideLimits: true, comesWith: null },
    { id: 'NOBODY', kind: 'ACCEPT', words: 'Let it through', effect: 'never', who: 'NEVER', picked: false, insideLimits: false, comesWith: null },
    { id: 'SKIP_TODAY', kind: 'SKIP_CARD', words: 'Skip today', effect: 'nothing is sent', who: 'ROLE', picked: false, insideLimits: true, comesWith: null },
  ],
}
const hazmatException = {
  code: 'HAZMAT', title: 'Hazmat', pass: false, state: 'STOP', override: 'NEVER', limit: null, value: null, skus: ['XAVIA-CHAIN-SPRAY'], expiresAt: null,
  words: 'XAVIA-CHAIN-SPRAY is dangerous goods: it never goes with a partnered carrier in the EU.',
  fixes: [
    { id: 'OWN_CARRIER', kind: 'QUOTE', words: 'Book our own carrier', effect: 'a person picks the carrier', who: 'ROLE', picked: true, insideLimits: null, comesWith: null },
    { id: 'LEAVE_OUT', kind: 'SKIP_LINES', words: 'Leave it out', effect: 'the rest is booked', who: 'ROLE', picked: false, insideLimits: null, comesWith: null },
  ],
}

const cardRaw = (over: Record<string, unknown> = {}) => ({
  proposalId: 'p-eur', version: '2026-12-14T01:12:00.000Z', ruleId: 'r-de', ruleName: 'DE · GALE', market: 'DE', from: { id: 'loc-main', code: 'IT-MAIN' },
  runDay: '2026-12-14', status: 'PENDING', skus: 7, units: 216, code: 'EUR_PER_SEND', title: '€ per send', state: 'STOP', override: 'OWNER',
  words: eurException.words, fixes: eurException.fixes, exceptions: [eurException, hazmatException], optionExpiresAt: '2026-12-15T04:40:00.000Z',
  exceptionAt: '2026-12-14T01:12:00.000Z', decision: null, ...over,
})

const windowRaw = (over: Record<string, unknown> = {}) => ({
  card: cardRaw(),
  proposal: {
    id: 'p-eur', ruleId: 'r-de', ruleName: 'DE · GALE', market: 'DE', from: { id: 'loc-main', code: 'IT-MAIN' }, runDay: '2026-12-14', status: 'PENDING',
    units: 216, skus: 7, worstBand: 'CRITICAL', planId: 'plan-9', createdAt: '2026-12-14T01:12:00.000Z',
    lines: [
      { productId: 'a', sku: 'GALE-JKT-RED-M', name: 'GALE jacket red M', cases: [{ unitsPerCase: 24, cases: 2 }], looseUnits: 0, units: 48, proposedUnits: 48, skipped: false, snapshot: { band: 'CRITICAL', cover: 3, need: 48, decision: 'SEND' } },
      { productId: 'b', sku: 'GALE-BOT-BLK-43', name: 'GALE boots 43', cases: [{ unitsPerCase: 12, cases: 2 }], looseUnits: 0, units: 24, proposedUnits: 24, skipped: false, snapshot: { band: 'OK', cover: 20, need: 24, decision: 'SEND' } },
      { productId: 'c', sku: 'GALE-GLV-RED-S', name: null, cases: [], looseUnits: 0, units: 0, proposedUnits: 12, skipped: true, skipReason: 'not listed', snapshot: null },
    ],
    cartons: { boxes: 11, kg: 88.4, m3: 0.62, heavyBoxes: 0, pallets: 0, problems: [], blocking: false, plan: null },
  },
  limits: {
    decisionId: 'd-eur', verdict: 'STOP', held: 8, total: 9,
    checks: [
      { code: 'EUR_PER_SEND', limit: 25_000, value: 31_240, pass: false, words: '€312.40 is over €250', override: 'OWNER' },
      { code: 'EUR_PER_MONTH', limit: 150_000, value: 95_880, pass: true, words: 'ok', override: 'OWNER' },
      { code: 'AMAZON_FEE', limit: 0, value: 0, pass: true, words: 'ok', override: 'NEVER' },
      { code: 'CAPACITY', limit: null, value: null, pass: null, words: 'not typed', override: 'ROLE' },
    ],
  },
  position: { index: 1, of: 2, prevId: null, nextId: 'p-fee' },
  comingLater: { carrierOptions: 'Amazon\'s placement and carrier options come with FB-17', booking: 'Approve once, book and void come with FB-17' },
  ...over,
})

const viewer = (owner: boolean): TodayAnswer['viewer'] => ({ mayEditLimits: owner, mayDecide: true, mayStop: true })
const todayWith = (cards: TodayCard[], owner = true): TodayAnswer => ({ viewer: viewer(owner), needsYou: { count: cards.length, cards, comingLater: {} } } as unknown as TodayAnswer)

describe('the address', () => {
  it('All exceptions is Today with ?exceptions=all; a card name opens the window over the same page', () => {
    expect(ALL_EXCEPTIONS_HREF).toBe('/fulfillment/outbound/fba?exceptions=all')
    expect(isAllExceptions('exceptions=all&code=HAZMAT')).toBe(true)
    expect(isAllExceptions('view=skus')).toBe(false)
    expect(codeFilter('exceptions=all&code=HAZMAT')).toBe('HAZMAT')
    expect(codeFilter('exceptions=all&code=toString')).toBeNull()
    expect(windowHref('exceptions=all', 'p-eur')).toBe('/fulfillment/outbound/fba?exceptions=all&exception=p-eur')
    expect(windowHref('view=skus&exception=p-old', 'p-eur')).toBe('/fulfillment/outbound/fba?view=skus&exception=p-eur')
    expect(exceptionsListRoute(null)).toBe('/api/fba/inbound/automation/exceptions?limit=100')
    expect(exceptionsListRoute('EUR_PER_SEND')).toBe('/api/fba/inbound/automation/exceptions?limit=100&code=EUR_PER_SEND')
  })
})

describe('a held fix says its why once', () => {
  it('the server already put the why in the effect: not repeated; else effect, then why', () => {
    expect(fixWords('one pallet · pallets are off for this market', 'Pallets are off for this market. Nothing is booked from here.')).toBe('one pallet · pallets are off for this market. Nothing is booked from here.')
    expect(fixWords('Owner · counts from tonight', 'Only the Owner picks this (a € limit).')).toBe('Owner · counts from tonight · Only the Owner picks this (a € limit).')
    expect(fixWords('nothing is sent', null)).toBe('nothing is sent')
  })
})

describe('the list (F35)', () => {
  it('reads the cards and the counts per kind; a refusal is the server\'s sentence', () => {
    const list = readExceptionList(200, { exceptions: [cardRaw(), { nope: true }], byCode: { EUR_PER_SEND: 1, HAZMAT: 'x' }, next: null })
    expect(list.cards.map((c) => c.proposalId)).toEqual(['p-eur'])
    expect(list.byCode).toEqual({ EUR_PER_SEND: 1 })
    expect(list.cards[0].fixes.map((f) => f.id)).toEqual(['APPROVE_ONCE', 'SEND_LESS', 'RAISE_LIMIT', 'NOBODY', 'SKIP_TODAY'])
    expect(() => readExceptionList(400, { error: 'code must be one of …' })).toThrow('code must be one of …')
    expect(() => readExceptionList(403, {})).toThrow('You may not see the FBA exceptions.')
  })

  it('a card is drawn as Today draws it: the limit that stopped it, the meter, a chip per exception', () => {
    const card = asTodayCard(readExceptionList(200, { exceptions: [cardRaw()] }).cards[0])
    const v = cardView(card, { heldReason: null, viewer: viewer(true) }, {})
    expect(v.title).toBe('IT-MAIN → Amazon DE')
    expect(v.pill).toBe('€ per send')
    expect(v.tone).toBe('danger')
    expect(v.meter).toMatchObject({ value: 31_240, limit: 25_000, over: '€62.40 over' })
    expect(v.chips.map((c) => c.label)).toEqual(['€ per send', 'Hazmat'])
    expect(v.href).toBe('/fulfillment/outbound/fba?exception=p-eur')
  })

  it('Today\'s own card wins (its checks, boxes, plan); the version and the decision follow the newer list', () => {
    const list = readExceptionList(200, { exceptions: [cardRaw({ version: 'v2' })] })
    const fromToday = { ...asTodayCard(list.cards[0], { boxes: 11, planId: 'plan-9' }), carrier: 'UPS partnered parcel' }
    fromToday.exception = { ...fromToday.exception, version: 'v1' }
    const [c] = listCards(list, todayWith([fromToday]))
    expect(c.carrier).toBe('UPS partnered parcel')
    expect(c.exception.version).toBe('v2')
    expect(listCards(list, null)[0].carrier).toBeNull()
    expect(listWords([c])).toBe('1 card · 1 stopped by a limit')
    expect(listWords([])).toBe('No send needs you: every limit held.')
  })

  it('before Today is read nobody decides; without the FBA role every fix is held with the page\'s reason', () => {
    expect(decideContext(null, null).heldReason).toBe('Reading who may decide…')
    expect(decideContext('No permission', todayWith([])).heldReason).toBe('No permission')
  })
})

describe('the window (F36)', () => {
  const w = readExceptionWindow(200, windowRaw())

  it('reads the card, the proposal, the cartons, every limit and "1 of 2"', () => {
    expect(w.card.proposalId).toBe('p-eur')
    expect(w.proposal?.planId).toBe('plan-9')
    expect(w.cartons?.boxes).toBe(11)
    expect(w.limits.checks).toHaveLength(4)
    expect(w.position).toEqual({ index: 1, of: 2, prevId: null, nextId: 'p-fee' })
    expect(() => readExceptionWindow(404, { error: 'This proposal has no exception' })).toThrow('This exception is not here')
  })

  it('the view: subtitle, tabs with counts, every limit as a chip, the note, the lines, Amazon\'s options when the server does not know them', () => {
    const v = windowView(w)
    expect(v.subtitle).toBe('Needs you · stopped by € per send · Amazon quoted the send')
    expect(v.tabs).toEqual([
      { id: 'overview', label: 'Overview' }, { id: 'lines', label: 'Lines', count: 2 }, { id: 'carrier', label: 'Placement and carrier' },
      { id: 'boxes', label: 'Boxes', count: 11 }, { id: 'limits', label: 'Limits' },
    ])
    expect(v.chips.map((c) => `${c.label}:${c.state}`)).toEqual(['€ per send:fail', '€ this month:ok', 'Fee €0:ok', 'Capacity:open'])
    expect(v.note).toBe('Every other limit held.')
    expect(v.also).toEqual(['Hazmat'])
    expect(v.linesTitle).toBe('Lines · 72 u in 11 boxes')
    expect(v.lines.map((l) => [l.sku, l.supply, l.pack, l.units, l.out])).toEqual([
      ['GALE-JKT-RED-M', 'Critical · FBA 3 d', '2 × 24', 48, null],
      ['GALE-BOT-BLK-43', 'OK · FBA 20 d', '2 × 12', 24, null],
      ['GALE-GLV-RED-S', null, '—', 0, 'Left out: not listed'],
    ])
    expect(v.optionsLater).toBe('Not known: Amazon\'s placement and carrier options come with FB-17')
    expect(v.limits[0]).toEqual({ code: 'EUR_PER_SEND', label: '€ per send', value: '€312.40', limit: '€250', state: 'Stopped', who: 'The Owner' })
    expect(v.limits[3]).toMatchObject({ value: '—', limit: '—', state: 'Not known', who: 'Anyone with the FBA role' })
  })

  it('the Owner: Book asks once (the plan is quoted), LATER held in the server\'s words, NEVER not offered, Skip today on the left', () => {
    const v = cardView(windowCard(w, todayWith([])), { heldReason: null, viewer: viewer(true) }, {})
    expect(v.fixes.map((f) => [f.id, f.action.kind])).toEqual([['APPROVE_ONCE', 'book'], ['SEND_LESS', 'held'], ['RAISE_LIMIT', 'decide'], ['SKIP_TODAY', 'decide']])
    expect(v.fixes[0].action).toEqual({ kind: 'book', planId: 'plan-9' })
    expect(v.fixes[1].action).toMatchObject({ reason: expect.stringContaining('Pallets are off for this market') })
    expect(defaultFixId(v.fixes)).toBe('APPROVE_ONCE')
    expect(skipFixId(v.fixes)).toBe('SKIP_TODAY')
  })

  it('a ROLE user: the Owner\'s fixes are held with why; the default fix is the first one they may press', () => {
    const v = cardView(windowCard(w, todayWith([], false)), { heldReason: null, viewer: viewer(false) }, {})
    expect(v.fixes.find((f) => f.id === 'RAISE_LIMIT')?.action).toEqual({ kind: 'held', reason: 'Only the Owner picks this (a € limit).' })
    expect(v.fixes.find((f) => f.id === 'APPROVE_ONCE')?.action.kind).toBe('held')
    expect(defaultFixId(v.fixes)).toBe('SKIP_TODAY')
  })

  it('a decided card holds every fix and says who decided', () => {
    const decided = readExceptionWindow(200, windowRaw({ card: cardRaw({ decision: { code: 'EUR_PER_SEND', fixId: 'RAISE_LIMIT', words: 'Raise the limit to €350', by: 'owner@x', at: 'z' } }) }))
    const v = cardView(windowCard(decided, todayWith([])), { heldReason: null, viewer: viewer(true) }, {})
    expect(v.decided).toBe('Decided by owner@x: Raise the limit to €350')
    expect(v.fixes.every((f) => f.action.kind === 'held')).toBe(true)
  })

  it('▲ / ▼: the list it came from; else the open cards around it ("Needs you · 2 of 3"); a decided card alone', () => {
    expect(windowNav('p2', { index: 9, of: 9, prevId: null, nextId: null }, ['p1', 'p2', 'p3'])).toEqual({ ids: ['p1', 'p2', 'p3'], offset: 0, total: 3, listLabel: 'All exceptions' })
    expect(windowNav('p2', { index: 2, of: 3, prevId: 'p1', nextId: 'p3' }, null)).toEqual({ ids: ['p1', 'p2', 'p3'], offset: 0, total: 3, listLabel: 'Needs you' })
    expect(windowNav('p1', { index: 1, of: 2, prevId: null, nextId: 'p2' }, null)).toEqual({ ids: ['p1', 'p2'], offset: 0, total: 2, listLabel: 'Needs you' })
    expect(windowNav('p5', { index: 5, of: 7, prevId: 'p4', nextId: 'p6' }, ['x'])).toEqual({ ids: ['p4', 'p5', 'p6'], offset: 3, total: 7, listLabel: 'Needs you' })
    expect(windowNav('p9', { index: null, of: 2, prevId: null, nextId: null }, null)).toEqual({ ids: ['p9'], offset: 0, total: 1, listLabel: null })
  })
})
