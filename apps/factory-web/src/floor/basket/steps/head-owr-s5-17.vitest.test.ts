import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { orderHeadOf, type StepsTarget } from './StepsWindow'
import { StepsBody, type StepsWindowModel } from './view/StepsWindowView'

/**
 * owr-s5-17 group D (look row W-94 (4); P/fsteps.js fsHead for an order: the order's picture, its name "Knee sliders 2027" in bold over
 * "SEED-C1 · 2 baskets") — the Change all window's head shows the order's picture and name, as the leader's group head reads them; an
 * order with no name keeps its customer's code in bold over "n baskets". Made-up data.
 */

const order = (extra: Partial<Extract<StepsTarget, { readonly kind: 'order' }>> = {}): Extract<StepsTarget, { readonly kind: 'order' }> => ({
  kind: 'order',
  salesOrderId: 'order-100',
  label: 'SEED-C1',
  number: 'SEED-SO-0100',
  subject: 'Knee sliders 2027',
  picture: { fileId: 'file-100', src: 'https://files.example.com/knee-sliders.jpg', expiresAt: '2026-11-30T12:00:00.000Z' },
  codes: ['B-0386', 'B-0390'],
  ...extra,
})
const NOW = Date.parse('2026-11-30T10:00:00.000Z')
const windowOf = (head: StepsWindowModel['head']): StepsWindowModel => ({
  open: true,
  title: 'Steps · SEED-SO-0100',
  head,
  state: 'ready',
  mode: 'steps',
  one: null,
  many: { rows: [], baskets: [], choice: { mode: 'all' }, at: [], chosen: 2 },
  leader: true,
  canRoute: false,
  whyTo: null,
  route: null,
  said: null,
  done: [],
  busy: false,
})
const draw = (model: StepsWindowModel) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, createElement(StepsBody, { model, onAction: () => undefined })))

describe('owr-s5-17 D: the Change all head — the order\'s picture and name', () => {
  it('a named order: its name in bold, "customer code · n baskets" under it, its picture (the read\'s address while it lasts)', () => {
    const head = orderHeadOf(order(), 2, NOW)
    expect(head).toMatchObject({ id: 'order-100', code: 'SEED-C1', label: 'Knee sliders 2027', customerCode: 'SEED-C1', count: 2 })
    expect(head.picture).toMatchObject({ fileId: 'file-100', styleName: 'Knee sliders 2027', small: true })
    expect(head.held).toEqual({ url: 'https://files.example.com/knee-sliders.jpg', expiresAt: '2026-11-30T12:00:00.000Z' })
  })

  it('no name (or only spaces): the customer\'s code in bold over "n baskets", as before; no picture: none', () => {
    for (const subject of [null, undefined, '  ']) {
      const head = orderHeadOf(order({ subject, picture: null }), 3, NOW)
      expect(head).toMatchObject({ label: 'SEED-C1', customerCode: null, picture: null, held: null, count: 3 })
    }
  })

  it('drawn as the prototype: the name, then "SEED-C1 · 2 baskets", in that order', () => {
    const html = draw(windowOf(orderHeadOf(order(), 2, NOW)))
    expect(html).toContain('fw-bk-fs-h')
    // the words after the picture (the picture part's own name says the code too)
    const words = html.slice(html.indexOf('fw-bk-fs-t'))
    const at = ['Knee sliders 2027', 'SEED-C1', '2 baskets'].map((word) => words.indexOf(word))
    expect(at.every((index) => index > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('the leader\'s Change all hands the group head\'s name and picture to the window', () => {
    const source = readFileSync(new URL('../../leader/LeaderHome.tsx', import.meta.url), 'utf8')
    expect(source).toContain('subject: group.order.subject ?? null, picture: group.order.picture,')
  })
})
