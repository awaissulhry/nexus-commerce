import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { textOf } from '../../../../lib/record-thread/parts/testing'
import { sendClaimLink } from './api'
import { designScreen } from './fixtures'

vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

/**
 * gh-c C15 (glitch hunt 12-07): Send a claim link… on a live server with mail off (no sending address yet). The API makes the link
 * all the same, sends no mail and answers its address ONCE (`url`); the sent window says no e-mail went and gives the link with Copy
 * (S1's LinkOnce). Drawn as the office draws it: only the shell's words around it, so the window and the link box must bring
 * their own (LinkOnce loads `link-once` itself since #2910). Made-up data only (example.com).
 */

const View = designScreen.view as ComponentType<{ model: unknown }>
const caseOf = (id: string) => {
  const found = designScreen.cases.find((entry) => entry.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found.model
}
const draw = (id: string, locale: (typeof LOCALES)[number]) => textOf(renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: caseOf(id) }))))
const words = (locale: (typeof LOCALES)[number], namespace: string) => CATALOGUE[locale][namespace] ?? {}

describe('gh-c C15: the claim link with mail off — made, no e-mail, the link once with Copy', () => {
  it('the answer keeps the link given once (the schema would drop it otherwise)', async () => {
    const answer = { link: { id: 'l1', expiresAt: '2026-12-22T10:00:00.000Z', email: 'lia.cliente@example.com' }, delivery: null, url: 'https://factory.example.com/l#token=made-up' }
    const api = { post: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse(answer) } as unknown as ApiClient
    await expect(sendClaimLink(api, { recordType: 'Shipment', recordId: 's1', contactId: 'c1', send: true }, 'k1')).resolves.toMatchObject({ url: answer.url, delivery: null })
  })

  for (const locale of LOCALES) {
    it(`${locale}: the sent window says no e-mail went, and gives the link with Copy — in words, never a key`, () => {
      const text = draw('link-once', locale)
      expect(text).toContain(words(locale, 'order-shipments')['claim.sent.linkOnce']!.replace('{email}', 'lia.cliente@example.com'))
      expect(text).toContain(words(locale, 'link-once').said!)
      expect(text).toContain(words(locale, 'link-once').copy!)
      expect(text).toContain(words(locale, 'order-shipments')['claim.sent.until']!.split('{day}')[0]!)
      expect(text).not.toMatch(/\b(said|copy|claim\.sent\.\w+)\b/)
      expect(renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: caseOf('link-once') })))).toContain('https://factory.example.com/l#token=demo-made-up-token')
    })

    it(`${locale}: a mailed link shows no link box (its address is never shown)`, () => {
      const text = draw('sent', locale)
      expect(text).toContain(words(locale, 'order-shipments')['claim.sent.sent']!.replace('{email}', 'lia.cliente@example.com'))
      expect(text).not.toContain(words(locale, 'link-once').said!)
    })
  }
})
