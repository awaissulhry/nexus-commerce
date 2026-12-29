/** Returns — the rules without a database: reasons, the sum of money, the steps and their one button, clocks, claims, findings. */
import { describe, expect, it, vi } from 'vitest'
import type { ReturnClock } from '@nexus/shared/returns'
import type { SizeCell, SizeRow } from '../../numbers/sizes.js'

vi.mock('../../../db.js', () => ({ default: {} }))
const { reasonOf, isKnownWord, reasonKey } = await import('./reasons.js')
const { workOut, offByGrade, offOf, wayBackBy } = await import('./amount.js')
const { recordCents } = await import('../../refunds/refundable.js')
const { channelRule, daysOfRequest, exceptionFits, feeAllowed, feeOf, gradeRules, whyNotByItself, START } = await import('./rules.js')
const steps = await import('./steps.js')
const { readParts } = await import('./check.js')
const { findingsOf } = await import('./why.js')
const { checkedWords, secondsEach } = await import('./today.js')
const { splitStreet } = await import('../return-label.service.js')
const { returnClocks } = await import('../return-clock.js')
const { exceptionWords, feeWarn } = await import('./rules-page.js')
const { creditSums } = await import('../../fiscal-paper.js')

describe('one list of reasons for all channels', () => {
  it.each([
    ['AMAZON', 'APPAREL_TOO_SMALL', null, 'small'], ['AMAZON', 'amz pg app too large', null, 'large'], ['EBAY', 'does not fit', null, 'fit'], ['EBAY', 'does not fit', 'troppo piccolo', 'small'], ['EBAY', 'arrived damaged', null, 'broken'],
    ['AMAZON', 'defective', null, 'defect'], ['AMAZON', 'wrong item', null, 'wrong'], ['EBAY', 'wrong size', null, 'fit'], ['SHOPIFY', 'too-small', null, 'small'], ['AMAZON', 'unwanted item', null, 'mind'], ['EBAY', 'not as described', null, 'quality'],
    ['EBAY', 'eBay return request', 'Die Farbe ist anders', 'colour'], ['ETSY', null, null, 'none'], ['AMAZON', 'a word nobody knows', null, 'other'],
  ])('%s "%s" (%s) is %s', (channel, reason, buyerComment, wanted) => expect(reasonOf({ channel, reason, buyerComment })).toBe(wanted))
  it('🔴 a person wins over the word of the channel, and a word a person put into the list wins over our rule', () => {
    expect(reasonOf({ channel: 'EBAY', reason: 'does not fit', reasonId: 'broken' })).toBe('broken')
    expect(reasonOf({ channel: 'EBAY', reason: 'strange word' }, { [reasonKey('EBAY', 'Strange Word')]: 'late' })).toBe('late')
    expect([isKnownWord('EBAY', 'strange word'), isKnownWord('EBAY', 'does not fit'), isKnownWord('EBAY', null)]).toEqual([false, true, true])
  })
})

describe('how much goes back', () => {
  const base = { pieces: [{ itemId: 'a', paidCents: 27900 }], offPercent: 0, firstShipping: { cents: 590, on: true }, wayBack: { cents: 690, by: 'US' as const }, feePercent: 0, leftCents: 28490 }
  it('the price, the first shipping of a whole order, less wear, our label and a fee', () => {
    expect(workOut(base).cents).toBe(28490)
    expect(workOut({ ...base, offPercent: 20 })).toMatchObject({ cents: 22320 + 590, offCents: 5580 })
    expect(workOut({ ...base, wayBack: { cents: 690, by: 'BUYER' } })).toMatchObject({ cents: 27800, wayBackCents: 690 })
    expect(workOut({ ...base, firstShipping: { cents: 590, on: false }, feePercent: 10 })).toMatchObject({ cents: 25110, feeCents: 2790 })
  })
  it('🔴 never more than is left on the order, and a price nobody knows is not 0', () => {
    expect(workOut({ ...base, leftCents: 10000 })).toMatchObject({ cents: 10000, capped: true })
    expect(workOut({ ...base, pieces: [{ itemId: 'a', paidCents: null }] }).cents).toBeNull()
    expect(workOut({ ...base, pieces: [{ itemId: 'a', paidCents: null, typedCents: 5000 }], firstShipping: { cents: 0, on: false } }).cents).toBe(5000)
  })
  it('🔴 two grades: each piece loses its own percent; one grade: one percent, that a person can change', () => {
    const [fine, worn, odd] = [{ gradePercent: 0, odd: false }, { gradePercent: 50, odd: false }, { gradePercent: null, odd: true }]
    expect(offByGrade('mind', [fine, worn])).toEqual({ all: null, each: [0, 50] })
    expect(offByGrade('mind', [worn, worn])).toEqual({ all: 50, each: null })
    expect(offByGrade('broken', [fine, worn])).toEqual({ all: 0, each: null })
    expect(offByGrade('mind', [worn, odd]).all ?? 50).toBe(50)
    expect(workOut({ ...base, pieces: [{ itemId: 'a', paidCents: 10000, offPercent: 0 }, { itemId: 'b', paidCents: 10000, offPercent: 50 }], firstShipping: { cents: 0, on: false } })).toMatchObject({ cents: 15000, offCents: 5000 })
  })
  it('🔴 what went back already comes off at the end, and never below 0', () => {
    expect(workOut({ ...base, paidThereCents: 4000 }).cents).toBe(24490)
    expect(workOut({ ...base, paidThereCents: 30000 }).cents).toBe(0)
  })
  it('🔴 a record of Amazon: the price, its VAT and the shipping; an old one takes the VAT of the sale', () => {
    const sale = { transactionType: 'Order', amount: '122', amazonMetadata: { principal: 100, tax: 22 } }
    expect(recordCents({ transactionType: 'Refund', amount: '-81.97', amazonMetadata: { tax: 18.03, shipping: 6.9 } }, [sale])).toBe(10690)
    expect(recordCents({ transactionType: 'Refund', amount: '-50', amazonMetadata: { isRefund: true } }, [sale])).toBe(6100)
    expect(recordCents({ transactionType: 'Refund', amount: '-50', amazonMetadata: null }, [])).toBe(5000)
  })
  it('🔴 goods that were not right: nothing off, and we pay the way back', () => {
    expect([offOf('broken', 50), offOf('small', 20)]).toEqual([0, 20])
    expect([wayBackBy('wrong', 'BUYER'), wayBackBy('small', 'BUYER'), wayBackBy('small', 'BUYER', 'US')]).toEqual(['US', 'BUYER', 'US'])
  })
})

describe('the rules Nexus starts with', () => {
  it('🔴 the Owner\'s picks: the buyer pays a normal way back, a swap is free, the new size leaves when the old one is posted; nothing starts by itself', () => {
    expect(START).toMatchObject({ whoPaysBack: 'BUYER', swapFree: true, swapLeaves: 'POSTED', autoYes: false, autoLabel: false, payAfterCheck: 'ASK', noteOnArrival: false, keepItMaxCents: 0 })
    // The old page's "auto approve" only marked rows for a person: after the release it must not say yes by itself.
    expect(channelRule('EBAY', { autoApprove: true, windowDays: 30 } as never)).toMatchObject({ autoYes: false, windowDays: 30 })
    expect(channelRule('AMAZON', { windowDays: 14 } as never).windowDays).toBe(30)
  })
  it('the days run to the day the buyer asked; an exception can end later; a fee only after the 14 days', () => {
    const deliveredAt = new Date('2026-12-01T10:00:00Z')
    const rule = { windowDays: 14, backUntil: null, feePercent: 10 }
    const late = daysOfRequest({ deliveredAt, askedAt: new Date('2026-12-20T10:00:00Z'), rule })
    expect(late).toEqual({ day: 19, inLaw: false, inTime: false })
    expect(daysOfRequest({ deliveredAt, askedAt: new Date('2027-01-31T12:00:00Z'), rule: { windowDays: 14, backUntil: new Date('2027-01-31T00:00:00Z') } })!.inTime).toBe(true)
    expect([feeOf(rule, late, false), feeOf(rule, { day: 3, inLaw: true, inTime: true }, false), feeOf(rule, { day: 3, inLaw: true, inTime: true }, true), feeOf(rule, null, false)]).toEqual([10, 0, 10, 0])
  })
  it('🔴 no fee where the channel allows none, whatever a row says, and the row says so', () => {
    const row = { windowDays: 30, restockingFeePct: 15 } as never
    expect(['EBAY', 'AMAZON', 'SHOPIFY', 'ETSY'].map((c) => [feeAllowed(c), channelRule(c, row).feePercent])).toEqual([[false, 0], [false, 0], [true, 15], [true, 15]])
    expect(feeWarn(15, [])).toBe('The fee is not taken on eBay: no fee is allowed there.')
    expect(feeWarn(15, ['EBAY', 'SHOPIFY'])).toContain('not taken on eBay')
    expect([feeWarn(15, ['SHOPIFY']), feeWarn(0, []), feeWarn(null, ['EBAY'])]).toEqual([null, null, null])
  })
  it('exceptions: channel, country, type, day bought and companies must all fit', () => {
    const e = { isActive: true, channels: ['EBAY'], countries: ['DE'], productTypes: [], boughtFrom: new Date('2026-11-01T00:00:00Z'), boughtTo: new Date('2026-12-25T00:00:00Z'), companies: false }
    const f = { channel: 'EBAY', marketplace: 'DE', country: 'DE', productTypes: ['JACKET'], boughtAt: new Date('2026-12-25T21:00:00Z'), company: false }
    expect([exceptionFits(e, f), exceptionFits(e, { ...f, channel: 'SHOPIFY' }), exceptionFits(e, { ...f, country: 'IT' }), exceptionFits(e, { ...f, boughtAt: null }), exceptionFits({ ...e, productTypes: ['BOOTS'] }, f), exceptionFits({ ...e, companies: true }, f), exceptionFits({ ...e, isActive: false }, f)]).toEqual([true, false, false, false, false, false, false])
    expect(exceptionWords({ ...e, id: 'x', name: 'Christmas', windowDays: null, backUntil: new Date('2027-01-31T00:00:00Z'), feePercent: null, askFirst: false, notTaken: false } as never)).toBe('Back until 31 Jan · bought 1 Nov to 25 Dec · Germany · eBay')
  })
  it('"yes by itself" says why it does not', () => {
    const rule = { ...START, autoYes: true, backUntil: null, askFirst: false, notTaken: false, exceptions: [] }
    const ask = (over: object) => whyNotByItself({ rule, days: { day: 3, inLaw: true, inTime: true }, reason: 'small', paidCents: 5000, canTell: true, ...over } as never)
    expect(ask({})).toBeNull()
    expect(ask({ rule: { ...rule, autoYes: false } })).toContain('off')
    expect(ask({ reason: 'broken' })).toContain('not right')
    expect(ask({ days: { day: 19, inLaw: false, inTime: false } })).toContain('Day 19')
    expect(ask({ days: null })).toContain('does not know')
    expect(ask({ rule: { ...rule, askFirst: true } })).toContain('person looks first')
  })
  it('🔴 a grade a person changed keeps the others as they start', () => {
    const grades = gradeRules({ GOOD: { place: 'SELLABLE', offPercent: 0 } })
    expect(grades.find((g) => g.grade === 'GOOD')).toEqual({ grade: 'GOOD', place: 'SELLABLE', offPercent: 0 })
    expect(grades.find((g) => g.grade === 'UNUSABLE')!.place).toBe('SCRAP')
  })
})

// Thursday 7 January 2027, 09:00 in Rome.
const now = new Date('2027-01-07T08:00:00Z')
const zone = 'Europe/Rome'
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000)
const facts = (over: object = {}) => ({
  channel: 'EBAY', ships: 'US', goods: 'requested', money: 'open', hasOrder: true, closed: false, closedWhy: null, buyerKeeps: false, arrivalFrom: null, receivedAt: null, authorizedAt: null, inTransitAt: null, lastScanAt: null, labelAt: null, labelOurs: false, carrier: 'BRT',
  pieces: [{ quantity: 1, grade: null, place: null, odd: null, photos: 0, note: null }], reason: 'small', wants: null, swap: null, refund: null, notProven: false, disposition: null, restockedAt: null, scrappedAt: null, inspectedAt: null, paid: { cents: 27900, currency: 'EUR' }, toPay: { cents: 27900, currency: 'EUR' }, offPercent: 0, withShipping: false, ...over,
}) as never as Parameters<typeof steps.stepOf>[0]
const graded = { goods: 'graded', receivedAt: ago(30), inspectedAt: ago(1) }

describe('the step, and its ONE button', () => {
  it.each([
    ['the buyer asks', {}, 'answer', 'approve'], ['the buyer wants L', { wants: 'L' }, 'answer', 'swap'], ['Amazon asks us', { channel: 'AMAZON' }, 'answer', 'answer_there'],
    ['the label is out', { goods: 'approved', authorizedAt: ago(20) }, 'way', null], ['it moves', { goods: 'on_the_way', inTransitAt: ago(50) }, 'way', null], ['no scan for 12 days, our label', { goods: 'on_the_way', inTransitAt: ago(288), labelOurs: true }, 'look', 'claim'], ['no scan for 12 days, their label', { goods: 'on_the_way', inTransitAt: ago(288) }, 'look', 'find_parcel'],
    ['here', { goods: 'arrived', receivedAt: ago(20), arrivalFrom: 'CARRIER' }, 'check', 'check'], ['delivered 3 days ago, not seen', { goods: 'arrived', receivedAt: ago(72), arrivalFrom: 'CARRIER' }, 'look', 'find_parcel'], ['a person had it in the hand', { goods: 'arrived', receivedAt: ago(72), arrivalFrom: 'US' }, 'check', 'check'],
    ['nobody knows whose', { goods: 'arrived', hasOrder: false, receivedAt: ago(1) }, 'look', 'find_order'], ['checked', graded, 'pay', 'pay'], ['checked, Amazon', { ...graded, channel: 'AMAZON' }, 'pay', 'pay_there'], ['checked, Etsy', { ...graded, channel: 'ETSY' }, 'pay', 'pay_there'],
    ['the wrong thing', { ...graded, pieces: [{ quantity: 1, grade: null, place: 'QUARANTINE', odd: 'NOT_OURS', photos: 2, note: null }] }, 'look', 'pay'], ['no answer', { ...graded, money: 'unknown' }, 'look', 'compare'], ['a clear no', { ...graded, money: 'failed', refund: { how: null, confirmedAt: null, amount: null, error: 'The card is closed.', clearNo: true, paidAt: null } }, 'look', 'pay_other'], ['a no that is not clear', { ...graded, money: 'failed', refund: { how: null, confirmedAt: null, amount: null, error: null, clearNo: false, paidAt: null } }, 'look', 'compare'],
    ['paid and in stock', { goods: 'in_stock', money: 'paid', restockedAt: ago(2) }, 'done', null], ['paid, still on its way', { goods: 'on_the_way', money: 'paid', inTransitAt: ago(20) }, 'way', null], ['swapped, L is kept', { goods: 'approved', money: 'swapped', authorizedAt: ago(5), swap: { state: 'KEPT', toSize: 'L', fromSize: 'M', leaves: 'POSTED' } }, 'way', null],
    ['money went back on the order, and nobody knows for what', { goods: 'on_the_way', money: 'swapped', inTransitAt: ago(5), swap: { state: 'KEPT', toSize: 'L', fromSize: 'M', leaves: 'POSTED', asks: { cents: 2000, currency: 'EUR', on: 'Wed 6 Jan' } } }, 'look', 'swap_asks'],
    ['closed', { closed: true, money: 'none', closedWhy: 'never sent' }, 'done', null], ['Amazon ships it', { ships: 'AMAZON', channel: 'AMAZON', money: 'none' }, 'amazon', null], ['the buyer keeps it', { goods: 'approved', buyerKeeps: true }, 'pay', 'pay'],
  ])('%s', (_name, over, step, verb) => {
    const f = facts(over)
    expect(steps.stepOf(f, now)).toBe(step)
    expect(steps.verbOf(f, steps.stepOf(f, now), now)?.id ?? null).toBe(verb)
  })
  it('🔴 "Paid back" is never said for a person\'s word, and a word Amazon does not confirm comes back', () => {
    const said = { how: 'PERSON', confirmedAt: ago(100), amount: { cents: 20000, currency: 'EUR' }, error: null, clearNo: false, paidAt: ago(100) }
    expect(steps.moneyFact(facts({ channel: 'AMAZON', money: 'paid', refund: said })).words).toBe('You said: paid')
    const f = facts({ ...graded, channel: 'AMAZON', money: 'paid', refund: said, notProven: true })
    expect([steps.stepOf(f, now), steps.moneyFact(f).words, steps.moneyFact(f).sub]).toEqual(['look', 'You said: paid', 'Amazon does not show it'])
    expect(steps.moneyFact(facts({ money: 'paid', refund: { ...said, how: 'CHANNEL' } }))).toMatchObject({ words: 'Paid back', sub: '€200.00 of €279.00' })
  })
})

describe('the clock, and what can be lost', () => {
  const clock = (over: object, input: object): ReturnClock | null => {
    const f = facts(over)
    const dues = returnClocks({ channel: (f as { channel: string }).channel, isFbaReturn: false, goods: f.goods, money: f.money, toldAt: ago(60), receivedAt: f.receivedAt, refundDays: 14, ...input } as never, now)
    return steps.clockView(f, steps.stepOf(f, now), dues[0] ?? null, now, zone, false)
  }
  it('Amazon pays by itself 4 calendar days after the arrival; a day we are closed says so', () => {
    const c = clock({ ...graded, channel: 'AMAZON', receivedAt: new Date('2027-01-06T08:00:00Z') }, {})!
    expect(c).toMatchObject({ code: 'amazon_auto_refund', left: 'we are closed', closed: true, about: true })
    expect(c.then).toBe('Then Amazon pays €279')
  })
  it('Amazon wants an answer in 24 hours; it is late after that', () => {
    expect(clock({ channel: 'AMAZON' }, { toldAt: ago(17) })).toMatchObject({ code: 'amazon_answer', left: '7 h left', tone: 'danger' })
    expect(clock({ channel: 'AMAZON' }, { toldAt: ago(30) })!.left).toBe('6 h late')
  })
  it('🔴 only what we could still keep: all of it before an answer, the wear once it is checked, nothing where no channel pays by itself', () => {
    const lost = (over: object, input: object = {}) => { const f = facts(over); return steps.canBeLost(f, steps.stepOf(f, now), clock(over, input), now)?.cents ?? null }
    expect(lost({}, { toldAt: ago(20) })).toBe(27900)
    expect(lost({ ...graded, channel: 'AMAZON', toPay: { cents: 22320, currency: 'EUR' } })).toBe(5580)
    expect(lost({ ...graded, channel: 'AMAZON' })).toBeNull()
    expect(lost({ channel: 'SHOPIFY' })).toBeNull()
    // Ten days late: the channel has done it, or not. Nothing more can be saved by hurrying.
    expect(lost({}, { toldAt: ago(24 * 20) })).toBeNull()
    expect(clock({ ...graded, channel: 'SHOPIFY' }, { toldAt: ago(24 * 20) })!.then).toBe('Law: the 14 days are over')
  })
  it('a holiday and a weekend are days without us', () => {
    expect([steps.weAreClosed(new Date('2027-01-06T10:00:00Z'), zone), steps.weAreClosed(new Date('2027-01-09T10:00:00Z'), zone), steps.weAreClosed(now, zone)]).toEqual([true, true, false])
    expect(steps.nextMonday(now, zone).toISOString()).toBe('2027-01-10T23:00:00.000Z')
  })
})

describe('the answer of the station', () => {
  const desk = { row: { pieces: [{ id: 'i1', name: 'Test jacket', size: 'M', quantity: 2 }] } } as never
  const book = { grade: (id: string) => ({ place: id === 'NEW' ? 'SELLABLE' : 'SECOND_QUALITY', offPercent: 0 }) } as never
  const read = (pieces: unknown) => readParts(desk, book, pieces as never)
  it('every piece has a grade; two pieces may have two', () => {
    expect(read([{ itemId: 'i1', pieces: 1, grade: 'NEW' }, { itemId: 'i1', pieces: 1, grade: 'GOOD' }])).toMatchObject([{ place: 'SELLABLE', pieces: 1 }, { place: 'SECOND_QUALITY', pieces: 1 }])
    expect(read([{ itemId: 'i1', pieces: 1, grade: 'NEW' }])).toMatchObject({ code: 'PIECES' })
    expect(read([])).toMatchObject({ code: 'NOTHING_GRADED' })
    expect(read([{ itemId: 'other', grade: 'NEW' }])).toMatchObject({ code: 'ITEM_NOT_FOUND' })
  })
  it('🔴 damaged goods never go into stock, and the wrong thing always waits on its own shelf', () => {
    expect(read([{ itemId: 'i1', grade: 'DAMAGED', place: 'SELLABLE' }])).toMatchObject({ code: 'NOT_FOR_STOCK' })
    expect(read([{ itemId: 'i1', odd: 'NOT_OURS', grade: 'NEW', place: 'SELLABLE' }])).toMatchObject([{ place: 'QUARANTINE', grade: null, odd: 'NOT_OURS' }])
  })
})

describe('what stands out in "Why they come back"', () => {
  const cell = (size: string, soldLong: number, back: number, over: Partial<SizeCell> = {}): SizeCell => ({ productId: `p-${size}`, sku: size, size, sold: 0, salesEur: 0, soldLong, back, backPercent: null, backOften: false, backWhy: null, stock: 0, stockDays: null, soonGone: false, coming: null, costKnown: true, stockEur: null, ...over })
  const row = (over: Partial<SizeRow> = {}): SizeRow => ({ groupId: 'g1', name: 'Test trousers', colour: 'Black', sku: 'T', photo: null, brand: null, type: 'TROUSERS', sold: 0, cells: [cell('50', 40, 2), cell('52', 28, 8, { backOften: true, backWhy: 'small' }), cell('54', 32, 2)], ...over })
  it('one size against the others of the same product, in the words of the buyers', () => {
    const [f] = findingsOf([row()], new Map([['p-52', new Map([['small', 7], ['mind', 1]] as never)]]) as never, new Map())
    expect(f).toMatchObject({ kind: 'SIZE', title: 'Size 52 runs small', bars: [{ label: 'Size 52', percent: 28.6 }, { label: 'Other sizes', percent: 5.6 }] })
    expect(f.words).toBe('7 of 8 buyers say “too small”.')
  })
  it('a product that comes back broken', () => {
    const one = row({ groupId: 'g2', cells: [cell('U', 36, 5)] })
    expect(findingsOf([one], new Map([['p-U', new Map([['defect', 4], ['mind', 1]] as never)]]) as never, new Map())[0]).toMatchObject({ kind: 'BROKEN', words: '4 of 5 came back broken or not good enough.' })
  })
})

describe('small things', () => {
  it('the middle time of a check leaves out the breaks', () => {
    const at = (s: number) => ({ by: 'a', at: new Date(now.getTime() + s * 1000) })
    expect(secondsEach([at(0), at(20), at(45), at(75), at(5000)])).toBe(25)
    expect(secondsEach([at(0), at(20)])).toBeNull()
  })
  it('🔴 "Done today" names every grade of a return', () => {
    const [fine, bad] = [{ conditionGrade: 'NEW', disposition: 'SELLABLE', oddKind: null, quantity: 1 }, { conditionGrade: 'UNUSABLE', disposition: 'SCRAP', oddKind: null, quantity: 2 }]
    expect([checkedWords([fine]), checkedWords([fine, fine]), checkedWords([fine, bad])]).toEqual(['New, Stock', 'New, Stock', '1 New, Stock · 2 Not usable, Throw away'])
  })
  it('street and house number of the sender', () => {
    expect(splitStreet('Via Roma 12/B')).toEqual(['Via Roma', '12/B'])
    expect(splitStreet('Musterstraße 5a')).toEqual(['Musterstraße', '5a'])
    expect(splitStreet('12 Rue du Test')).toEqual(['Rue du Test', '12'])
    expect(splitStreet('Località Prova')).toEqual(['Località Prova', ''])
  })
  it('🔴 a credit note names the pieces that came back, not the whole order', () => {
    const line = (name: string, pieces: number, paidCents: number, kind = 'ITEM') => ({ kind, name, pieces, vatPercent: 22, fullCents: paidCents, paidCents }) as never
    const paper = { currency: 'EUR', lines: [line('A', 2, 20000), line('B', 1, 5000), line('Spese', 1, 590, 'SHIPPING')] }
    expect(creditSums(paper, 10000, [{ name: 'A', pieces: 1 }]).lines).toMatchObject([{ name: 'A', pieces: 1, paidCents: 10000 }])
    expect(creditSums(paper, 10590, [{ name: 'A', pieces: 1 }]).lines.map((l) => [l.name, l.paidCents])).toEqual([['A', 10000], ['Spese', 590]])
    // A name that is not on the paper: as before, over all lines, and never another sum.
    expect(creditSums(paper, 10000, [{ name: 'C', pieces: 1 }]).lines).toHaveLength(3)
    expect(creditSums(paper, 10000).lines.reduce((n, l) => n + l.paidCents, 0)).toBe(10000)
  })
})
