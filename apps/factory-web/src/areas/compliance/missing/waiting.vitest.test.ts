import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from '../status/fixtures'
import { ActionsPanel } from '../status/view/Panels'
import { GLOVES, JACKET } from './fixtures'
import { waitingLines } from './Waiting'

/** The board of Compliance never says that nothing blocks selling while an order stands still for a paper. */

const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(
    createElement(
      I18nProvider,
      { locale, messages: messagesFor(locale, ['shell', 'ds-words', 'quality', 'quality-reports', 'compliance-status', 'compliance-followups-w2b4', 'compliance-missing']) },
      createElement(ActionsPanel, { model: designScreen.cases.find((item) => item.id === id)!.model } as never),
    ),
  ).replace(/<!-- -->/g, '')

describe('what the orders wait for', () => {
  it('is one line for each paper somebody waits for, what stops today first; goods nobody ordered are not in it', () => {
    const lines = waitingLines({ products: [JACKET, GLOVES, { ...GLOVES, ordersCount: 0, workOrdersCount: 0 }] })
    expect(lines[0]).toMatchObject({ urgency: 'NOW', style: 'Seed Short Gloves', of: 'orders' })
    expect(lines).toHaveLength(JACKET.papers.length + GLOVES.papers.length)
    expect(waitingLines({ products: [{ ...GLOVES, ordersCount: 0, workOrdersCount: 3 }] })[0]).toMatchObject({ of: 'works', count: 3 })
    expect(waitingLines({ products: [] })).toEqual([])
  })

  it('stands on the board with its button, and "nothing blocks" is not said beside it', () => {
    const html = draw('orders-wait')
    expect(html).toContain('1 order waits for the CE certificate of Seed Jacket')
    expect(html).toContain('2 orders wait for the signed declaration of Seed Race Suit')
    expect(html).toContain('/compliance/status/missing')
    expect(html).not.toContain('Nothing blocks selling')
    expect(draw('orders-wait', 'it')).toContain('1 ordine aspetta il certificato CE di Seed Jacket')
  })

  it('not read, the board says only what it knows itself', () => {
    const html = draw('orders-unread')
    expect(html).not.toContain('Nothing blocks selling')
    expect(html).toContain('could not be read')
  })
})
