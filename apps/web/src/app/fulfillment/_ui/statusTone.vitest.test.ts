import { describe, expect, it } from 'vitest'
import { STATUS_TONES, isrStatusTone, statusDot, statusTone, tonedWords, type StatusTone } from './statusTone'

describe('statusTone (R4: one word, one tone)', () => {
  const cases: Array<[string, StatusTone]> = [
    // neutral
    ['Draft', 'neutral'], ['To pick', 'neutral'], ['Ready to pick', 'neutral'], ['Not packed', 'neutral'], ['Cancelled', 'neutral'],
    ['Pending', 'neutral'], ['Awaiting payment', 'neutral'], ['Refunded', 'neutral'], ['This week', 'neutral'], ['Closed', 'neutral'],
    // info
    ['Processing', 'info'], ['Packed', 'info'], ['Label printed', 'info'], ['Planning', 'info'], ['Open', 'info'],
    ['Sending', 'info'], ['In progress', 'info'], ['Due tomorrow', 'info'], ['Ready to hand over', 'info'], ['Pending at Amazon', 'info'],
    // success
    ['Picked', 'success'], ['Shipped', 'success'], ['In transit', 'success'], ['Delivered', 'success'], ['Complete', 'success'], ['Partly complete', 'success'],
    ['At Amazon', 'success'], ['Sent', 'success'], ['Ready', 'success'], ['Completed', 'success'],
    // warning
    ['On hold', 'warning'], ['Held', 'warning'], ['Partially shipped', 'warning'], ['Ready to ship', 'warning'], ['New', 'warning'],
    ['Received', 'warning'], ['Waiting', 'warning'], ['Not sent', 'warning'], ['Picking', 'warning'], ['Due today', 'warning'],
    ['Label to buy', 'warning'], ['Tracking to enter', 'warning'], ['Off', 'warning'], ['Pick where it goes', 'warning'],
    // danger
    ['Failed', 'danger'], ['Stopped', 'danger'], ['Returned', 'danger'], ['Unfulfillable', 'danger'], ['Invalid', 'danger'],
    ['Overdue', 'danger'], ['Rejected by Amazon', 'danger'], ['Exception', 'danger'],
  ]
  it.each(cases)('%s → %s', (word, tone) => expect(statusTone(word)).toBe(tone))

  it('the ruling where pages disagreed: Processing info (Orders had warning), Shipped success', () => {
    expect(statusTone('Processing')).toBe('info')
    expect(statusTone('Shipped')).toBe('success')
  })

  it('case and spaces do not matter; a count after the word keeps its tone; unknown is neutral', () => {
    expect(statusTone('PROCESSING')).toBe('info')
    expect(statusTone('  on   hold ')).toBe('warning')
    expect(statusTone('Short 2')).toBe('warning')
    expect(statusTone('Lost in post')).toBe('neutral')
    expect(statusTone('')).toBe('neutral')
    expect(statusTone(null)).toBe('neutral')
  })

  it('every word is in the table once', () => {
    const words = Object.values(STATUS_TONES).flat().map((w) => w.toLowerCase())
    expect(new Set(words).size).toBe(words.length)
  })

  it('a status Pill dots Ready to ship and Shipped', () => {
    expect(statusDot('Shipped')).toBe(true)
    expect(statusDot('Ready to ship')).toBe(true)
    expect(statusDot('Draft')).toBe(false)
    expect(statusDot(undefined)).toBe(false)
  })

  it('tonedWords: a page’s words with each word’s tone', () => {
    expect(tonedWords({ FAILED: 'Failed', SUCCESS: 'Sent' })).toEqual({ FAILED: { label: 'Failed', tone: 'danger' }, SUCCESS: { label: 'Sent', tone: 'success' } })
  })

  it('routing methods (O32bRoutingLog) and the O33 order words have one tone', () => {
    expect(['Rule match', 'Scored', 'Shared stock', 'Fallback', 'No warehouse', 'Held stock', 'Chosen by hand', 'Default warehouse'].map(statusTone))
      .toEqual(['info', 'neutral', 'neutral', 'warning', 'danger', 'neutral', 'neutral', 'neutral'])
    expect(['Shipped, tracking failed', 'Amazon MCF sends it', 'Shipped by Amazon', 'Shipped by Amazon (MCF)'].map(statusTone))
      .toEqual(['danger', 'info', 'success', 'success'])
  })

  it('ISR pages: In transit and Received are blue (I01, S01, R00); everything else as Outbound; Outbound unchanged', () => {
    expect(['In transit', 'Received', 'Received 3', 'Failed', 'Draft', 'On hold', 'Nope'].map(w => isrStatusTone(w)))
      .toEqual(['info', 'info', 'info', 'danger', 'neutral', 'warning', 'neutral'])
    expect(['In transit', 'Received'].map(w => statusTone(w))).toEqual(['success', 'warning'])
    expect(tonedWords({ IN_TRANSIT: 'In transit' }, 'isr')).toEqual({ IN_TRANSIT: { label: 'In transit', tone: 'info' } })
    expect(isrStatusTone(null)).toBe('neutral')
  })
})
