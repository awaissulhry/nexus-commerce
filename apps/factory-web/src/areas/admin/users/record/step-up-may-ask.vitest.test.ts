import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { designScreen } from './fixtures'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place (the repo's pattern).
vi.mock('../../../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/**
 * Fix round 21 Dec (FR-4, R3 #8): the worker's badge and PIN windows said "This asks for a fresh code from your authenticator app." —
 * not always true: the company may switch the credentials action off (Admin › Security), and no code is asked within 5 minutes of the
 * last one (the API asks only when it answers 403 step_up). Now: "It may ask …". The roles window and the invite say "may ask" too
 * (the same 5-minute rule holds for them).
 */
const caseOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model as Record<string, unknown>
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;')

function draw(model: unknown, locale: 'en' | 'it'): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin']) }, createElement(View, { model })))
}

describe('FR-4 R3 #8 — the fresh code "may" be asked', () => {
  it('the words say "may ask", never "This asks", in en and it', () => {
    const en = CATALOGUE.en.admin!
    const it_ = CATALOGUE.it.admin!
    expect(en['worker.confirm.stepUp']).toBe('It may ask for a fresh code from your authenticator app.')
    expect(it_['worker.confirm.stepUp']).toBe("Potrebbe chiedere un codice nuovo dall'app di autenticazione.")
    for (const key of ['worker.confirm.stepUp', 'worker.roles.stepUp', 'users.invite.stepUp']) {
      expect(en[key], key).toMatch(/\bmay ask\b/)
      expect(en[key], key).not.toMatch(/^This asks/)
      expect(it_[key], key).toMatch(/potrebbe chiedere/i)
    }
  })

  for (const locale of ['en', 'it'] as const) {
    it(`${locale}: the PIN and badge windows show the "may ask" line`, () => {
      const line = escaped(CATALOGUE[locale].admin!['worker.confirm.stepUp']!)
      const pin = caseOf('worker-pin-confirm')
      expect(draw(pin, locale)).toContain(`<p class="fw-adm-hint">${line}</p>`)
      expect(draw({ ...pin, dialog: 'badge' }, locale)).toContain(`<p class="fw-adm-hint">${line}</p>`)
      if (locale === 'en') expect(draw(pin, locale)).not.toContain('This asks for a fresh code')
    })
  }
})
