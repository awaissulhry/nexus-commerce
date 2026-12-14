/** AreaStates (ISR v2 Addendum 1): the refresh-failed and 409 banners, server markup (Node, no DOM). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ConflictBanner, RefreshFailedBanner } from './AreaStates'

const text = (m: string) => m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const noop = () => {}

describe('RefreshFailedBanner', () => {
  it('one warning banner (status): "Could not refresh …", the server words, one Try again', () => {
    const out = renderToStaticMarkup(createElement(RefreshFailedBanner, { thing: 'the stock', error: 'Nexus answered 503.', onRetry: noop }))
    expect(out).toContain('nds-banner warning')
    expect(out).toContain('role="status"')
    expect(text(out)).toBe('Could not refresh the stock Nexus answered 503. What you see is from the last read. Try again')
    expect(out.match(/Try again/g)).toHaveLength(1)
  })

  it('no error: nothing', () => {
    expect(renderToStaticMarkup(createElement(RefreshFailedBanner, { thing: 'the stock', error: null, onRetry: noop }))).toBe('')
  })
})

describe('ConflictBanner', () => {
  it('a 409: the server sentence as the text, one "Load the new numbers", role=alert', () => {
    const out = renderToStaticMarkup(createElement(ConflictBanner, { sentence: 'Someone counted this bin a minute ago.', onReload: noop }))
    expect(out).toContain('role="alert"')
    expect(text(out)).toBe('Someone counted this bin a minute ago. Load the new numbers')
    expect(out.match(/Load the new numbers/g)).toHaveLength(1)
  })

  it('no sentence: nothing', () => {
    expect(renderToStaticMarkup(createElement(ConflictBanner, { sentence: '  ', onReload: noop }))).toBe('')
  })
})
