import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { MailNowProvider, type MailNow } from '../../../../lib/mail-now/context'
import { sentLinksSchema, type SentLinks } from '../api'
import { designScreen } from './fixtures'
import type { ShipmentRecordModel } from './record-model'
import { ShipmentDialogs } from './view/Dialogs'
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** A shipment leaves and no mail can carry the link to its papers: said before the press, and the link stands there once, with Copy. */

const NOTHING: MailNow = { ready: false, from: null, ownMailbox: false, because: 'NOT_CONNECTED', canConnect: true, mayWrite: true, href: '/w/SCA/admin/connections' }
const WORKS: MailNow = { ...NOTHING, ready: true, from: 'orders@seed-a.example', because: null }
const modelOf = (id: string, over: Partial<ShipmentRecordModel> = {}): ShipmentRecordModel => ({ ...(designScreen.cases.find((entry) => entry.id === id)!.model as unknown as { record: ShipmentRecordModel }).record, ...over })
const draw = (model: ShipmentRecordModel, mail: MailNow | null, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'shipments', 'link-once', 'ds-words', 'window-shell']) } as never, createElement(MailNowProvider, { value: mail } as never, createElement(ShipmentDialogs, { shipment: model.shipment.status === 'ready' ? model.shipment.value : (null as never), model })))).replace(/<!-- -->/g, '')
const nobody = (model: ShipmentRecordModel): Partial<ShipmentRecordModel> => ({ documents: { problem: null, value: { ...model.documents.value!, recipients: [] } } })

describe('"Mark handed over"', () => {
  it('says how the customer gets the papers, before the press', () => {
    expect(draw(modelOf('hand-over'), WORKS)).toContain('the link is mailed to the customer')
    const off = draw(modelOf('hand-over'), NOTHING)
    expect(off).toContain('No mail can go now: make the link under Documents, and give it yourself.')
    expect(off).not.toContain('is mailed to the customer')
    expect(draw(modelOf('hand-over'), NOTHING, 'it')).toContain('Ora non parte posta: crea il link in Documenti e dallo tu.')
    expect(draw(modelOf('hand-over', nobody(modelOf('hand-over'))), WORKS)).toContain('Nobody of the customer has a mail address')
  })
  it('opens the window of the link by itself after the goods left, when no mail can go', () => {
    const page = readFileSync(new URL('./ShipmentRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain('setGiveLink(byHand)')
    expect(page).toContain("setDialog({ kind: 'sendLink' })")
  })
})

describe('the link given by hand', () => {
  it('is made by the same window: no "Send", what to do with it, and it stands there once with Copy', () => {
    const asks = draw(modelOf('link-dialog'), NOTHING)
    for (const words of ['Give the link to the papers', 'No mail can go now', 'send it with WhatsApp', 'Make the link']) expect(asks, words).toContain(words)
    expect(asks).not.toMatch(/Send to \d|Sending again/)
    expect(draw(modelOf('link-dialog'), WORKS)).toMatch(/Send to \d/)
    const made = { links: [{ linkId: 'l-1', email: null, expiresAt: '2027-12-22T10:00:00.000Z', maxUses: 100, delivery: 'BY_HAND', url: 'http://localhost:3200/l#token=made-up' }], skipped: [], attached: 0, documents: modelOf('link-dialog').documents.value! } as unknown as SentLinks
    const done = draw(modelOf('link-dialog', { sent: made }), NOTHING)
    for (const words of ['1 link made. It stands here once: copy it now.', 'http://localhost:3200/l#token=made-up', 'Copy']) expect(done, words).toContain(words)
    expect(sentLinksSchema.shape.links.safeParse(made.links).success).toBe(true)
  })
  it('is offered also when nobody of the customer has an address', () => {
    const asks = draw(modelOf('link-dialog', nobody(modelOf('link-dialog'))), WORKS)
    for (const words of ['Nobody of the customer has a mail address', 'Make the link']) expect(asks, words).toContain(words)
  })
})
