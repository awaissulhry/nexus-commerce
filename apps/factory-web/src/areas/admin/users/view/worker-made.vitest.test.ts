import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { designScreen } from '../fixtures'
import { badgeAtOnce, blankWorkerDraft, mayBeMe, workerProblems } from '../model'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place (the repo's pattern).
vi.mock('../../../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/**
 * Fix round 21 Dec (FR-4, R3 #9): the "is added" window of a new floor worker. Its table of the two next steps was named "Next steps"
 * for a screen reader only, while sighted people read "Two things before the first sign-in on a tablet:" above it. Now the table's name
 * is that visible sentence, and the unused key `users.worker.nextSteps` is gone.
 */
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const reEscaped = (text: string) => escaped(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function draw(locale: 'en' | 'it', id = 'worker-made'): string {
  const made = designScreen.cases.find((item) => item.id === id)!
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin']) }, createElement(View, { model: made.model })))
}

describe('FR-4 R3 #9 — the worker-made window\'s table is named by the sentence people see', () => {
  for (const locale of ['en', 'it'] as const) {
    it(`${locale}: the table's aria-label equals the visible intro`, () => {
      const intro = CATALOGUE[locale].admin!['users.worker.madeBody']!
      const html = draw(locale)
      const match = new RegExp(`<p class="fw-adm-intro">${reEscaped(intro)}</p>\\s*<table[^>]*aria-label="([^"]*)"`).exec(html)
      expect(match, 'the intro, then the table').not.toBeNull()
      expect(match![1]).toBe(escaped(intro))
    })
  }

  it('the window says in one line what became of the language: nothing when it was there, on for the site, or waiting with the button of the letter', () => {
    expect(draw('en')).not.toContain('is switched on for')
    expect(draw('en', 'worker-made-language-on')).toContain('Urdu is switched on for Stabilimento Demo Nord')
    expect(draw('it', 'worker-made-language-on')).toContain('Urdu: attivo a Stabilimento Demo Nord')
    const waits = draw('en', 'worker-made-language-waits')
    expect(waits).toContain('Urdu comes on at Stabilimento Demo Nord with the letter to the workers in Urdu')
    expect(waits).toMatch(/<a[^>]*href="[^"]*\/admin\/privacy\?company=[^"]*write=WORKER_FLOOR"[^>]*>Open the letter…/)
  })

  it('who may give codes makes the badge here; only who signs with the PIN is told one; who may not reads where', () => {
    const worker = draw('en', 'worker-made-codes')
    expect(worker).toContain('Make the badge')
    expect(worker).toContain('choose a PIN of their own')
    expect(worker).not.toContain('Make badge and first PIN')
    expect(worker).not.toContain('<table')
    expect(draw('it', 'worker-made-codes')).toContain('Crea il badge')
    expect(draw('en', 'worker-made-signer')).toContain('Make badge and first PIN')
    expect(draw('en')).toContain('Open Badge &amp; PIN')
    expect(draw('en')).not.toContain('Make the badge')
  })

  it('the badge is made with the press that adds the worker, unless there is something to read first', () => {
    const made = { sameName: null, language: null, badge: null }
    expect(badgeAtOnce(made, { credentials: true })).toBe(true)
    expect(badgeAtOnce(made, { credentials: false })).toBe(false)
    expect(badgeAtOnce({ ...made, sameName: { id: 'e-1', name: 'Demo Uno' } as never }, { credentials: true })).toBe(false)
    expect(badgeAtOnce({ ...made, language: { state: 'WAITS', locale: 'ur', site: 'Demo' } as never }, { credentials: true })).toBe(false)
    expect(badgeAtOnce({ ...made, language: { state: 'ON', locale: 'ur', site: 'Demo' } as never }, { credentials: true })).toBe(true)
  })

  it('who may give a role is asked for one before the worker is made; who may not is never held by it', () => {
    const draft = { ...blankWorkerDraft([{ id: 's-1' }]), displayName: 'Demo Uno' }
    expect(workerProblems(draft, true)).toEqual({ roles: 'users.worker.roleNeeded' })
    expect(workerProblems({ ...draft, roleIds: ['r-1'] }, true)).toEqual({})
    expect(workerProblems(draft)).toEqual({})
  })

  it('"I work here too" is there while no worker has this name', () => {
    const workers = (...names: string[]) => ({ items: names.map((displayName) => ({ displayName })) }) as never
    expect(mayBeMe({ meName: 'Demo Uno', workers: workers('Demo Due') })).toBe(true)
    expect(mayBeMe({ meName: 'Demo Uno', workers: workers('demo uno ') })).toBe(false)
    expect(mayBeMe({ meName: '', workers: workers() })).toBe(false)
  })

  it('the unused key is gone in both languages', () => {
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].admin!['users.worker.nextSteps'], locale).toBeUndefined()
  })
})
