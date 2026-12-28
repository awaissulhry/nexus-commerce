import { describe, expect, it } from 'vitest'
import { instantsOf, plannedHold, plannedPublishOn, readWhen, tooLate, whenWords } from './when.js'

/** Publish on a day — the hour a person chooses is an hour on the clock of the business, and a doubtful one is refused. */
const ROME = 'Europe/Rome'
const now = new Date('2026-12-28T17:00:00Z')
const read = (day: unknown, time: unknown, zone: unknown = ROME, at = now) => readWhen({ day, time, zone }, ROME, at)

describe('the instant of an hour on the shop’s clock', () => {
  it('counts winter and summer time', () => {
    expect(read('2027-01-02', '08:00').goesAt.toISOString()).toBe('2027-01-02T07:00:00.000Z')
    expect(read('2027-04-02', '08:00').goesAt.toISOString()).toBe('2027-04-02T06:00:00.000Z')
    // The day of the change itself: before and after the jump.
    expect(read('2027-03-28', '01:45').goesAt.toISOString()).toBe('2027-03-28T00:45:00.000Z')
    expect(read('2027-03-28', '03:00').goesAt.toISOString()).toBe('2027-03-28T01:00:00.000Z')
  })
  it('the night the clock goes forward: 02:30 is refused, never guessed', () => {
    expect(instantsOf('2027-03-28', '02:30', ROME)).toEqual([])
    expect(() => read('2027-03-28', '02:30')).toThrow(/^Sun 28 Mar 2027, 02:30 does not exist: the clock goes one hour forward that night\. Choose another hour\.$/)
  })
  it('the night the clock goes back: 02:30 comes twice and is refused; 01:45 and 03:00 are one hour each', () => {
    const autumn = new Date('2026-10-20T10:00:00Z')
    expect(instantsOf('2026-10-25', '02:30', ROME).map(at => at.toISOString())).toEqual(['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'])
    expect(() => read('2026-10-25', '02:30', ROME, autumn)).toThrow(/comes twice/)
    expect(() => read('2026-10-25', '02:00', ROME, autumn)).toThrow(/comes twice/)
    expect(read('2026-10-25', '01:45', ROME, autumn).goesAt.toISOString()).toBe('2026-10-24T23:45:00.000Z')
    expect(read('2026-10-25', '03:00', ROME, autumn).goesAt.toISOString()).toBe('2026-10-25T02:00:00.000Z')
  })
  it('other clocks: half hours, no summer time, the other half of the world', () => {
    expect(instantsOf('2027-01-02', '08:00', 'Asia/Kolkata').map(at => at.toISOString())).toEqual(['2027-01-02T02:30:00.000Z'])
    expect(instantsOf('2027-01-02', '00:00', 'UTC').map(at => at.toISOString())).toEqual(['2027-01-02T00:00:00.000Z'])
    expect(instantsOf('2026-10-04', '02:30', 'Australia/Sydney')).toEqual([])
    expect(instantsOf('2027-01-01', '00:15', 'Pacific/Auckland').map(at => at.toISOString())).toEqual(['2026-12-31T11:15:00.000Z'])
  })
})

describe('what is refused', () => {
  it('no day, no hour, a day that is not there', () => {
    for (const [day, time] of [[undefined, '08:00'], ['2027-01-02', undefined], ['2027-02-30', '08:00'], ['2027-1-2', '08:00'], ['2027-01-02', '24:00'], ['2027-01-02', '8:00'], ['2027-01-02', '08:60']])
      expect(() => read(day, time), `${day} ${time}`).toThrow('Choose a day and an hour.')
  })
  it('an hour that is over or just now, and a day too far away', () => {
    expect(() => read('2026-12-28', '17:45')).toThrow(/is over/)
    expect(() => read('2026-12-28', '18:00')).toThrow(/is over/)
    expect(() => read('2026-12-28', '18:04')).toThrow(/less than 5 minutes away/)
    expect(read('2026-12-28', '18:05').goesAt.toISOString()).toBe('2026-12-28T17:05:00.000Z')
    expect(() => read('2027-06-28', '08:00')).toThrow('Choose a day in the next 180 days.')
  })
  it('a window that showed another clock than the one of the business', () => {
    expect(() => read('2027-01-02', '08:00', 'Europe/London')).toThrow(/time zone of this business is Europe\/Rome now/)
    expect(() => read('2027-01-02', '08:00', null)).toThrow(/time zone/)
  })
})

describe('the switch and the two hours', () => {
  it('is on without a line, off only with 0', () => {
    expect(plannedPublishOn({})).toBe(true)
    expect(plannedPublishOn({ NEXUS_ENABLE_PLANNED_PUBLISH: '1' })).toBe(true)
    expect(plannedPublishOn({ NEXUS_ENABLE_PLANNED_PUBLISH: '0' })).toBe(false)
  })
  it('two hours after the hour is still good, a moment more is not', () => {
    const goesAt = new Date('2027-01-02T07:00:00Z')
    expect(tooLate(goesAt, new Date('2027-01-02T09:00:00.000Z'))).toBe(false)
    expect(tooLate(goesAt, new Date('2027-01-02T09:00:00.001Z'))).toBe(true)
  })
  it('a batch that a plan made stops at the switch and after its time; every other batch never does', () => {
    const until = '2027-01-02T09:00:00.000Z', planned = { kind: 'publication-batch', planned: { until } }
    expect(plannedHold(planned, new Date('2027-01-02T08:59:00Z'), true)).toBeNull()
    expect(plannedHold(planned, new Date('2027-01-02T09:00:01Z'), true)).toMatch(/two hours over/)
    expect(plannedHold(planned, new Date('2027-01-02T08:00:00Z'), false)).toMatch(/switched off/)
    // A header that cannot be read is a doubt.
    expect(plannedHold({ planned: {} }, new Date('2027-01-02T08:00:00Z'), true)).toMatch(/two hours over/)
    expect(plannedHold({ kind: 'publication-batch' }, new Date('2030-01-01T00:00:00Z'), false)).toBeNull()
    expect(plannedHold(null, now, false)).toBeNull()
  })
  it('says the day with its year only when it is another one', () => {
    expect(whenWords('2027-01-02', '08:00', now)).toBe('Sat 2 Jan 2027, 08:00')
    expect(whenWords('2026-12-31', '23:15', now)).toBe('Thu 31 Dec, 23:15')
  })
})
