/** ReadError (R-V1): server markup (Node, no DOM). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ReadError } from './ReadError'

const text = (m: string) => m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const noop = () => {}

describe('ReadError', () => {
  it('nothing shown: DS EmptyState, "Could not read …", the server words, one Try again', () => {
    const out = renderToStaticMarkup(createElement(ReadError, { thing: 'the ship queue', error: 'Nexus answered 503.', shown: false, onRetry: noop }))
    expect(out).toContain('nds-empty')
    expect(text(out)).toBe('Could not read the ship queue Nexus answered 503. Try again')
    expect(out.match(/Try again/g)).toHaveLength(1)
  })

  it('data shown: one warning banner "Could not refresh …"', () => {
    const out = renderToStaticMarkup(createElement(ReadError, { thing: 'the ship queue', error: 'Busy', shown: true, onRetry: noop }))
    expect(out).not.toContain('nds-empty')
    expect(out).toContain('warning')
    expect(text(out)).toContain('Could not refresh the ship queue')
    expect(text(out)).toContain('Busy. What you see is from the last read.')
  })

  it('no error: nothing', () => {
    expect(renderToStaticMarkup(createElement(ReadError, { thing: 'x', error: null, shown: true, onRetry: noop }))).toBe('')
  })
})
