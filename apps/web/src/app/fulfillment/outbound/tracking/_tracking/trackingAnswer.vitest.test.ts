/** Tracking to channels: "Request and answer" and "Send another carrier name", their words and when they are held. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AnswerCards } from './UploadDetail'
import { notLiveWords } from './trackingModel'
import { answerRows, carrierAsides, carrierHeld, carrierOutcome, sentRows, type TrackingAnswer } from './trackingAnswer'

const NOW = Date.parse('2026-12-28T12:00:00Z')
const answer = (over: Partial<TrackingAnswer> = {}): TrackingAnswer => ({
  id: 'u1', status: 'FAILED',
  sent: { orderNumber: 'TEST-1', trackingNumber: 'NR1', carrier: null, link: null, shippedAt: '2026-12-28T08:00:00Z', lines: [{ sku: 'A', quantity: 2 }] },
  answer: { at: '2026-12-28T10:00:00Z', error: 'Carrier not on the list', code: 'CARRIER', facts: [] }, tries: [{ at: '2026-12-28T10:00:00Z', ok: false, status: 400, words: 'Carrier not on the list' }],
  carrierNow: 'SDA', carriers: [{ key: 'SDA', label: 'SDA', channelName: 'SDA' }, { key: 'BRT', label: 'BRT', channelName: 'BRT' }, { key: 'OTHER', label: 'Other (type the name)', channelName: 'Other' }], ...over,
})

describe('Request and answer', () => {
  it('a refusal: what was told, the no in its own words, and each call', () => {
    const a = answer()
    expect(sentRows(a, 'eBay', NOW).find((r) => r.label === 'Carrier name for eBay')?.value).toBe('None that eBay knows')
    expect(answerRows(a, 'eBay', NOW).map((r) => r.label)).toEqual(['Last try', 'Answer', 'Code'])
    const text = renderToStaticMarkup(createElement(AnswerCards, { a, channel: 'eBay', now: NOW })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(text).toContain('What Nexus tells eBay')
    expect(text).toContain('refused · code 400 · Carrier not on the list')
  })
  it('a yes shows the numbers of the channel; no answer is said as it is', () => {
    expect(answerRows(answer({ status: 'SUCCESS', answer: { at: '2026-12-28T10:00:00Z', error: null, code: null, facts: [{ label: 'Shipping number at Etsy', value: '77' }] } }), 'Etsy', NOW)[1]).toEqual({ label: 'Shipping number at Etsy', value: '77' })
    expect(answerRows(answer({ status: 'PENDING', answer: { at: null, error: null, code: null, facts: [] } }), 'eBay', NOW)[0].value).toContain('has not answered')
  })
})

describe('Send another carrier name', () => {
  const held = (over: object) => carrierHeld({ busy: false, read: { data: answer() }, carrier: 'BRT', other: '', ...over })
  it('is held until a carrier is chosen that is not the one the channel got', () => {
    expect(held({})).toBeNull()
    expect(held({ carrier: '' })).toBe('Choose the carrier.')
    expect(held({ carrier: 'SDA' })).toContain('gets this name already')
    expect(held({ carrier: 'OTHER' })).toBe('Type the name of the carrier.')
    expect(held({ carrier: 'OTHER', other: 'Corriere Prova' })).toBeNull()
    expect(held({ read: null })).toBe('The carriers are not read yet.')
    expect(held({ busy: true })).toBe('Sending…')
  })
  it('says what the name means there, and when nothing leaves', () => {
    expect(carrierAsides('AMAZON', 'OTHER')[0]).toContain('Valid Tracking Rate')
    expect(carrierAsides('ETSY', 'BRT')[0]).toContain('Etsy keeps the first tracking')
    expect(notLiveWords({ EBAY: 'dry run (X off)' }, 'EBAY')).toContain('dry run')
    expect(notLiveWords({ ETSY: 'off: nothing is sent' }, 'ETSY')).toContain('switched off')
    expect(notLiveWords({ EBAY: 'live' }, 'EBAY')).toBeNull()
  })
  it('the answer: queued, refused in the server\'s words, or not sure', () => {
    expect(carrierOutcome(200, { carrier: 'BRT', queued: true }, 'TEST-1', 'eBay')).toMatchObject({ kind: 'done', notice: { tone: 'success', title: 'TEST-1 goes to eBay again' } })
    expect(carrierOutcome(200, { queued: false }, 'TEST-1', 'eBay')).toMatchObject({ kind: 'done', notice: { tone: 'warning' } })
    expect(carrierOutcome(409, { error: 'Somebody chose another carrier' }, 'TEST-1', 'eBay')).toEqual({ kind: 'refused', words: 'Somebody chose another carrier' })
    expect(carrierOutcome(null, null, 'TEST-1', 'eBay')).toEqual({ kind: 'unsure' })
  })
})
