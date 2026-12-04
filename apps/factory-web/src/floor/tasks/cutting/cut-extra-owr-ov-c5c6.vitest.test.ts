import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../routes'
import { designScreen } from './fixtures'
import { AnywayDialog, type AnywayModel } from './view/AnywayDialog'

/**
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C58): "Cut extra" — the lead's existing "Cut anyway?" pop-up on a size with
 * nothing left names the extra set in What differs, with or without a warning that stands.
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const pop = (designScreen.cases.find((entry) => entry.id === 'anyway-reason')!.model as { anyway: AnywayModel }).anyway
const draw = (model: AnywayModel, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, createElement(AnywayDialog, { model, send: () => undefined })))

describe('owr-ov-c5c6-web (C58) the "Cut anyway?" pop-up with "Cut extra"', () => {
  it('names the extra set with no warning standing, in both languages', () => {
    const extra: AnywayModel = { ...pop, size: '54', warnings: [], extra: true }
    expect(draw(extra)).toContain('Size 54 is all cut: the lead signs 1 extra set (spares, samples).')
    expect(draw(extra, 'it')).toContain('La taglia 54 è tutta tagliata: il capo firma 1 set in più (ricambi, campioni).')
  })

  it('keeps the warnings beside it, and says nothing of an extra set on a plain Cut anyway', () => {
    const both = draw({ ...pop, size: '54', extra: true })
    expect(both).toContain('Different shade lot')
    expect(both).toContain('1 extra set')
    expect(draw(pop)).not.toContain('extra set')
  })
})
