import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { OneTimeReveal, secretOf, tickFor, type RevealModel } from './OneTimeReveal'

// The window is drawn in place: there is no page here.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** A badge and right after it a PIN: two secrets, two ticks. The tick of the first is never the tick of the second. */
const BADGE: RevealModel = { kind: 'badge', value: 'made-up-badge', owner: 'Ines' }
const PIN: RevealModel = { kind: 'pin', value: '000000', owner: 'Ines' }

describe('a secret shown once', () => {
  it('starts without a tick when another secret comes in its place, and forgets the one before when it is closed', () => {
    const ticked = { secret: secretOf(BADGE), stored: true }
    expect(tickFor(ticked, secretOf(BADGE))).toBe(ticked)
    expect(tickFor(ticked, secretOf(PIN))).toEqual({ secret: secretOf(PIN), stored: false })
    expect(tickFor(ticked, secretOf({ ...BADGE, value: 'another-badge' })).stored).toBe(false)
    expect(tickFor(ticked, secretOf(null))).toEqual({ secret: null, stored: false })
  })

  it('is drawn with its box empty and "Done" held until the tick', () => {
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['admin', 'ds-words']) }, createElement(OneTimeReveal, { model: PIN })))
    expect(html).toContain('I gave the PIN to the worker')
    expect(html).not.toMatch(/<input[^>]*checked/)
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-description="Tick the box first: this is shown only once\."[^>]*>Done</)
  })
})
