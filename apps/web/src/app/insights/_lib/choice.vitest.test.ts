/** The choice on top of Insights: what an address says, what it asks from the server, and which comparisons make sense. */
import { describe, expect, it } from 'vitest'
import { addMonth, askedFor, changed, compareOf, comparesFor, daysHint, daysOfPeriod, isTax, opened, readChoice, seenOn, START, todayIn, versusWords, WHOLE, writeChoice, type Choice, type Chosen } from './choice'

const read = (query: string) => readChoice(new URLSearchParams(query))
const choice = (over: Partial<Choice>): Choice => ({ ...START, ...over })

describe('the address', () => {
  it('goes there and back', () => {
    for (const c of [START, choice({ period: '7d', compare: 'none', channel: 'EBAY', market: 'UK' }), choice({ period: 'custom', first: '2026-02-28', last: '2026-03-02' })]) {
      expect({ ...START, ...read(new URLSearchParams(writeChoice(c)).toString()) }).toEqual(c)
    }
    expect(writeChoice(START)).toEqual({})
  })
  it('🔴 an old address still shows its days, channel and market', () => {
    expect(read('window=mtd&channels=AMAZON,EBAY&markets=GB')).toEqual({ period: 'month', first: null, last: null, channel: 'AMAZON', market: 'UK' })
    expect(read('window=custom&from=2026-10-01&to=2026-10-31')).toEqual({ period: 'custom', first: '2026-10-01', last: '2026-10-31' })
  })
  it('nonsense changes nothing', () => {
    expect(read('period=never&compare=x&first=2026-13-1')).toEqual({})
    expect(read('period=custom')).toEqual({})
    expect(read('first=2026-10-31&last=2026-10-01')).toEqual({})
  })
})

describe('a page opens', () => {
  const ebay: Chosen = { choice: choice({ period: 'last_month', channel: 'EBAY', market: 'DE' }), taxPart: WHOLE }
  const [tax, page] = [{ tax: true, keep: true }, { tax: false, keep: true }]
  it('🔴 Tax never takes the channel or the market of another tab: the accountant gets everything', () => {
    const now = opened(ebay, {}, tax)
    expect(seenOn(now, true)).toEqual(choice({ period: 'last_month' }))
    expect(askedFor(seenOn(now, true), true)).toEqual({ period: 'last_month', compare: 'none' })
    // Back on Sales the choice is still there.
    expect(seenOn(opened(now, {}, page), false)).toEqual(ebay.choice)
  })
  it('🔴 its own channel stays on Tax, in its address too, and goes when the tab is opened again', () => {
    const own = changed(opened(ebay, {}, tax), { channel: 'SHOPIFY' }, true)
    expect(seenOn(own, true)).toMatchObject({ channel: 'SHOPIFY', market: '' })
    expect(own.choice).toEqual(ebay.choice)
    expect(seenOn(opened({ choice: START, taxPart: WHOLE }, read(new URLSearchParams(writeChoice(seenOn(own, true))).toString()), tax), true)).toMatchObject({ period: 'last_month', channel: 'SHOPIFY' })
    expect(opened(opened(own, {}, page), {}, tax).taxPart).toEqual(WHOLE)
  })
  it('a new period on Tax is the period of every tab', () => {
    expect(changed(ebay, { period: 'last_quarter', first: null, last: null }, true).choice).toMatchObject({ period: 'last_quarter', channel: 'EBAY' })
  })
  it('🔴 an address that names a period shows that period of everything, not of the channel chosen before', () => {
    expect(opened(ebay, read('period=yesterday'), page).choice).toEqual(choice({ period: 'yesterday' }))
    expect(opened(ebay, read('channel=ETSY'), page).choice).toEqual(choice({ channel: 'ETSY' }))
  })
  it('a plain link keeps the choice, and Back to an address without one shows the first visit', () => {
    expect(opened(ebay, {}, page).choice).toEqual(ebay.choice)
    expect(opened(ebay, {}, { tax: false, keep: false }).choice).toEqual(START)
  })
  it('knows the page of Tax', () => {
    expect(['/w/x/insights/tax', '/insights/tax/', '/insights', '/insights/sales', null].map(isTax)).toEqual([true, true, false, false, false])
  })
})

describe('what is asked', () => {
  it('starts with this month, and Tax with the last quarter; a period that a person picked holds for both', () => {
    expect(askedFor(START)).toEqual({ period: 'month', compare: 'month' })
    expect(askedFor(START, true)).toEqual({ period: 'last_quarter', compare: 'none' })
    expect(askedFor(choice({ period: 'yesterday' }), true)).toMatchObject({ period: 'yesterday' })
  })
  it('🔴 never compares a quarter with "the same days last month": they would lie on each other', () => {
    expect(comparesFor('quarter').map((c) => c.value)).toEqual(['before', 'year', 'none'])
    expect(compareOf('quarter', 'month')).toBe('before')
    expect(compareOf('custom', 'month', { first: '2026-10-01', last: '2026-11-30' })).toBe('before')
    expect(compareOf('custom', 'month', { first: '2026-10-01', last: '2026-10-31' })).toBe('month')
    expect([compareOf('year', null), compareOf('7d', null), compareOf('month', null)]).toEqual(['year', 'before', 'month'])
  })
})

describe('days', () => {
  it('knows the ends of months and quarters', () => {
    const of = (key: Parameters<typeof daysOfPeriod>[0], today: string) => daysOfPeriod(key, today)
    expect(of('last_quarter', '2026-02-10')).toEqual({ first: '2025-10-01', last: '2025-12-31' })
    expect(of('last_month', '2028-03-31')).toEqual({ first: '2028-02-01', last: '2028-02-29' })
    expect(of('90d', '2026-12-24')).toEqual({ first: '2026-09-26', last: '2026-12-24' })
    expect(of('custom', '2026-12-24')).toBeNull()
  })
  it('says them in few signs', () => {
    expect(daysHint({ first: '2026-12-01', last: '2026-12-24' }, '2026-12-24')).toBe('1 to 24 Dec')
    expect(daysHint({ first: '2026-09-26', last: '2026-12-24' }, '2026-12-24')).toBe('from 26 Sep')
    expect(daysHint({ first: '2026-07-01', last: '2026-09-30' }, '2026-12-24')).toBe('Jul to Sep')
  })
  it('today is the day where the business is', () => {
    expect(todayIn('Europe/Rome', new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
  })
  it('names what is compared', () => {
    expect(versusWords({ key: 'month', firstDay: '2026-11-01', lastDay: '2026-11-24' })).toBe('vs Nov')
    expect(versusWords({ key: 'year', firstDay: '2025-12-01', lastDay: '2025-12-24' })).toBe('vs 2025')
    expect(versusWords(null)).toBe('')
  })
})

describe('the month before, for the short words on a phone', () => {
  it('🔴 a month without that day ends on its last one, also over the new year', () => {
    expect([addMonth('2026-12-25', -1), addMonth('2026-03-31', -1), addMonth('2028-03-31', -1), addMonth('2026-01-15', -1), addMonth('2026-12-31', 2)]).toEqual(['2026-11-25', '2026-02-28', '2028-02-29', '2025-12-15', '2027-02-28'])
    const days = daysOfPeriod('month', '2026-03-31')!
    expect(versusWords({ key: 'month', firstDay: days.first, lastDay: addMonth(days.last, -1) })).toBe('vs Feb')
  })
})
