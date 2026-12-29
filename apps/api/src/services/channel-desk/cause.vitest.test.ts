/** Channels — faults put together by cause: what counts as the same fault, and what a person reads. Every message is invented or a channel's public wording. */
import { describe, expect, it } from 'vitest'
import { causeOf, causeWords, fieldWords, jobSays, withoutNumbers, type CauseCount } from './cause.js'

const ebay = (message: string, code: string | null = null, market: string | null = 'IT', fields?: string[]) => causeOf({ channel: 'EBAY', market, code, message, fields })
const count = (over: Partial<CauseCount> = {}): CauseCount => ({ products: 9, changes: 9, kinds: { price: 0, stock: 0, other: 9 }, stoppedHere: false, ...over })

describe('the same cause for many products', () => {
  it('one missing field of one market is one cause, in every language and with the field from the channel', () => {
    const a = causeOf({ channel: 'AMAZON', market: 'IT', code: '90220', message: "'fabric_type' è obbligatorio ma non è stato fornito.", fields: ['fabric_type'] })
    const b = causeOf({ channel: 'AMAZON', market: 'IT', code: null, message: "'fabric_type' is required but missing." })
    expect(a).toMatchObject({ kind: 'MISSING', field: 'fabric_type', market: 'IT', again: false })
    expect(b.key).toBe(a.key)
    expect(causeOf({ channel: 'AMAZON', market: 'DE', code: '90220', message: '', fields: ['fabric_type'] }).key).not.toBe(a.key)
  })
  it('the selling limit is one cause for the whole account', () => {
    expect(ebay('You have reached the amount you can list this month.')).toMatchObject({ kind: 'LIMIT', again: false, tone: 'danger' })
    expect(ebay('You have reached the amount you can list this month.', '1', 'DE').key).toBe(ebay('You have reached the number of items you can list', null, 'IT').key)
  })
  it('no answer and too many calls can go again; a refusal cannot', () => {
    for (const message of ['fetch failed', 'HTTP 503 Service Unavailable', 'The request timed out', 'socket hang up']) expect(ebay(message)).toMatchObject({ kind: 'NO_ANSWER', again: true, tone: 'warning' })
    expect(ebay('Too many requests')).toMatchObject({ kind: 'BUSY', again: true })
    expect(ebay('Your title holds a word that eBay does not allow')).toMatchObject({ kind: 'REFUSED', again: false })
  })
  it('an unknown fault: the numbers and names in the words do not split it, other words do', () => {
    const a = ebay('Variation "RV-1" has 3 pictures too many for item 110045')
    expect(ebay('Variation "RV-2" has 12 pictures too many for item 110099').key).toBe(a.key)
    expect(ebay('The policy is not valid any more').key).not.toBe(a.key)
  })
  it('a price that holds "500" is not a server fault', () => {
    expect(ebay('The price €1,500 is over the highest price of this category').kind).toBe('REFUSED')
  })
})

describe('the words', () => {
  it('names the field in our words, and the place in full', () => {
    expect(fieldWords('AMAZON', 'fabric_type')).toMatch(/^[A-Z][a-z]+/)
    const cause = causeOf({ channel: 'EBAY', market: 'IT', code: '21919303', message: 'Manca la caratteristica obbligatoria "Marca".', fields: ['Marca'] })
    expect(causeWords(cause, 'EBAY', count({ stoppedHere: true, suggested: 9 }))).toEqual({
      title: '9 products have no “Brand” for eBay Italy', why: 'Nexus stopped them before sending. Nexus has a suggestion for all 9.',
    })
    expect(causeWords(cause, 'EBAY', count({ products: 1, suggested: 0 })).title).toBe('1 product has no “Brand” for eBay Italy')
    expect(causeWords(cause, 'EBAY', count({ suggested: 4 })).why).toBe('eBay asks for it. Nexus has a suggestion for 4 of 9.')
  })
  it('says what helps: a limit is not sent again, no answer says if the channel answers now', () => {
    const prices = count({ products: 5, changes: 5, kinds: { price: 5, stock: 0, other: 0 } })
    expect(causeWords(ebay('selling limit'), 'EBAY', prices)).toEqual({ title: '5 new prices refused: over your eBay selling limit', why: 'The old values stay on eBay. Sending again does not help before eBay raises the limit.' })
    const lost = ebay('fetch failed')
    expect(causeWords(lost, 'EBAY', count({ answersSince: null })).why).toBe('eBay still gives no answer. Wait, then send again.')
    expect(causeWords(lost, 'EBAY', count({ answersSince: '2026-12-24T03:41:00.000Z' })).why).toBe('eBay answers again, so you can send them now.')
  })
})

it('an error names no inner number of an account', () => {
  expect(withoutNumbers('Held, nothing sent: no Amazon token for this account (Connection cmy2a3q6k08ote97 has no credentials — reconnect the account.).')).toBe('Held, nothing sent: no Amazon token for this account (this account has no credentials — reconnect the account.).')
  expect(withoutNumbers('ChannelConnection abc_def-12345 is not active. Connection lost at the channel')).toBe('this account is not active. Connection lost at the channel')
})
it('what a job says of itself reads as words, never as "tooEarly=1"', () => {
  expect(jobSays('manual scheduled=0 due=2 sent=0 failed=0 skipped=1 tooEarly=1')).toBe('Due 2, skipped 1, too early 1')
  expect(jobSays('evaluated=0 changed=0')).toBe('Nothing to do')
  expect(jobSays('plans=3 dryRun=true markets=IT,DE')).toBe('Plans 3, dry run, markets IT,DE')
  expect(jobSays('1264 of 1264 suggestion(s) stored; 644 supply change(s)')).toBe('1264 of 1264 suggestions stored; 644 supply changes')
  expect(jobSays('4 new orders')).toBe('4 new orders')
})
