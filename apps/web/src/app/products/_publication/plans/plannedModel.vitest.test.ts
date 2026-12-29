import { describe, expect, it } from 'vitest'
import {
  changedWords, clockWords, countWords, dayHeld, firstOffer, hoursOf, inOrder, needsYou, onDay, planButton, plannedTitle, sentenceOf, shopClock, stateOf, together, whenWords, zoneWords, type PlannedPublish,
} from './plannedModel'
import { manyPublishButtonText } from '../dialog/many'
import { planButtonText } from '../dialog/actionPlan'

/** Publish on a day — the words and the rules of its windows. */
const plan = (over: Partial<PlannedPublish> = {}): PlannedPublish => ({ id: 'a', version: 0, familyId: 'f', sku: 'COAT', name: 'Coat', groupId: null, places: ['eBay · IT'], summary: '4 partial updates (4 fields)', day: '2027-01-02', time: '08:00', when: 'Sat 2 Jan 2027, 08:00',
  goesAt: '2027-01-02T07:00:00.000Z', status: 'WAITING', person: 'Anna', why: [], askKind: null, triesAgainAt: null, canMove: true, here: true, sentAt: null, batchId: null, result: null, resultWords: null, ...over })

describe('the clock of the business', () => {
  it('its day and its hour, whatever clock this computer has', () => {
    const night = new Date('2026-12-28T23:30:00Z')
    expect(shopClock('Europe/Rome', night)).toEqual({ day: '2026-12-29', minutes: 30 })
    expect(shopClock('America/New_York', night)).toEqual({ day: '2026-12-28', minutes: 18 * 60 + 30 })
  })
  it('offers every half hour, of today only what is at least five minutes away', () => {
    expect(hoursOf('2026-12-30', { day: '2026-12-29', minutes: 600 })).toHaveLength(48)
    expect(hoursOf('2026-12-29', { day: '2026-12-29', minutes: 9 * 60 + 25 })[0]).toBe('09:30')
    expect(hoursOf('2026-12-29', { day: '2026-12-29', minutes: 9 * 60 + 26 })[0]).toBe('10:00')
    expect(hoursOf('2026-12-29', { day: '2026-12-29', minutes: 23 * 60 + 40 })).toEqual([])
  })
  it('starts at tomorrow 08:00; another day keeps the hour, today takes its first one when that hour is over', () => {
    expect(firstOffer({ day: '2026-12-31' })).toEqual({ on: true, day: '2027-01-01', time: '08:00' })
    const clock = { day: '2026-12-29', minutes: 15 * 60 }
    expect(onDay({ on: true, day: '2026-12-30', time: '18:30' }, '2026-12-29', clock).time).toBe('18:30')
    expect(onDay({ on: true, day: '2026-12-30', time: '08:00' }, '2026-12-29', clock).time).toBe('15:30')
    expect(onDay({ on: true, day: '2026-12-30', time: '08:00' }, '2026-12-29', { day: '2026-12-29', minutes: 23 * 60 + 50 }).time).toBe('')
  })
  it('says whose clock it is, and says so when this computer has another one', () => {
    expect(clockWords('Europe/Rome', 'Europe/Rome')).toBe('Italian time')
    expect(clockWords('Europe/Rome', 'America/New_York')).toBe('Italian time, not the clock of this computer')
    expect(clockWords('Europe/London', 'Europe/Rome')).toBe('Time of London, not the clock of this computer')
    expect(zoneWords('America/New_York')).toBe('time of New York')
    expect(whenWords('2027-01-02', '08:00', 2027)).toBe('Sat 2 Jan, 08:00')
    expect(whenWords('2027-01-02', '08:00', 2026)).toBe('Sat 2 Jan 2027, 08:00')
  })
})

describe('the button', () => {
  it('says "Plan" where the window says "Publish", with the same numbers', () => {
    const tally = { changes: 41, ended: 0, delete: 0, moved: 0, removedValues: 0 }, markets = { one: 'market', many: 'markets' }
    expect(planButton(planButtonText(tally, ['a', 'b'], markets, ['c']))).toBe('Plan 41 changes to 2 markets · skip 1 market with problems')
    expect(planButton(planButtonText({ ...tally, changes: 0, ended: 2 }, ['a'], markets))).toBe('Plan: end 2 listings')
    expect(planButton(planButtonText({ ...tally, changes: 0 }, [], markets))).toBe('Nothing to publish')
    expect(planButton(manyPublishButtonText({ listings: 3, changes: 12, markets: 2, problems: 0, expired: 0 } as never))).toBe('Plan 12 changes to 2 markets')
    expect(planButton('Send draft to Shopify')).toBe('Plan: send draft to Shopify')
  })
  it('"On a day" is held while the plans are read, when they can not be read, and when the server has it off', () => {
    expect(dayHeld({ state: 'loading', on: false })).toMatch(/being read/)
    expect(dayHeld({ state: 'failed', on: false })).toMatch(/could not be read/)
    expect(dayHeld({ state: 'ready', on: false })).toBe('Planned publishing is switched off on this server.')
    expect(dayHeld({ state: 'ready', on: true })).toBeNull()
  })
})

describe('a plan in words', () => {
  it('each state has its word, and never says "sent" when nothing was', () => {
    expect(stateOf(plan())).toEqual({ label: 'Planned', tone: 'info' })
    expect(stateOf(plan({ triesAgainAt: 'x' })).label).toBe('Trying again')
    expect(stateOf(plan({ status: 'CHECKING' })).label).toBe('Checking now')
    expect(stateOf(plan({ status: 'ASKED' }))).toEqual({ label: 'Not sent', tone: 'danger' })
    expect(stateOf(plan({ status: 'SENT' })).label).toBe('Going out')
    for (const [result, label] of [['OK', 'Went out'], ['PART', 'Went out in part'], ['NOT', 'Not sent'], ['UNSURE', 'Look at the channel']] as const) expect(stateOf(plan({ status: 'SENT', result })).label).toBe(label)
  })
  it('says what to do: another hour when nothing changed, the product when something did', () => {
    expect(sentenceOf(plan())).toBe('It goes out on Sat 2 Jan 2027, 08:00, only when nothing changed until then.')
    expect(sentenceOf(plan({ status: 'ASKED' }))).toContain('give the plan another hour')
    expect(sentenceOf(plan({ status: 'ASKED', canMove: false }))).toContain('Open the product')
    expect(sentenceOf(plan({ status: 'ASKED', canMove: false, here: false }))).toBe('Nothing was sent. The product is not there any more.')
    expect(sentenceOf(plan({ status: 'SENT', resultWords: 'It went to eBay · IT.' }))).toBe('It went to eBay · IT.')
  })
  it('what needs a person stands first, then by the hour', () => {
    const plans = [plan({ id: 'late', goesAt: '2027-02-01' }), plan({ id: 'gone', status: 'SENT', result: 'OK', goesAt: '2026-01-01' }), plan({ id: 'soon', goesAt: '2027-01-01' }), plan({ id: 'part', status: 'SENT', result: 'PART', goesAt: '2027-03-01' }), plan({ id: 'asked', status: 'ASKED' })]
    expect(inOrder(plans).map(one => one.id)).toEqual(['asked', 'part', 'soon', 'late', 'gone'])
    expect(plans.filter(needsYou)).toHaveLength(2)
    expect(countWords(plans)).toBe('2 planned · 2 need you · 1 went out')
    expect(countWords([plan({ status: 'ASKED' })], 3)).toBe('3 planned · 1 needs you')
  })
  it('only the open plans of the same press and hour go along', () => {
    const mine = plan({ id: 'a', groupId: 'g' }), others = [mine, plan({ id: 'b', groupId: 'g' }), plan({ id: 'c', groupId: 'g', goesAt: '2027-01-03' }), plan({ id: 'd', groupId: 'g', status: 'SENT' }), plan({ id: 'e', groupId: 'h' })]
    expect(together(mine, others).map(one => one.id)).toEqual(['b'])
    expect(together(plan(), others)).toEqual([])
  })
  it('after a press: what was done, and what was left with its reason', () => {
    expect(changedWords({ done: [plan()], left: [{ id: 'x', sku: 'HAT', reason: 'It went out already.' }, { id: 'y', sku: null, reason: 'Gone.' }] }, 'moved')).toEqual({ title: '1 plan was moved.', left: ['HAT: It went out already.', 'Gone.'] })
    expect(plannedTitle({ plans: [plan()], left: [] })).toBe('Planned for Sat 2 Jan 2027, 08:00')
    expect(plannedTitle({ plans: [plan(), plan()], left: [] })).toBe('2 products are planned for Sat 2 Jan 2027, 08:00')
  })
})

describe('a plan of the old list wizard', () => {
  it('🔴 never says that Nexus looks again before it goes: the old job does not', () => {
    const old = plan({ old: true, canMove: false, why: ['It was planned in the old list wizard.'] })
    expect(sentenceOf(old)).toBe('Its hour is Sat 2 Jan 2027, 08:00.')
    expect([stateOf(old).label, needsYou(old), countWords([old])]).toEqual(['Planned', false, '1 planned'])
    expect(sentenceOf(plan({ old: true, status: 'SENT', result: 'OK', resultWords: 'It went out.' }))).toBe('It went out.')
  })
})
