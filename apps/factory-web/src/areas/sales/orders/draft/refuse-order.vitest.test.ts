import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import type { OfficeDraftModel } from './view/OfficeDraftView'

/** "Refuse…" on the page of a sent order, beside its Confirm: one window with Incoming, the reason the customer reads, and its Undo. */
const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = src('./OfficeDraftPage.tsx')
const screen = designScreen as unknown as DesignScreen<unknown>
const sent = screen.cases.find((item) => item.id === 'sent-overview')!.model as () => OfficeDraftModel
const draw = (over: Partial<OfficeDraftModel>) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(screen.view, { model: () => ({ ...sent(), ...over }) })))

/** The Confirm button of the page's head. */
const CONFIRM_KEYS = 'aria-keyshortcuts="Meta+Enter Control+Enter"'

describe('Refuse on the page of a sent order', () => {
  it('stands before the Confirm, and stands there too while nothing can be confirmed', () => {
    const refuse = createElement('button', { id: 'the-refuse' }, 'Refuse…')
    const both = draw({ refuse, mayConfirm: true })
    expect(both.indexOf('the-refuse')).toBeGreaterThan(0)
    expect(both.indexOf('the-refuse')).toBeLessThan(both.indexOf(CONFIRM_KEYS))
    const alone = draw({ refuse, band: null, office: null, writeHeld: 'Made-up: not now' })
    expect(alone).toContain('the-refuse')
    expect(alone).not.toContain(CONFIRM_KEYS)
  })

  it('only on a sent order and for who the server lets refuse; sent after the writes still on their way, then the page is read again', () => {
    expect(page).toContain("record?.request.status === 'SENT' && office?.request.id === record.request.id && office.may.refuse ? (")
    expect(page).toContain('send={(reason, key) => enqueue(() => refuseCatalogueOrder(api, record.request.id, { version: recordRef.current!.request.version, reason }, key))}')
    // Both ways, the no and its take-back, read the whole page again: it never goes on saying the state before.
    expect(page.match(/onDone=\{\(\) => void read\(\)\}/g)?.length).toBe(2)
  })

  it('refused, the page no longer says that Confirm asks the product of its lines', () => {
    const { record } = sent()
    const asText = (status: 'SENT' | 'REFUSED') => draw({ record: record && { ...record, request: { ...record.request, status, lines: [], customLines: record.request.customLines?.map((line) => ({ ...line, style: null })) } } })
    expect(asText('SENT')).toContain('This order came as text.')
    expect(asText('REFUSED')).not.toContain('This order came as text.')
    // Its state is our own word; "Withdrawn" is what the customer does.
    expect(asText('REFUSED')).toContain('We said no')
    expect(asText('REFUSED')).toContain('Nothing more: we said no.')
    expect(asText('REFUSED').replace(/<[^>]*>/g, ' ')).not.toMatch(/withdrawn/i)
  })

  it('is the window that Incoming opens, with the same Undo', () => {
    expect(src('./RefuseOrder.tsx')).toContain('<RefuseWindow ')
    expect(src('./RefuseOrder.tsx')).toContain("ended({ kind: 'REFUSE', id: requestId, number })")
    expect(src('../../inquiries/view/pane/catalogue/CataloguePane.tsx')).toContain('return <RefuseWindow ')
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['sales-inquiries'])['sales-inquiries']!)
      for (const key of ['refuse', 'refuseTitle', 'refuseReason', 'refuseHint', 'refusePreview', 'notRefused']) expect(t(`catalogue.${key}`), `${locale} ${key}`).not.toBe(`catalogue.${key}`)
    }
  })
})
