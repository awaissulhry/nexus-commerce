import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import type { OfficeDraftModel } from './view/OfficeDraftView'
import { requestLifeOf } from '../../../../lib/order-draft/life'
import { answeredOf } from '../../inquiries/catalogue-model'
import { RefuseWindow, type RefuseWindowProps } from '../../inquiries/view/pane/catalogue/RefuseWindow'
import { nextKeyOf } from '../record/view/overview/FlowParts'

// The window draws into a portal once hydrated, never on the server: here it draws in place, so it can be read.
vi.mock('../../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<object>()), Modal: ({ title, children, footer }: { title?: ReactNode; children?: ReactNode; footer?: ReactNode }) => createElement('section', null, title, children, footer) }))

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

  it('only on a sent order, for who the server lets refuse, by this order\'s own read; sent after the writes still on their way', () => {
    expect(page).toContain('const own = office && record && office.request.id === record.request.id ? office : null')
    expect(page).toContain("offered: record.request.status === 'SENT' && own?.may.refuse === true,")
    expect(page).toContain('send: (reason, key) => enqueue(() => refuseCatalogueOrder(api, record.request.id, { version: recordRef.current!.request.version, reason }, key)),')
    // Both ways, the no and its take-back, read the whole page again: it never goes on saying the state before.
    expect(page).toContain('onDone: () => void read(),')
    expect(page).toContain('onDone={() => void read()}')
  })

  it('answered meanwhile: a colleague by name, or the customer who took it back; nothing while it waits', () => {
    const at = '2026-12-24T09:12:00.000Z'
    const by = { decidedBy: 'Olivia Owner', decidedAt: at }
    expect(answeredOf({ status: 'SENT', ...by })).toBeNull()
    expect(answeredOf({ status: 'ACCEPTED', salesOrder: { id: 'o' }, quote: null, ...by })).toEqual({ how: 'CONFIRMED', who: 'Olivia Owner', at })
    expect(answeredOf({ status: 'ACCEPTED', salesOrder: null, quote: { id: 'q' }, ...by })).toEqual({ how: 'OFFERED', who: 'Olivia Owner', at })
    expect(answeredOf({ status: 'REFUSED', ...by })).toEqual({ how: 'REFUSED', who: 'Olivia Owner', at })
    expect([answeredOf({ status: 'WITHDRAWN' }), answeredOf({ status: 'DRAFT' })]).toEqual([{ how: 'WITHDRAWN', who: null, at: null }, { how: 'TAKEN_BACK', who: null, at: null }])
  })

  it('the window then says who and what, holds the reason to be read, and offers no Refuse', () => {
    for (const [locale, said, kept] of [['en', 'Olivia Owner confirmed this order meanwhile', 'Your reason was not sent.'], ['it', 'Olivia Owner ha confermato questo ordine nel frattempo', 'Il vostro motivo non è stato inviato.']] as const) {
      const window = (answered: RefuseWindowProps['answered']) =>
        renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'sales-inquiries']) }, createElement(RefuseWindow, { number: 'RQ-DEMO-7', customer: 'Seed Racing', reason: 'Made-up reason', busy: false, notice: null, answered, onReason: () => undefined, onSubmit: () => undefined, onClose: () => undefined })))
      const late = window({ how: 'CONFIRMED', who: 'Olivia Owner', at: '2026-12-24T09:12:00.000Z' })
      expect(late, locale).toContain(said)
      expect(late, locale).toContain(kept)
      expect(late, locale).toMatch(/<textarea[^>]*readonly[^>]*>Made-up reason<\/textarea>/i)
      expect(late, locale).not.toContain('danger')
      // Who it was is not known here: only what happened, and no empty brackets.
      const nameless = window({ how: 'CONFIRMED', who: null, at: null })
      expect(nameless, locale).toContain(locale === 'en' ? 'This order was confirmed meanwhile.' : 'Questo ordine è stato confermato nel frattempo.')
      expect(nameless, locale).not.toContain('(—)')
      const waits = window(null)
      expect(waits, locale).not.toContain(said)
      expect(waits, locale).toContain('danger')
    }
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
      for (const key of ['refuse', 'refuseTitle', 'refuseReason', 'refuseHint', 'refusePreview', 'answered.nameless.REFUSED']) expect(t(`catalogue.${key}`), `${locale} ${key}`).not.toBe(`catalogue.${key}`)
    }
  })
})

describe('the state of a sent order says whose word it was', () => {
  const life = (over: Partial<Parameters<typeof requestLifeOf>[0]>) => requestLifeOf({ status: 'SENT', salesOrder: null, quote: null, offer: null, ...over })
  const quote = { id: 'q', number: 'QT-DEMO-0012' }
  const offer = (state: 'SENT' | 'DECLINED') => ({ id: 'q', state, number: null, validUntil: null, sentTo: null }) as unknown as NonNullable<Parameters<typeof requestLifeOf>[0]['offer']>
  it('our no is not "Withdrawn"; an offer is not "Confirmed"', () => {
    expect(life({ status: 'REFUSED' })).toEqual({ life: 'WITHDRAWN', note: { kind: 'REFUSED' } })
    expect(life({ status: 'WITHDRAWN' })).toEqual({ life: 'WITHDRAWN', note: null })
    expect(life({ status: 'ACCEPTED', quote })).toEqual({ life: 'SENT', note: { kind: 'QUOTE' } })
    expect(life({ status: 'ACCEPTED', quote, offer: offer('DECLINED') })).toEqual({ life: 'WITHDRAWN', note: { kind: 'QUOTE_OVER' } })
    expect(life({ status: 'ACCEPTED', quote, salesOrder: { id: 'o', number: 'SO-DEMO-0001' } }).life).toBe('CONFIRMED')
  })
})

describe('our offer on the page of the order it answers', () => {
  const answeredWith = (state: string, offerDoor: OfficeDraftModel['offerDoor']) => {
    const { record } = sent()
    const quote = { id: 'q-1', number: 'QT-DEMO-0012' }
    return draw({ offerDoor, record: record && { ...record, request: { ...record.request, status: 'ACCEPTED', salesOrder: null, quote, offer: { ...quote, state, validUntil: '2026-12-20', sentTo: null } as DraftRecord['request']['offer'] } } })
  }
  it('says how it stands: made, waiting, a no, its last day over, taken back', () => {
    for (const [state, words] of [['PREPARED', 'Our offer is not sent yet'], ['SENT', 'We made an offer: the customer answers it.'], ['ACCEPTED', 'They said yes to our offer'], ['DECLINED', 'They said no to our offer.'], ['EXPIRED', 'Our offer ran out.'], ['TAKEN_BACK', 'We took our offer back.']] as const) {
      const html = answeredWith(state, null)
      expect(html, state).toContain(words)
      expect(html, state).not.toContain('/sales/quotes/')
      expect(nextKeyOf('SENT', false, { answered: state })).toBe(`next.offer.${state}`)
    }
  })
  it('the door: a new offer after a no or a last day, for who may make one; else only the offer itself', () => {
    const door = (state: string, may: OfficeDraftModel['offerDoor']) => /href="[^"]*\/sales\/quotes\/q-1"[^>]*>([^<]*)</.exec(answeredWith(state, may))?.[1]
    expect([door('DECLINED', 'NEW'), door('EXPIRED', 'NEW')]).toEqual(['Make a new offer', 'Make a new offer'])
    expect([door('DECLINED', 'OPEN'), door('SENT', 'NEW'), door('TAKEN_BACK', 'NEW')]).toEqual(['Open the offer', 'Open the offer', 'Open the offer'])
  })
})
