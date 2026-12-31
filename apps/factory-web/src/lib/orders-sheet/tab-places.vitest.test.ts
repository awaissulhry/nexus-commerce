import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { filtersOf } from '../../areas/sales/orders/list/office-sheet/map'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { SheetFilterTabs } from './view/OrdersSheet'

/** The numbers on the tabs of the orders lists come after the page: each has its place before, so no tab moves under a finger. */
const tabs = (count: number | null | undefined) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      locale: 'en',
      messages: messagesFor('en', ['orders-sheet']),
      children: createElement(SheetFilterTabs, { filters: { items: [{ id: 'open', words: 'In work', ...(count === undefined ? {} : { count }) }], active: 'open', onPick: () => undefined } }),
    }),
  )

describe('the tabs of an orders list', () => {
  it('a number not read yet: its place, unseen and never a made-up 0; read: the number; a tab without one: no place', () => {
    expect(tabs(null)).toContain('In work<span class="fw-osh-tabn is-coming" aria-hidden="true">0</span>')
    expect(tabs(12)).toContain('In work<span class="fw-osh-tabn">12</span>')
    expect(tabs(undefined)).not.toContain('fw-osh-tabn')
  })

  it('the office gives every tab its place until the counts are read', () => {
    expect(filtersOf(null, (key) => key).every((tab) => tab.count === null)).toBe(true)
  })
})
