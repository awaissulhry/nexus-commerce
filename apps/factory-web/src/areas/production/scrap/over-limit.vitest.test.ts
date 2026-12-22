import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'

/**
 * Production › Scrap & rework, a report over the site's limit, as the window draws it: the yes and the no only for a person who may
 * answer; the reasons of a no; the server's refusal of one's own report in words; the answer given, with why. The rules, the calls and the
 * words are in scrap.vitest.test.ts.
 */

// The windows draw into a portal once hydrated (nothing in a server render): here an open window draws its title, content and buttons.
vi.mock('../../../lib/i18n/ds-parts', async (original) => {
  const { createElement: h } = await import('react')
  const inPlace = ({ title, children, footer }: { title?: ReactNode; children?: ReactNode; footer?: ReactNode }) => h('div', { role: 'dialog' }, title, children, footer)
  return { ...(await original<typeof import('../../../lib/i18n/ds-parts')>()), Modal: inPlace, DetailModal: inPlace }
})

function drawn(id: string, locale: (typeof LOCALES)[number] = 'en'): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  const model = designScreen.cases.find((entry) => entry.id === id)!.model
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'lists', 'records', 'scrap']) }, createElement(View, { model })))
}

describe('a report over the limit, in its window', () => {
  it('who may answer gets the yes and the no; a reader reads that it waits', () => {
    expect(drawn('over-limit-item')).toContain('Yes, it is scrap')
    expect(drawn('over-limit-item')).toContain('cannot be changed later')
    expect(drawn('over-limit-reader')).not.toContain('Yes, it is scrap')
    expect(drawn('over-limit-reader')).toContain('It waits for a yes or no of a leader.')
  })

  it('a no asks why, with every reason of the floor', () => {
    const html = drawn('over-limit-no')
    for (const words of ['Why not?', 'It can be repaired', 'The count is wrong', 'The reason is wrong', 'Something else']) expect(html).toContain(words)
  })

  it('one’s own report is refused in words, and an answered one says its answer and has no buttons', () => {
    expect(drawn('over-limit-own')).toContain('another person says yes or no')
    expect(drawn('over-limit-refused')).toContain('Something else: Four of them are for the test (demo)')
    expect(drawn('over-limit-refused')).not.toContain('Yes, it is scrap')
  })

  it('no key is left on the screen, in both languages', () => {
    for (const id of ['over-limit', 'over-limit-item', 'over-limit-no', 'over-limit-own', 'over-limit-reader', 'over-limit-refused'])
      for (const locale of LOCALES) expect(drawn(id, locale).match(/\boverLimit\.[a-zA-Z_.]+/)?.[0] ?? null, `${id} (${locale})`).toBeNull()
  })
})
