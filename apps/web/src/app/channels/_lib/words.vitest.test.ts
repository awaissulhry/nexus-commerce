/** The words of Channels and Settings: times, ends, money. */
import { describe, expect, it } from 'vitest'
import { agoWords, changeLine, channelShort, dayWords, leftAtChannel, leftWords, momentWords, valueWords, ordersChoices, ordersWords } from './words'

/** A time on the wall of the shop, in summer and in winter, whatever clock the test machine has. */
const at = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(Date.UTC(year, month, day, hour - (month > 2 && month < 9 ? 2 : 1), minute))
const now = at(2027, 0, 7, 9, 12)
describe('times', () => {
  it('names the day the way a person says it', () => {
    expect([dayWords(at(2027, 0, 7, 0, 1), now), dayWords(at(2027, 0, 6, 23, 59), now), dayWords(at(2027, 0, 4, 16, 12), now), dayWords(at(2026, 8, 14), now)]).toEqual(['Today', 'Yesterday', 'Mon 4 Jan', '14 Sep 2026'])
    expect([momentWords(at(2027, 0, 7, 8, 20), now), momentWords(at(2027, 0, 4, 16, 12), now)]).toEqual(['today 08:20', 'Mon 4 Jan 16:12'])
  })
  it('counts back and forward', () => {
    expect([agoWords(at(2027, 0, 7, 9, 12), now), agoWords(at(2027, 0, 7, 9, 10), now), agoWords(at(2027, 0, 7, 6, 12), now), agoWords(at(2027, 0, 1, 6, 12), now)]).toEqual(['just now', '2 min ago', '3 h ago', 'Fri 1 Jan'])
    expect([leftWords(at(2028, 2, 14), now), leftWords(at(2027, 0, 26, 9, 12), now), leftWords(at(2027, 0, 7, 10, 2), now), leftWords(at(2027, 0, 7, 9, 0), now)]).toEqual(['14 months left', '19 days left', '50 min left', 'ended'])
  })
})
describe('values', () => {
  it('money has its sign; a number without money stays a number; nothing is never 0', () => {
    expect([valueWords('529', 'EUR'), valueWords('47', 'GBP'), valueWords('1234.5', 'SEK'), valueWords('22', null), valueWords(null, 'EUR')]).toEqual(['€529.00', '£47.00', '1,234.50 SEK', '22', null])
    expect(changeLine({ label: 'Price', from: null, to: '9.9', currency: 'EUR' })).toEqual({ label: 'Price', from: null, to: '€9.90' })
    expect([channelShort('EBAY'), channelShort(null)]).toEqual(['eB', 'Nx'])
  })
})

describe('what is left after "Disconnect"', () => {
  const hint = { url: 'https://shop.example.test/apps', label: 'Settings, then Apps', detail: 'Only the shop can take the app away.' }
  it('nothing, when the channel took the right away', () => {
    expect(leftAtChannel({ revokedAtChannel: true, revokeHint: null }, 'eBay')).toBeNull()
  })
  it('the place and the way to it, when only a person can do it', () => {
    expect(leftAtChannel({ revokedAtChannel: false, revokeHint: hint }, 'Shopify')).toEqual({
      title: 'One step is left at Shopify',
      text: 'Nexus does not use the account any more, but Shopify still lists Nexus as allowed. You find it here: Settings, then Apps.',
      link: { href: hint.url, words: 'Open Shopify' },
    })
  })
  it('a sentence also for a channel without a known place', () => {
    const left = leftAtChannel({ revokedAtChannel: false, revokeHint: null }, 'Etsy')
    expect(left?.text).toContain('Take Nexus away in the settings of Etsy.')
    expect(left?.link).toBeNull()
  })
})

describe('the orders of a Shopify shop that was connected again', () => {
  const now = new Date('2026-12-24T18:00:00Z')
  const orders = { shop: 'a-test.myshopify.com', switchOn: true, since: null, openOrders: 0, earlier: null }
  it('says from when they are read, or that a person has to say it', () => {
    expect(ordersWords({ ...orders, since: '2026-12-24T17:05:00Z' }, now)).toEqual({ words: 'Orders are read from today 18:05 on.', ask: false })
    expect(ordersWords(orders, now)).toMatchObject({ ask: true })
  })
  it('a shop that was never here before has one choice; both say that orders take stock', () => {
    expect(ordersChoices(orders, now)).toEqual([{ id: 'now', label: 'From now on (today 19:00)', happens: ['Each new order takes its pieces out of your stock, on every channel.', 'Older orders do not come in.'] }])
  })
  it('🔴 the old day is the second choice, with the days it was away, and it promises no number of orders', () => {
    const [first, second, ...more] = ordersChoices({ ...orders, openOrders: 2, earlier: { since: '2026-10-01T08:00:00Z', awaySince: '2026-12-21T09:30:00Z', awayDays: 4 } }, now)
    expect(more).toEqual([])
    expect(first.happens.join(' ')).toMatch(/4 days\) do not come in.*2 orders of this shop are still open here/)
    expect(second.id).toBe('earlier')
    expect(second.happens.join(' ')).toMatch(/4 days of orders can come in, and they take stock too\. Each one comes when something happens to it in Shopify, not all at once\. 2 orders still open here go on as before/)
  })
})
