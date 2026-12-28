import { describe, expect, it } from 'vitest'
import { goesTo, readRoom, showOf, showWord, tabOf } from './address'

const p = (s: string) => new URLSearchParams(s)
describe('old links of the Control room', () => {
  it('open the place their part moved to', () => expect(['', 'tab=who', 'tab=levers', 'tab=today', 'tab=guardrails', 'tab=campaigns', 'tab=foresight', 'tab=history&view=next', 'tab=map', 'tab=nonsense'].map((s) => tabOf(p(s)))).toEqual(['helpers', 'helpers', 'helpers', 'helpers', 'campaigns', 'campaigns', 'next', 'next', 'map', 'helpers']))
  it('what happened is in the change log now', () => { expect(goesTo(p('tab=activity'))).toBe('/marketing/ads/changelog'); expect(goesTo(p('tab=history'))).toBe('/marketing/ads/changelog'); expect(goesTo(p('tab=history&view=next'))).toBeNull(); expect(goesTo(p('tab=levers'))).toBeNull() })
  it('the limits are in the Ads settings now, each part where it stands there', () => {
    const at = (s: string) => goesTo(p(s))
    expect(at('tab=limits')).toBe('/marketing/ads/settings?tab=limits'); expect(at('tab=strategy')).toBe('/marketing/ads/settings?tab=limits'); expect(at('tab=strategy&market=IT')).toBe('/marketing/ads/settings?tab=limits&open=IT'); expect(at('tab=limits&market=all')).toBe('/marketing/ads/settings?tab=limits')
    expect(at('tab=limits&view=brakes&market=IT')).toBe('/marketing/ads/settings?tab=limits'); expect(at('tab=limits&view=terms')).toBe('/marketing/ads/rules-automation/negative-targeting?protected=1'); expect(at('tab=limits&view=server')).toBe('/marketing/ads/settings?tab=automation')
  })
  it('are written in the words of today, and the rest of the address stays', () => { expect(readRoom(p('tab=levers&channels=amazon')).toString()).toBe('channels=amazon'); expect(readRoom(p('tab=history&view=next')).toString()).toBe('tab=next') })
  it('the window of the campaigns that nobody helps is a list now', () => expect(readRoom(p('win=nobody&channels=amazon')).toString()).toBe('channels=amazon&tab=campaigns&gap=none'))
  it('a tile in the address: there and back', () => { for (const s of ['AUTO', 'ASK', 'quiet'] as const) expect(showOf(showWord(s))).toBe(s); expect(showOf(null)).toBeNull(); expect(showWord(null)).toBeNull() })
})
