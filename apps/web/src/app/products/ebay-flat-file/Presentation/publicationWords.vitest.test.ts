import { describe, expect, it } from 'vitest'
import { outcomesDone, outcomeWords } from './publicationWords'

const outcome = (status: string, message?: string) => ({ listingId: 'l', itemId: '110000000001', status, message })

describe('the result of a send to eBay', () => {
  it('is a sentence, never the status code', () => {
    for (const status of ['applied', 'unchanged', 'superseded', 'excluded', 'inventory-managed', 'error', 'something-new'])
      expect(outcomeWords(outcome(status)).title).not.toMatch(/inventory-managed|superseded|applied|something-new/)
    expect(outcomeWords(outcome('applied'))).toEqual({ title: 'Item 110000000001: eBay has it now', tone: 'success', text: 'Nexus read the listing back and it is what you sent.' })
  })
  it('a refusal keeps the reason the server gave', () => {
    expect(outcomeWords(outcome('error', 'The account must sign in again.')).text).toBe('The account must sign in again.')
    expect(outcomeWords({ ...outcome('excluded', 'This destination has no live ItemID'), itemId: '' })).toMatchObject({ title: 'Left out', text: 'This listing is not live on eBay.' })
  })
  it('a send that a newer change overtook WAS sent: it must not read as "nothing was sent"', () => {
    const words = outcomeWords(outcome('superseded', 'The reviewed payload was submitted, but newer local work was not marked as submitted'))
    expect(words.title).toBe('Item 110000000001: eBay has what you reviewed')
    expect(words.text).toContain('newer change is not on eBay yet')
  })
  it('only a refusal can be sent again from the same review', () => {
    expect(outcomesDone(null)).toBe(false)
    expect(outcomesDone([outcome('applied'), outcome('inventory-managed')])).toBe(true)
    expect(outcomesDone([outcome('applied'), outcome('error')])).toBe(false)
  })
})
