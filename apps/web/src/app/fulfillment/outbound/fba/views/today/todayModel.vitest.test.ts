import { FBA_EXCEPTION_CODES } from '@nexus/shared/fba-exceptions'
import { describe, expect, it } from 'vitest'

import {
  capacityViews, cardView, coverViews, decideBody, decideOutcome, lastNightView, levelChoices, levelPill, lowLines, lowPress, needsCount, needsYouWords,
  nextRunItems, nextRunWhen, noRunWords, openFixHref, parseToday, phoneLine, readAgesWords, rulesLevelWords, sendView, todayStates,
  type TodayAnswer, type TodayCard, type TodayLow, type TodaySend,
} from './todayModel'

/**
 * FBA v3 FW-20 — Today (boards F30, F31, F42). Fixtures in the shapes of GET /api/fba/inbound/automation/today
 * (today.service.ts) with the seed's story (scripts/isr2/seed-fba.mts): the € per send card (€312.40 over €250) and
 * the Amazon fee card, AUTO month €420 of €1,500, 30 nights, the booking fields still in `comingLater`; FW-20b: what
 * FB-17 fills (booked, void windows, the stop, Book on a quoted card).
 */
const TZ = 'Europe/Rome'
// Mon 14 Dec 2026 08:31 in Rome.
const NOW = Date.parse('2026-12-14T07:31:00Z')

const LATER_NEEDS = { carrier: 'The carrier quote comes with booking (FB-17)', optionExpiresAt: 'Amazon option expiry is stored from FB-17' }

function eurCard(over: Partial<TodayCard> = {}): TodayCard {
  return {
    proposalId: 'p-eur', decisionId: 'd-eur', ruleId: 'r-de', ruleName: 'DE · GALE', market: 'DE', from: { id: 'loc-main', code: 'IT-MAIN' },
    runDay: '2026-12-14', skus: 7, units: 216, boxes: 11, carrier: null, verdict: 'STOP', level: 'AUTO',
    failing: [{ code: 'EUR_PER_SEND', limit: 25_000, value: 31_240, pass: false, words: '€312.40 is over the €250 a send limit', override: 'OWNER' }],
    held: 7, total: 8, words: '€312.40 is over the €250 a send limit', estimateCents: 31_240, optionExpiresAt: null, decidedAt: '2026-12-14T01:12:00Z',
    exception: {
      code: 'EUR_PER_SEND', title: '€ per send', state: 'STOP', override: 'OWNER',
      words: 'Stopped at the price: Amazon quoted €312.40. Your limit is €250 a send. Nothing was booked.',
      fixes: [
        { id: 'APPROVE_ONCE', kind: 'BOOK', words: 'Approve once · book €312.40', effect: 'this send only; the limit stays · void free until Amazon\'s deadline', who: 'OWNER', picked: true, insideLimits: false, comesWith: null },
        { id: 'SET_UNITS', kind: 'SET_UNITS', words: 'Send 2 cartons less · €241.10', effect: '7 SKUs · 168 u · cover 44 d, not 51 d', who: 'ROLE', picked: false, insideLimits: true, comesWith: null },
        { id: 'RAISE_LIMIT', kind: 'RAISE_LIMIT', words: 'Raise the limit to €350', effect: 'Owner · counts from tonight', who: 'OWNER', picked: false, insideLimits: true, comesWith: null },
      ],
      exceptions: [{ code: 'EUR_PER_SEND', title: '€ per send', state: 'STOP', words: '…' }],
      version: '2026-12-14T01:12:00.000Z', decision: null, exceptionAt: '2026-12-14T01:12:00Z',
    },
    ...over,
  }
}

function feeCard(): TodayCard {
  return {
    ...eurCard(),
    proposalId: 'p-fee', ruleId: 'r-it', ruleName: 'IT · every brand', market: 'IT', skus: 5, units: 168, boxes: 7, estimateCents: 7_120,
    failing: [{ code: 'AMAZON_FEE', limit: 0, value: 1_368, pass: false, words: 'Amazon asks €0.38 a unit', override: 'NEVER' }],
    exception: {
      code: 'AMAZON_FEE_NONZERO', title: 'Amazon fee', state: 'STOP', override: 'NEVER', words: 'Amazon asks €0.38 a unit to bag 36 helmets.',
      fixes: [
        { id: 'SET_PREP_OWNER', kind: 'SET_PREP_OWNER', words: 'We prep them · €0', effect: 'sets prep owner = us for 2 SKUs', who: 'ROLE', picked: true, insideLimits: true, comesWith: null },
        { id: 'ACCEPT', kind: 'ACCEPT', words: 'Accept €13.68 once', effect: '36 u × €0.38 Amazon prep', who: 'NEVER', picked: false, insideLimits: false, comesWith: null },
        { id: 'OPEN_LISTING', kind: 'OPEN', words: 'Open the SKU', effect: 'its prep owner', who: 'ROLE', picked: false, insideLimits: null, comesWith: null, page: 'LISTING' },
      ],
      exceptions: [], version: 'v-fee', decision: null, exceptionAt: null,
    },
  }
}

function answer(over: Partial<TodayAnswer> = {}): TodayAnswer {
  return {
    generatedAt: '2026-12-14T07:31:00Z',
    needsYou: { count: 2, cards: [eurCard(), feeCard()], sends: [], comingLater: LATER_NEEDS },
    low: { skus: 0, units: 0, productIds: [], noOwnStock: 0, notWorkedOut: 0, notRead: 0 },
    lastNight: {
      night: '2026-12-14',
      runs: { count: 3, done: 3, skipped: 0, failed: 0, skipReasons: [] },
      looked: 42,
      cards: { pending: 2, observed: 1 },
      verdicts: { PASS: 2, STOP: 2, NEEDS_PERSON: 0 },
      booked: { count: null, byAuto: null, byPerson: null },
      spentSinceRunCents: null,
      monthUsedCents: 42_000, monthLimitCents: 150_000,
      voidWindowsOpen: null,
      watchedOnly: { rules: 1, sends: [{ ruleId: 'r-es', ruleName: 'ES · MOSS', market: 'ES', units: 22, skus: 1 }] },
      comingLater: { booked: 'Auto books sends from FB-17; until then every card waits for a person', spentSinceRunCents: 'Nothing is spent before Auto books (FB-17)', voidWindowsOpen: 'Void windows come with booking (FB-17)' },
    },
    coverByMarket: {
      markets: [
        { market: 'DE', skus: 12, levels: { OUT: 1, CRITICAL: 2, LOW: 4, OK: 5, OVER: 0 }, medianCoverDays: 19, nextLanding: null },
        { market: 'IT', skus: 20, levels: { OUT: 0, CRITICAL: 2, LOW: 3, OK: 14, OVER: 1 }, medianCoverDays: 38.4, nextLanding: { units: 204, fc: 'MXP5', date: '2026-12-17' } },
      ],
      warnings: [], disabled: null,
    },
    capacity: {
      markets: [{ market: 'IT', month: '2026-12', typed: true, enteredAt: '2026-12-01T09:00:00Z', staleDays: 13, stale: false, types: [{ type: 'STANDARD', limitM3: 25, atAmazonM3: null, bookedLastNightM3: null, leftM3: null }] }],
      comingLater: { atAmazonM3: 'Nexus has no source for the m³ at Amazon yet', bookedLastNightM3: 'Auto books sends from FB-17', leftM3: 'Needs the m³ at Amazon' },
    },
    nextRun: {
      runAt: '02:00', nextRunAt: '2026-12-15T01:00:00Z', kill: false, onLowStock: { on: true, why: null },
      level: { business: 'AUTO', autoSwitch: true, rules: { OFF: 1, WATCH: 1, PROPOSE: 0, AUTO: 2 } },
      parcels: 'Parcels: Auto books only when a working day starts inside the 24 h void window.',
      pallets: 'Pallets: always a person (Propose) until the first live pallet plan.',
      comingLater: { booking: 'Auto books sends from FB-17' },
    },
    viewer: { mayEditLimits: true, mayDecide: true, mayStop: true },
    readAges: { fbaStockAt: '2026-12-14T00:40:00Z', fbaStockHours: 6.8, restockAt: null, salesDay: '2026-12-13', runAt: '2026-12-14T01:00:00Z', comingLater: { restockAt: 'The run does not store the restock report age yet' } },
    ...over,
  }
}

const OWNER = { heldReason: null, viewer: { mayEditLimits: true, mayDecide: true, mayStop: true } }
const ROLE = { heldReason: null, viewer: { mayEditLimits: false, mayDecide: true, mayStop: false } }

import { checkLabel as auditLabel } from './todayModel'

describe('the read', () => {
  it('takes Today\'s shape (bare or under data), refuses anything else', () => {
    expect(parseToday(answer())?.needsYou.count).toBe(2)
    expect(parseToday({ data: answer() })?.nextRun.runAt).toBe('02:00')
    expect(parseToday({ ok: false, error: 'x' })).toBeNull()
    expect(parseToday(null)).toBeNull()
  })

  it('read ages: FBA stock time today, sales day; the restock age only when the run stored it', () => {
    expect(readAgesWords(answer().readAges, NOW, TZ)).toBe('FBA stock read 01:40 · sales to 13 Dec')
    // The newest read wins over the one the run used: partial and failed are said.
    expect(readAgesWords(answer().readAges, NOW, TZ, { at: '2026-12-14T02:00:00Z', failed: false, missed: ', 2 SKUs not read' })).toBe('FBA stock read 03:00, 2 SKUs not read · sales to 13 Dec')
    expect(readAgesWords(answer().readAges, NOW, TZ, { at: null, failed: true, missed: '' })).toBe('FBA stock read failed · sales to 13 Dec')
    expect(readAgesWords({ ...answer().readAges, restockAt: '2026-12-14T03:00:00Z' }, NOW, TZ)).toBe('FBA stock read 01:40 · Restock report 04:00 · sales to 13 Dec')
    expect(readAgesWords({ fbaStockAt: null, fbaStockHours: null, restockAt: null, salesDay: null, runAt: null, comingLater: {} }, NOW, TZ)).toBeNull()
  })
})

describe('the header level', () => {
  it('one pill: Auto within limits success, Watch neutral, Propose info, the stop danger', () => {
    expect(levelPill('AUTO', false)).toEqual({ words: 'Automation: Auto within limits', tone: 'success' })
    expect(levelPill('WATCH', false)).toEqual({ words: 'Automation: Watch', tone: 'neutral' })
    expect(levelPill('OBSERVE', false)).toEqual({ words: 'Automation: Watch', tone: 'neutral' })
    expect(levelPill('PROPOSE', false)).toEqual({ words: 'Automation: Propose', tone: 'info' })
    expect(levelPill('AUTO', true)).toEqual({ words: 'Automation: stopped', tone: 'danger' })
  })

  it('the level menu: the current level, the server switch and Owner-only are held with why; up asks first', () => {
    const owner = levelChoices({ level: 'PROPOSE', ceiling: 'AUTO', autoSwitch: true, isOwner: true, heldReason: null })
    expect(owner.map((c) => [c.level, c.heldReason, c.needsConfirm])).toEqual([
      ['OFF', null, false], ['WATCH', null, false], ['PROPOSE', 'The level now', false], ['AUTO', null, true],
    ])
    const noAuto = levelChoices({ level: 'WATCH', ceiling: 'PROPOSE', autoSwitch: false, isOwner: true, heldReason: null })
    expect(noAuto.find((c) => c.level === 'AUTO')?.heldReason).toBe('This server lets it go no higher than Propose')
    expect(levelChoices({ level: 'WATCH', ceiling: 'AUTO', autoSwitch: false, isOwner: true, heldReason: null }).find((c) => c.level === 'AUTO')?.heldReason)
      .toBe('Auto within limits is switched off on this server')
    expect(levelChoices({ level: 'OFF', ceiling: 'AUTO', autoSwitch: true, isOwner: false, heldReason: null }).every((c) => c.heldReason !== null)).toBe(true)
  })

})

describe('Needs you', () => {
  it('a card as F30: title, rule line, the limit meter with its over words, failing chips and held count', () => {
    const v = cardView(eurCard(), OWNER, LATER_NEEDS)
    expect(v.href).toBe('/fulfillment/outbound/fba?exception=p-eur')
    expect(v.title).toBe('IT-MAIN → Amazon DE')
    expect(v.sub).toBe('Rule "DE · GALE" · 7 SKUs · 216 u · 11 boxes')
    expect(v.tone).toBe('danger')
    expect(v.pill).toBe('€ per send')
    expect(v.meter).toMatchObject({ value: 31_240, limit: 25_000, limitLabel: 'Limit €250', words: '€312.40 · limit €250 a send', over: '€62.40 over' })
    expect(v.chips).toEqual([{ code: 'EUR_PER_SEND', label: '€ per send', state: 'fail' }])
    expect(v.heldWords).toBe('7 of 8 checks held')
    // Amazon's option end is not known: the server's reason.
    expect(v.expiry).toEqual({ at: null, later: 'Amazon option expiry is stored from FB-17' })
  })

  it('fixes: a booking asks once on a quoted card, waits for the quote otherwise; the Owner decides a raise, the role only its own fixes', () => {
    const owner = cardView(eurCard(), OWNER, LATER_NEEDS).fixes
    expect(owner.map((f) => [f.id, f.primary, f.action.kind])).toEqual([['APPROVE_ONCE', true, 'held'], ['SET_UNITS', false, 'decide'], ['RAISE_LIMIT', false, 'decide']])
    expect(owner[0].action).toEqual({ kind: 'held', reason: 'Amazon has not quoted this send yet: pick "Get the carrier quote" first.' })
    // Amazon quoted it (FB-17 planId): Book opens its dialog, naming the € before the decide.
    expect(cardView(eurCard({ planId: 'plan-9', voidableUntil: '2026-12-15T07:31:00Z' }), OWNER, LATER_NEEDS).fixes[0].action).toEqual({ kind: 'book', planId: 'plan-9' })
    // A € over a limit is the Owner's: the role sees Book held with why.
    expect(cardView(eurCard({ planId: 'plan-9' }), ROLE, LATER_NEEDS).fixes[0].action).toEqual({ kind: 'held', reason: 'Only the Owner picks this (a € limit).' })
    // Pallets are off for the market: held with the server's sentence.
    const pallet = eurCard({ exception: { ...eurCard().exception, fixes: [{ id: 'BOOK_PALLET', kind: 'LATER', words: 'Book 1 pallet', effect: 'x', who: 'ROLE', picked: false, insideLimits: null, comesWith: 'Pallets are off for this market: the Owner has not confirmed them' }] } })
    expect(cardView(pallet, OWNER, LATER_NEEDS).fixes[0].action).toEqual({ kind: 'held', reason: 'Pallets are off for this market: the Owner has not confirmed them. Nothing is booked from here.' })
    const role = cardView(eurCard(), ROLE, LATER_NEEDS).fixes
    expect(role.find((f) => f.id === 'RAISE_LIMIT')?.action).toEqual({ kind: 'held', reason: 'Only the Owner picks this (a € limit).' })
    expect(role.find((f) => f.id === 'SET_UNITS')?.action.kind).toBe('decide')
    // No FBA permission: every decide is held with the page's reason.
    expect(cardView(eurCard(), { ...OWNER, heldReason: 'No permission' }, LATER_NEEDS).fixes[1].action).toEqual({ kind: 'held', reason: 'No permission' })
  })

  it('the Amazon fee card: amber, no meter (fee has no "over"), NEVER fixes not offered (FW-22), OPEN fixes link', () => {
    const v = cardView(feeCard(), OWNER, LATER_NEEDS)
    expect(v.tone).toBe('warning')
    expect(v.pill).toBe('Amazon fee')
    expect(v.fixes.map((f) => [f.id, f.action.kind])).toEqual([['SET_PREP_OWNER', 'decide'], ['OPEN_LISTING', 'link']])
    expect(v.fixes[1].action).toEqual({ kind: 'link', href: '/fulfillment/outbound/fba?view=skus' })
    expect(openFixHref('FBA_SETTINGS', feeCard())).toBe('/fulfillment/outbound/fba?view=rules&rule=settings')
    expect(openFixHref('RULE', feeCard())).toBe('/fulfillment/outbound/fba?view=rules&rule=r-it')
  })

  it('a decided card says so and holds its fixes; the decide body sends code, fix and version', () => {
    const decided = eurCard({ exception: { ...eurCard().exception, decision: { code: 'EUR_PER_SEND', fixId: 'SET_UNITS', words: 'Send 2 cartons less', by: 'anna@x', at: 'z' } } })
    const v = cardView(decided, OWNER, LATER_NEEDS)
    expect(v.decided).toBe('Decided by anna@x: Send 2 cartons less')
    expect(v.fixes[1].action).toEqual({ kind: 'held', reason: 'Decided: Send 2 cartons less' })
    expect(decideBody(eurCard(), 'SET_UNITS')).toEqual({ code: 'EUR_PER_SEND', fixId: 'SET_UNITS', version: '2026-12-14T01:12:00.000Z' })
    // A BOOK fix sends the € its dialog named back (another € on the server → 409, nothing booked).
    expect(decideBody(eurCard(), 'APPROVE_ONCE', 31_240)).toEqual({ code: 'EUR_PER_SEND', fixId: 'APPROVE_ONCE', version: '2026-12-14T01:12:00.000Z', expectCents: 31_240 })
  })

  it('the section words', () => {
    // With sends the words count both: a send may be booked already.
    expect(needsYouWords([], [send()])).toBe('1 send waits for you')
    expect(needsYouWords([], [send(), send()])).toBe('2 sends wait for you')
    expect(needsYouWords([eurCard()], [send(), send()])).toBe('1 proposal and 2 sends wait for you')
    expect(needsYouWords([eurCard(), feeCard()])).toBe('stopped by a limit last night · nothing was booked for these')
    expect(needsYouWords([eurCard(), { ...feeCard(), verdict: 'NEEDS_PERSON' }])).toBe('1 stopped by a limit · 1 wait for a person · nothing was booked for these')
  })

  it('decide answers: ok, a 409 says someone decided (Load the new numbers), COMES_LATER and 403 are refusals, no answer is unknown', () => {
    expect(decideOutcome(200, { ok: true }).kind).toBe('ok')
    expect(decideOutcome(409, { code: 'CONFLICT', error: 'Someone decided this exception at 08:29.' })).toEqual({ kind: 'conflict', words: 'Someone decided this exception at 08:29. Your fix was not applied. Nothing else changed.' })
    expect(decideOutcome(409, { code: 'COMES_LATER', error: 'comes with FB-17' }).kind).toBe('refused')
    expect(decideOutcome(403, { error: 'Only the Owner picks "Raise"' })).toEqual({ kind: 'refused', words: 'Only the Owner picks "Raise" Nothing was changed.' })
    expect(decideOutcome(null, null).kind).toBe('unknown')
  })
})

const send = (over: Partial<TodaySend> = {}): TodaySend => ({
  planId: 'plan-1', status: 'WAITING_FOR_CHOICE', pricesEnded: false, amazonShowsShipped: false, market: 'IT', from: 'IT-MAIN', skus: 4, units: 36,
  since: '2026-12-14T04:31:00Z', words: null, ...over,
})

describe('Needs you: the sends that wait for a person (easy send slice 7)', () => {
  it('a send names its way, its units and how long it waits, and opens its window', () => {
    expect(sendView(send(), NOW)).toEqual({
      id: 'plan-1', href: '/fulfillment/outbound/fba?view=shipments&plan=plan-1', title: 'IT-MAIN → Amazon IT', sub: '4 SKUs · 36 u · waits 3 h',
      tone: 'warning', pill: 'Price ready', flag: 'Amazon\'s price is ready. Nothing is booked yet.', action: 'See the price',
    })
    expect(sendView(send({ from: null, market: null, since: null, skus: 1 }), NOW)).toMatchObject({ title: 'Own stock → Amazon', sub: '1 SKU · 36 u' })
  })

  it('each state says the next act', () => {
    const say = (over: Partial<TodaySend>) => { const v = sendView(send(over), NOW); return [v.pill, v.flag, v.action] }
    expect(say({ status: 'DRAFT' })).toEqual(['Not sent yet', 'A draft: nothing was sent to Amazon yet.', 'Continue · 36 units'])
    expect(say({ pricesEnded: true })).toEqual(['Price ended', 'Amazon\'s prices ended. Ask Amazon again.', 'Open the send'])
    expect(say({ words: 'Nothing was booked: the price moved.' })).toEqual(['Not booked', 'Nothing was booked: the price moved.', 'See the price'])
    expect(say({ status: 'READY_TO_SHIP' })).toEqual(['Labels ready', 'Print the labels. Mark the send shipped when the boxes leave.', 'Print labels'])
    expect(say({ status: 'READY_TO_SHIP', amazonShowsShipped: true })).toEqual(['Not marked shipped', 'Amazon shows the boxes on the way. Mark the send shipped, so the units leave your stock.', 'Open the send'])
    expect(say({ status: 'FAILED', words: 'Box weight exceeds the limit.' })).toEqual(['Stopped', 'Box weight exceeds the limit.', 'Open the send'])
    expect(sendView(send({ status: 'FAILED' }), NOW)).toMatchObject({ tone: 'danger', flag: 'Open it to see why it stopped.' })
  })

  it('a send alone is enough: Today is not calm; an answer without sends reads as none', () => {
    const only = answer({ needsYou: { count: 1, cards: [], sends: [send()], comingLater: {} } })
    expect(todayStates(only, NOW, TZ).calm).toBeNull()
    expect(phoneLine(only)).toMatch(/^1 needs you/)
    const old = answer() as unknown as { needsYou: { sends?: unknown } }
    delete old.needsYou.sends
    expect(parseToday(old)?.needsYou.sends).toEqual([])
  })
})

describe('the SKUs low at Amazon, also with automatic sending Off (easy send C1)', () => {
  const NONE: TodayAnswer['needsYou'] = { count: 0, cards: [], sends: [], comingLater: {} }
  const LOW: TodayLow = { skus: 0, units: 0, productIds: [], noOwnStock: 0, notWorkedOut: 0, notRead: 0 }
  const four = { skus: 4, units: 36, productIds: ['a', 'b', 'c', 'd'] }
  /** Today with nothing that waits, at this level and with these rules. */
  const at = (low: Partial<TodayLow> | null, business = 'OFF', rules: Partial<TodayAnswer['nextRun']['level']['rules']> = {}, next: Partial<TodayAnswer['nextRun']> = {}): TodayAnswer => {
    const a = answer({ needsYou: NONE, low: low && { ...LOW, ...low } })
    return { ...a, nextRun: { ...a.nextRun, nextRunAt: business === 'OFF' ? null : '2026-12-15T05:30:00Z', level: { ...a.nextRun.level, business, rules: { OFF: 0, WATCH: 0, PROPOSE: 0, AUTO: 0, ...rules } }, ...next } }
  }
  const words = (t: TodayAnswer) => lowLines(t, NOW, TZ).map((l) => l.words)
  const SKUS = '/fulfillment/outbound/fba?view=skus'

  it('Off and SKUs low: says so, with the units the send button takes', () => {
    const t = at(four)
    expect(lowLines(t, NOW, TZ)).toEqual([{ id: 'send', words: '4 SKUs are low at Amazon. Automatic sending is off.', send: four, link: null }])
    expect(todayStates(t, NOW, TZ).calm).toBeNull()
    expect(needsCount(t)).toBe(1)
    expect(phoneLine(t)).toMatch(/^1 needs you/)
    expect(words(at({ skus: 1, units: 5, productIds: ['a'] }))).toEqual(['1 SKU is low at Amazon. Automatic sending is off.'])
  })

  it('the reason nothing is sent by itself is the true one', () => {
    expect(words(at(four, 'AUTO', { OFF: 2 }))).toEqual(['4 SKUs are low at Amazon. Automatic sending is off.']) // no rule is on
    expect(words(at(four, 'WATCH', { AUTO: 1 }))).toEqual(['4 SKUs are low at Amazon. Automatic sending only watches: it sends nothing.'])
    expect(words(at(four, 'AUTO', { WATCH: 1 }))).toEqual(['4 SKUs are low at Amazon. Automatic sending only watches: it sends nothing.'])
    expect(words(at(four, 'AUTO', { AUTO: 1 }, { kill: true, nextRunAt: null }))).toEqual(['4 SKUs are low at Amazon. Automatic sending is stopped.'])
  })

  it('no own stock: buy first, with the way to Replenishment', () => {
    expect(lowLines(at({ noOwnStock: 3 }), NOW, TZ)).toEqual([
      { id: 'noStock', words: '3 SKUs are low and you have no stock to send.', send: null, link: { label: 'Open Replenishment', href: '/fulfillment/replenishment' } },
    ])
    expect(words(at({ noOwnStock: 1 }))).toEqual(['1 SKU is low and you have no stock to send.'])
  })

  it('On: low SKUs not on a card wait for the next check; nothing to press, and never "Nothing needs you" or 0', () => {
    const t = at({ skus: 2, units: 9, productIds: ['a', 'b'] }, 'PROPOSE', { PROPOSE: 1 })
    expect(lowLines(t, NOW, TZ)).toEqual([
      { id: 'waits', words: '2 low SKUs are not on a send yet. Next check tomorrow 06:30.', send: null, link: { label: 'Show the SKUs', href: SKUS } },
    ])
    expect(words(at({ skus: 1, units: 9, productIds: ['a'] }, 'AUTO', { AUTO: 1 }))).toEqual(['1 low SKU is not on a send yet. Next check tomorrow 06:30.'])
    expect(todayStates(t, NOW, TZ).calm).toBeNull()
    expect(needsCount(t)).toBeNull()
    expect(phoneLine(t)).toBe('')
  })

  it('the read failed, is switched off, or an older server does not answer it: could not check', () => {
    const old = at(four)
    delete old.low
    for (const t of [at(null), old]) {
      expect(lowLines(t, NOW, TZ)).toEqual([{ id: 'failed', words: 'Could not check which SKUs are low.', send: null, link: { label: 'Show the SKUs', href: SKUS } }])
      expect(todayStates(t, NOW, TZ).calm).toBeNull()
      expect(needsCount(t)).toBeNull()
    }
    // With something that waits, the count is that; the line stays.
    const card = { ...at(null), needsYou: answer().needsYou }
    expect(needsCount(card)).toBe(2)
    expect(words(card)).toEqual(['Could not check which SKUs are low.'])
  })

  it('low with no quantity, or no number from Amazon: said, never hidden', () => {
    const t = at({ ...four, noOwnStock: 1, notWorkedOut: 2, notRead: 1 })
    expect(words(t)).toEqual([
      '4 SKUs are low at Amazon. Automatic sending is off.', '1 SKU is low and you have no stock to send.',
      '2 SKUs are low, but Nexus could not work out how many to send.', 'Could not check 1 SKU: Amazon gave no stock number for it.',
    ])
    expect(needsCount(t)).toBe(3)
    expect(todayStates(at({ notRead: 2 }), NOW, TZ).calm).toBeNull()
  })

  it('the button names what the window opens with: the low units, plus the open Italian draft they join', () => {
    const low = { ...LOW, ...four }
    const press = (sends: TodaySend[]) => lowPress(answer({ needsYou: { count: sends.length, cards: [], sends, comingLater: {} }, low }), four)
    expect(press([])).toEqual({ label: 'Send 36 units', shown: 36, joins: null })
    expect(press([send({ status: 'READY_TO_SHIP' }), send({ status: 'DRAFT', market: 'DE', units: 5 })])).toEqual({ label: 'Send 36 units', shown: 36, joins: null })
    expect(press([send({ status: 'DRAFT', units: 11 })])).toEqual({ label: 'Continue · 47 units', shown: 47, joins: 'They join the open draft (11 units).' })
    // Two drafts: they go into the newest, and no number is promised.
    expect(press([send({ status: 'DRAFT', units: 11 }), send({ status: 'DRAFT', units: 30 })])).toEqual({ label: 'Continue the draft', shown: null, joins: 'They join the newest of the 2 open drafts (11 units).' })
  })

  it('low and snoozed: Today says it, with the way to the list, and is not calm', () => {
    const t = at({ snoozed: 2 }, 'PROPOSE', { PROPOSE: 1 })
    expect(lowLines(t, NOW, TZ)).toEqual([
      { id: 'snoozed', words: '2 SKUs are low at Amazon and snoozed: Nexus does not suggest a send for them.', send: null, link: { label: 'Show the snoozed SKUs', href: '/fulfillment/outbound/fba?view=proposals' } },
    ])
    expect(todayStates(t, NOW, TZ).calm).toBeNull()
    expect(needsCount(t)).toBeNull()
  })

  it('nothing low, no cards: nothing needs you, also when Off', () => {
    const t = { ...at({}), lastNight: null }
    expect(lowLines(t, NOW, TZ)).toEqual([])
    expect(needsCount(t)).toBe(0)
    expect(todayStates(t, NOW, TZ).calm).toEqual({ title: 'Nothing needs you', words: 'No SKU needs a send now. Automatic sending is off, so there is no nightly check.' })
  })

  it('no run yet: when Off there is no nightly check to wait for', () => {
    expect(noRunWords(at({}))).toBe('Automatic sending is off, so there is no nightly check.')
    expect(noRunWords(at({}, 'AUTO', { OFF: 1 }))).toBe('Automatic sending is off, so there is no nightly check.')
    expect(noRunWords(at({}, 'AUTO', { AUTO: 1 }, { kill: true, nextRunAt: null }))).toBe('Automatic sending is stopped, so there is no nightly check.')
    expect(noRunWords(at({}, 'WATCH', { WATCH: 1 }))).toBe('No run yet. The first nightly run fills this.')
  })
})

describe('last night, cover, capacity, next run', () => {
  it('the tiles: booked, spent and void say when the server does not know them, with its reason; the month and Watched only are real', () => {
    const n = lastNightView(answer())!
    expect(n.summary).toBe('2 sends stopped for you · 42 SKUs looked at')
    expect(n.link).toEqual({ href: '/fulfillment/outbound/fba?view=runs&day=2026-12-14', label: 'Night of 14 Dec in the run log' })
    expect(n.tiles.map((t) => [t.label, t.value, t.hint])).toEqual([
      ['Sends booked', '—', 'not known'],
      ['Spent since 02:00', '—', 'month €420 of €1,500'],
      ['Void windows open', '—', 'not known'],
      ['Watched only', '1', 'ES · MOSS rule would send 22 u'],
    ])
    expect(n.tiles[0].later).toBe('Auto books sends from FB-17; until then every card waits for a person')
    expect(n.bookedLater).toBe('Auto books sends from FB-17; until then every card waits for a person')
    expect(n.voidRows).toEqual([])
    expect(n.skipped).toBeNull()
  })

  it('lights up by itself once booking is filled (FB-17): the tiles and the booked rows with Void now', () => {
    const a = answer()
    const voidWindows = [
      { planId: 'plan-fr', carrier: 'Kuehne+Nagel LTL', mode: 'PALLET', amountCents: 14_800, bookedBy: 'PERSON' as const, voidableUntil: '2026-12-14T08:05:00Z', msLeft: 2_040_000, urgent: true },
      { planId: 'plan-it', carrier: 'UPS', mode: 'PARCEL', amountCents: 8_640, bookedBy: 'AUTO' as const, voidableUntil: '2026-12-15T01:14:00Z', msLeft: 63_780_000, urgent: false },
    ]
    const n = lastNightView({ ...a, voidWindows, lastNight: { ...a.lastNight!, booked: { count: 2, byAuto: 1, byPerson: 1 }, spentSinceRunCents: 23_440, voidWindowsOpen: 2, comingLater: {} } })!
    expect(n.tiles.slice(0, 3).map((t) => [t.value, t.hint, t.later])).toEqual([
      ['2', '1 by Auto · 1 by a person', null], ['€234.40', 'month €420 of €1,500', null], ['2', 'Void now on each send below', null],
    ])
    expect(n.bookedLater).toBeNull()
    expect(n.voidRows.map((w) => w.planId)).toEqual(['plan-fr', 'plan-it'])
  })

  it('a skipped run says why and that nothing was booked', () => {
    const a = answer()
    const n = lastNightView({ ...a, lastNight: { ...a.lastNight!, runs: { count: 1, done: 0, skipped: 1, failed: 0, skipReasons: ['Data not fresh: the FBA stock read is 9 h old (limit 6 h).'] } } })!
    expect(n.skipped).toEqual({ title: 'Run 14 Dec 02:00', words: '1 rule skipped · nothing booked. Data not fresh: the FBA stock read is 9 h old (limit 6 h).' })
  })

  it('cover per market: median, out or critical, the next landing, what waits for you', () => {
    const [de, it] = coverViews(answer())
    expect(de!.notKnown).toBeNull()
    const one = answer()
    one.coverByMarket.markets[0]!.notKnown = 2
    expect(coverViews(one)[0]!.notKnown).toBe('2 not known')
    expect(de).toMatchObject({ title: 'Amazon DE', skus: 12, median: 'median 19 d', atRisk: '3 out or critical', lands: null, waits: 'waits for you: €312.40 send' })
    expect(it).toMatchObject({ median: 'median 38 d', atRisk: '2 out or critical', lands: 'lands: 204 u MXP5 17 Dec', waits: 'waits for you: €71.20 send' })
  })

  it('capacity: the typed limit is real; what is left is not known, with the reason of the server', () => {
    const [it] = capacityViews(answer())
    const t = answer()
    t.capacity.comingLater = {}
    t.capacity.markets[0]!.types[0]!.unknown = 'No size for GALE-1: its m³ cannot be counted'
    expect(capacityViews(t)[0]!.rows[0]).toMatchObject({ later: 'No size for GALE-1: its m³ cannot be counted' })
    expect(it.month).toBe('December')
    expect(it.rows[0]).toMatchObject({ label: 'Standard-size', limitLabel: 'Limit 25 m³', words: 'limit 25 m³ · what is left is not known', later: 'Nexus has no source for the m³ at Amazon yet' })
    expect(it.note).toBe('Limits typed from Seller Central on 1 Dec (Amazon has no API for them). A send that does not fit stops for you.')
  })

  it('next run: tonight 02:00, low stock, the level with its rules, parcels and pallets', () => {
    expect(nextRunWhen('2026-12-15T01:00:00Z', NOW, TZ)).toBe('Tonight 02:00')
    expect(rulesLevelWords({ OFF: 1, WATCH: 1, PROPOSE: 0, AUTO: 2 })).toBe('2 rules Auto, 1 rule Watch')
    expect(nextRunItems(answer(), NOW, TZ).map((i) => i.value)).toEqual([
      'Tonight 02:00 · nightly',
      'On · a SKU that turns Low or Critical runs within 15 min',
      'Auto within limits · 2 rules Auto, 1 rule Watch',
      'Auto books only when a working day starts inside the 24 h void window',
      'always a person (Propose) until the first live pallet plan',
    ])
    // The server names its own switch; a person reads the sentence without it.
    const off = answer()
    off.nextRun = { ...off.nextRun, onLowStock: { on: false, why: 'Switched off on this server (NEXUS_ENABLE_FBA_LOW_STOCK_RUN)' } }
    expect(nextRunItems(off, NOW, TZ)[1].value).toBe('Off · Switched off on this server')
  })
})

describe('the states (F31)', () => {
  it('all calm: nothing needs you, what last night did, the next run', () => {
    const calm = todayStates(answer({ needsYou: { count: 0, cards: [], sends: [], comingLater: {} } }), NOW, TZ).calm
    expect(calm).toEqual({ title: 'Nothing needs you', words: 'Last night checked 42 SKUs: 2 sends inside every limit. Next run tonight 02:00.' })
    expect(todayStates(answer(), NOW, TZ).calm).toBeNull()
  })

  it('Watch only, the emergency stop and the Owner-only note', () => {
    const a = answer()
    const watch = todayStates({ ...a, nextRun: { ...a.nextRun, level: { ...a.nextRun.level, business: 'WATCH' } } }, NOW, TZ)
    expect(watch.watch?.title).toBe('Watch only: nothing was booked or proposed')
    expect(watch.watch?.words).toBe('Last night the run would have sent 1 send (22 u). Switch a rule to Propose or Auto in Rules to act.')
    const stop = todayStates({ ...a, nextRun: { ...a.nextRun, kill: true, nextRunAt: null }, viewer: { mayEditLimits: false, mayDecide: true, mayStop: true, mayStart: false } }, NOW, TZ)
    expect(stop.stop?.title).toBe('Emergency stop is on')
    expect(stop.stop?.words).toMatch(/Only the Owner can start again\.$/)
    // FB-17: who pressed it and when; the sends booked before it keep their void windows; the Owner may start again.
    const pressed = todayStates({
      ...a, nextRun: { ...a.nextRun, kill: true, nextRunAt: null }, viewer: { mayEditLimits: true, mayDecide: true, mayStop: true, mayStart: true },
      stop: { stopped: true, at: '2026-12-14T07:12:00Z', by: 'anna@x', words: '…' },
      voidWindows: [{ planId: 'p1', carrier: 'UPS', mode: 'PARCEL', amountCents: 8_640, bookedBy: 'AUTO', voidableUntil: '2026-12-15T01:14:00Z', msLeft: 1, urgent: false }, { planId: 'p2', carrier: 'UPS', mode: 'PARCEL', amountCents: 1, bookedBy: 'AUTO', voidableUntil: '2026-12-15T02:14:00Z', msLeft: 1, urgent: false }],
    }, NOW, TZ).stop
    expect(pressed).toEqual({
      title: 'Emergency stop is on · pressed by anna@x at 08:12',
      words: 'No new plan, no booking, no proposal. The 2 sends booked before the stop stay void-free until their deadlines. You can start it again.',
    })
    expect(stop.watch).toBeNull()
    expect(stop.noPermission?.title).toBe('You can see and decide exceptions; the level and the limits are Owner only')
    expect(todayStates(a, NOW, TZ).noPermission).toBeNull()
  })

  it('the phone line', () => {
    expect(phoneLine(answer())).toBe('2 need you')
    const a = answer()
    expect(phoneLine({ ...a, needsYou: { ...a.needsYou, count: 1 }, lastNight: { ...a.lastNight!, booked: { count: 2, byAuto: 2, byPerson: 0 } } })).toBe('1 needs you · 2 booked by Auto')
  })
})

describe('a check chip is words, never a code (audit 10)', () => {
  it('every exception code has its words', () => {
    for (const code of FBA_EXCEPTION_CODES) expect(auditLabel(code), code).not.toMatch(/^[A-Z]+(_[A-Z]+)+$|^[A-Z]{4,}$/)
    expect(['TERMS_NOT_ACCEPTED', 'PREP_OWNER', 'NO_FNSKU'].map(auditLabel)).toEqual(['Partnered terms', 'Prep', 'Not listed'])
  })
})
