import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PageOnly, RuleCard } from './OneCard'
import { OneCardOfAddress } from './OneCardOfAddress'

const address = vi.hoisted(() => ({ query: '' }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(address.query) }))

const page = () =>
  renderToStaticMarkup(createElement(OneCardOfAddress, { cards: ['privacy'], children: [createElement(PageOnly, { key: 1, children: 'whole page' }), createElement(RuleCard, { key: 2, id: 'rounding', children: 'rounding' }), createElement(RuleCard, { key: 3, id: 'privacy', children: 'switch' })] }))

describe('a door from another page ends at the switch itself', () => {
  beforeEach(() => {
    address.query = ''
  })

  it('the address asks for one card: it stands alone; without it, or with a card the page does not offer, the page is whole', () => {
    expect(page()).toBe('whole pageroundingswitch')
    address.query = 'card=privacy'
    expect(page()).toBe('switch')
    address.query = 'card=rounding'
    expect(page()).toBe('whole pageroundingswitch')
  })
})
