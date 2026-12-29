import { describe, expect, it } from 'vitest'
import { clockOf, deadlineOf, durationWords } from './message-clock.js'

const at = (iso: string) => new Date(`2027-01-07T${iso}:00Z`)
const now = at('09:00')
const base = { firstInAt: at('08:00'), lastInAt: at('08:00'), now }

describe('clockOf', () => {
  it('Amazon: 24 hours from the first unanswered message, red under 4 hours, late after it', () => {
    expect(clockOf({ ...base, channel: 'AMAZON', answerSince: at('08:00') })).toMatchObject({ kind: 'SCORE', tone: 'neutral', words: '23 h left' })
    const yesterday = new Date('2027-01-06T12:00:00Z')
    expect(clockOf({ ...base, channel: 'AMAZON', answerSince: yesterday })).toMatchObject({ tone: 'danger', words: '3 h left' })
    expect(clockOf({ ...base, channel: 'AMAZON', answerSince: new Date('2027-01-06T15:30:00Z') })).toMatchObject({ tone: 'warning', words: '6 h left' })
    expect(clockOf({ ...base, channel: 'AMAZON', answerSince: new Date('2027-01-06T07:00:00Z') })).toMatchObject({ tone: 'danger', words: 'Late by 2 h' })
  })

  it('a new message of the buyer does not start the Amazon clock again', () => {
    expect(deadlineOf({ channel: 'AMAZON', answerSince: at('01:00'), firstInAt: at('01:00'), lastInAt: at('08:59') })!.answerBy.toISOString()).toBe('2027-01-08T01:00:00.000Z')
  })

  it('Etsy counts only the first message of a chat; later ones are our own goal', () => {
    expect(clockOf({ ...base, channel: 'ETSY', answerSince: at('08:00') })?.kind).toBe('SCORE')
    expect(clockOf({ ...base, channel: 'ETSY', firstInAt: new Date('2027-01-01T08:00:00Z'), answerSince: at('08:00') })?.kind).toBe('GOAL')
  })

  it('Instagram: a window from the LAST message; after 24 hours only by hand, after 7 days closed, never "late"', () => {
    expect(clockOf({ ...base, channel: 'INSTAGRAM', answerSince: new Date('2027-01-06T11:00:00Z'), lastInAt: new Date('2027-01-06T11:00:00Z') })).toMatchObject({ kind: 'WINDOW', tone: 'warning', words: 'Window closes in 2 h' })
    expect(clockOf({ ...base, channel: 'INSTAGRAM', answerSince: new Date('2027-01-05T11:00:00Z'), lastInAt: new Date('2027-01-05T11:00:00Z') })).toMatchObject({ kind: 'WINDOW', tone: 'warning', words: 'Only by hand, 5 days left' })
    expect(clockOf({ ...base, channel: 'MESSENGER', answerSince: new Date('2026-12-31T10:00:00Z'), lastInAt: new Date('2026-12-31T10:00:00Z') })).toMatchObject({ tone: 'warning', words: 'Only by hand, 1 h left' })
    expect(clockOf({ ...base, channel: 'INSTAGRAM', answerSince: new Date('2026-12-31T09:00:00Z'), lastInAt: new Date('2026-12-31T09:00:00Z') })).toMatchObject({ tone: 'neutral', words: 'Window closed' })
    // WhatsApp has no wall for us: nobody answers there from Nexus.
    expect(clockOf({ ...base, channel: 'WHATSAPP', answerSince: at('08:00') })).toMatchObject({ kind: 'GOAL', words: '23 h left' })
  })

  it('eBay and the shop: our own goal, never red', () => {
    expect(clockOf({ ...base, channel: 'EBAY', answerSince: at('08:00'), goals: { EBAY: 2 } })).toMatchObject({ kind: 'GOAL', tone: 'warning', words: '1 h left' })
    expect(clockOf({ ...base, channel: 'SHOPIFY', answerSince: at('08:00'), goals: { SHOPIFY: 0 } })?.answerBy.toISOString()).toBe('2027-01-08T08:00:00.000Z')
    expect(clockOf({ ...base, channel: 'EBAY', answerSince: at('01:00'), goals: { EBAY: 2 } })).toMatchObject({ tone: 'warning', words: 'Late by 6 h' })
  })

  it('our goal makes a fixed clock shorter, never longer; it never says that an open window is closed', () => {
    const hours = (channel: string, goal: number) => { const d = deadlineOf({ ...base, channel, answerSince: at('08:00'), goals: { [channel]: goal } })!; return [(d.answerBy.getTime() - at('08:00').getTime()) / 3_600_000, d.kind] }
    expect([hours('AMAZON', 20), hours('AMAZON', 48), hours('ETSY', 20), hours('ETSY', 72)]).toEqual([[20, 'SCORE'], [24, 'SCORE'], [20, 'SCORE'], [24, 'SCORE']])
    expect([hours('INSTAGRAM', 12), hours('MESSENGER', 48)]).toEqual([[12, 'GOAL'], [24, 'WINDOW']])
    expect(clockOf({ ...base, channel: 'INSTAGRAM', answerSince: new Date('2027-01-06T19:00:00Z'), lastInAt: new Date('2027-01-06T19:00:00Z'), goals: { INSTAGRAM: 12 } })?.words).toBe('Late by 2 h')
  })

  it('nobody waits: no clock', () => expect(clockOf({ ...base, channel: 'AMAZON', answerSince: null })).toBeNull())

  it('words for a time', () => expect([30_000, 50 * 60_000, 47 * 3_600_000, 72 * 3_600_000].map(durationWords)).toEqual(['1 min', '50 min', '47 h', '3 days']))
})
