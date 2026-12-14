import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Card } from './Card'
import { InfoTip } from '../primitives/InfoTip'

describe('Card', () => {
  it('onClick alone: the whole card is the button (unchanged)', () => {
    const html = render(h(Card, { onClick: () => undefined, pressed: true }, 'Body'))
    expect(html).toMatch(/^<button class="nds-card btn" type="button" aria-pressed="true">Body<\/button>$/)
  })

  it('pressLabel: a <div> card with ONE stretched press, so it may hold an InfoTip', () => {
    const html = render(h(Card, { onClick: () => undefined, pressed: false, pressLabel: 'eBay, live. Show only eBay' },
      h('span', null, 'eBay'), h(InfoTip, { tip: 'Dry run' })))
    expect(html.startsWith('<div class="nds-card has-press">')).toBe(true)
    expect(html).toContain('<button type="button" class="nds-card-press" aria-label="eBay, live. Show only eBay" aria-pressed="false"></button>')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('tabindex="0"')
  })

  it('tone="warning": the edge, on every form', () => {
    expect(render(h(Card, { tone: 'warning' }, 'x'))).toContain('data-tone="warning"')
    expect(render(h(Card, { tone: 'warning', onClick: () => undefined, pressLabel: 'Etsy' }, 'x'))).toContain('data-tone="warning"')
  })
})
