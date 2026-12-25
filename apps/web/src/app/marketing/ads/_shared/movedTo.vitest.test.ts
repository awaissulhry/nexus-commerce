import { describe, expect, it, vi } from 'vitest'
vi.mock('next/headers', () => ({ headers: vi.fn() }))
import { movedHref } from './movedTo'

describe('an old address that another page took over', () => {
  it('keeps what the old link asked, and its own part wins', () => {
    expect(movedHref('/marketing/ads/campaigns?chs=ebay&level=campaigns', { status: 'LIMITED', level: 'x' })).toBe('/marketing/ads/campaigns?chs=ebay&level=campaigns&status=LIMITED')
    expect(movedHref('/marketing/ads/campaigns', { a: ['1', '2'], b: undefined })).toBe('/marketing/ads/campaigns?a=1%2C2')
    expect(movedHref('/marketing/ads/campaigns', {})).toBe('/marketing/ads/campaigns')
  })
})
