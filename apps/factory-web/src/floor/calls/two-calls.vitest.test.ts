import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { cardToShow } from './model'
import { CallsStrip } from './view/CallsStrip'

/** Two calls at once: who goes to one of them has read who, what and where, and sees that there is another. */

const css = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const over = css('../frame/calls-over.css')
const calls = (id: string) => designScreen.cases.find((one) => one.id === id)!.model.frame.calls!
const draw = (id: string) => {
  const { list, sent, cards, number, unsent } = calls(id)
  const strip = createElement(CallsStrip, { calls: list, sent, cards, number, unsent, onPress: () => undefined, onDrawn: () => undefined, onBasket: () => undefined })
  return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-calls', 'floor-tasks']) }, strip))
}

describe('two calls at once', () => {
  it('one stands whole and the other behind one press; two people hurt stand both', () => {
    expect(draw('two').match(/class="fw-call"/g)).toHaveLength(1)
    expect(draw('two')).toContain('aria-expanded="false"')
    expect(draw('two-hurt').match(/class="fw-call"/g)).toHaveLength(2)
    expect(draw('two-hurt')).not.toContain('aria-expanded')
  })
  it('only the buttons of the first card stay at the foot of the box: over a later one they lay on its words', () => {
    expect(over).toMatch(/\.fw-call-acts \{\s*position: sticky;/)
    expect(over).toMatch(/\.fw-calls-whole :is\(\.fw-call, \.fw-call-unsent\) ~ \.fw-call \.fw-call-acts \{\s*position: static;/)
    expect(over.indexOf('position: static')).toBeGreaterThan(over.indexOf('inset-block-end: 0;'))
  })
  it('the box is higher when there is more than one call, and never takes the whole page of a low phone', () => {
    const rule = /\.fw-calls-whole:has\(\.fw-call ~ :is\(\.fw-call, \[aria-expanded\]\)\) \{\s*max-block-size: ([^;]+);/.exec(over)?.[1]
    expect(rule).toBe('calc(max(45dvh, min(70dvh, 100dvh - 13.5rem)) / var(--fw-page-zoom, 1))')
  })
  it('a person hurt who calls comes into sight whatever is open; an ordinary call moves nothing; "1 more call" shows the card behind it', () => {
    const one = (id: string, hurt = false, closed: 'CALLER' | null = null) => ({ id, hurt, closed }) as never
    const open = { all: true, ids: ['a', 'b'] }
    expect(cardToShow(open, [one('h', true), one('a'), one('b')], true, 1)).toBe(0)
    expect(cardToShow({ all: false, ids: ['a', 'b'] }, [one('h', true), one('a'), one('b')], false, 1)).toBe(0)
    expect(cardToShow({ all: true, ids: ['h', 'a'] }, [one('h', true), one('h2', true), one('a')], true, 2)).toBe(1)
    expect(cardToShow(open, [one('a'), one('b'), one('c')], true, 1)).toBeNull()
    expect(cardToShow({ all: true, ids: ['h', 'a'] }, [one('h', true), one('a')], true, 1)).toBeNull()
    expect(cardToShow(open, [one('h', true, 'CALLER'), one('a'), one('b')], true, 1)).toBeNull()
    expect(cardToShow({ all: false, ids: ['a', 'b'] }, [one('a'), one('b')], true, 1)).toBe(1)
  })
  it('a person hurt: where, perhaps where else, and the other call stand before the time and the number to call', () => {
    const words = draw('two-hurt').replace(/<[^>]+>/g, '|')
    const at = ['Inspection bench 1', 'Perhaps at the stairs', 'Another call: Cutting table 1', '1 min ago', '112'].map((word) => words.indexOf(word))
    expect(at.every((place) => place > -1)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
  it("a basket's number is one word on its button", () => {
    expect(draw('one')).toMatch(/<button[^>]*class="[^"]*fw-call-basket[^"]*"/)
    expect(css('./calls.css')).toMatch(/\.fw-call-basket \{[^}]*white-space: nowrap/)
  })
})
