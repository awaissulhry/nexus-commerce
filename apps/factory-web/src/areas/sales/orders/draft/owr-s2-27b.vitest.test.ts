import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { DraftOverview } from './view/DraftOverview'
import { BandDoorsContext } from '../record/band/view/BandDoors'
import { designScreen } from './fixtures'
import type { OfficeDraftModel } from './view/OfficeDraftView'

/**
 * The SENT office order's page. Its Lines tab (Session 2 PR 4): THE lines grid of the draft, full width, without the mail's fields over it
 * (they read on Overview, step 3) — the price columns only with the price grain, the files a sent order still takes, the words a sent order
 * has of its own. Steps 3 and 4 (owr-s2-27b): what Overview shows of it, and Make style draft in the band's More actions.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const sent = (seesPrices = true) => kindsRecord({ seesPrices, request: { status: 'SENT', number: 'SEED-RQ-0001', subject: 'Made-up race kit 2027', note: 'Made-up: two more for the mechanics' } })
const drawSent = (over: Partial<OfficeDraftModel> = {}, locale: 'en' | 'it' = 'en') => {
  const entry = designScreen.cases.find((item) => item.id === 'sent-lines')!
  return render(createElement(designScreen.view, { model: (at: Locale): OfficeDraftModel => ({ ...entry.model(at), record: sent(), ...over }) }), locale)
}

describe('the Lines tab of a SENT order: THE lines grid', () => {
  it('its bar: the lines, the pieces, the sum for who sees prices; no table of the old kind, no Charges and no Totals card', () => {
    const out = drawSent()
    expect(textOf(out)).toMatch(/3 lines · 52 pieces · € ?[\d,.]+/)
    expect(out).toContain('fw-lg')
    for (const gone of ['fw-ol-', 'line-group-', 'fw-lt-cards']) expect(out, gone).not.toContain(gone)
    expect(textOf(out)).toContain('each change is saved at once and the customer sees it')
  })
  it('MONEY WALL: without the price grain no amount, no count of prices, no word about them', () => {
    const text = textOf(drawSent({ record: sent(false) }))
    expect(text).toContain('3 lines · 52 pieces')
    expect(text).not.toMatch(/€|EUR|price|differ/i)
  })
  it('no field of the mail over it: no Subject, no message, no reference (Overview reads them)', () => {
    const out = drawSent()
    expect(out).not.toContain('<textarea')
    expect(out).not.toContain('value="Made-up race kit 2027"')
    expect(textOf(out)).not.toContain('Made-up: two more for the mechanics')
    expect(textOf(out)).not.toContain('BA-PO-4521')
  })
  it('who may not change it reads the lines and is told why; nothing to add', () => {
    const text = textOf(drawSent({ sentAdds: false }))
    expect(text).toContain('You can read, not change: your role does not manage orders.')
    expect(text).not.toContain('Add lines')
    expect(textOf(drawSent())).toContain('Add lines')
  })
  it('a refused write is ONE banner on top; a change made elsewhere says "Read it again" first', () => {
    expect(textOf(drawSent({ problem: 'Made-up: the factory refused this change.' }))).toContain('Made-up: the factory refused this change.')
    const stale = textOf(drawSent({ problem: 'Made-up: refused.', stale: true, staleBy: { who: 'COLLEAGUE', name: 'Bea Esempio' } }))
    expect(stale).toContain('Read it again')
    expect(stale).toContain('Changed by Bea Esempio a moment ago.')
    expect(stale).not.toContain('Made-up: refused.')
  })
  it('a sent order’s own rules stand in words: size sheets only, its people, its last line, no copy of a line by person', () => {
    for (const locale of LOCALES) {
      for (const key of ['draftPage.files.sentSheets', 'pc.sentPeople']) expect(CATALOGUE[locale]['order-draft']?.[key], `${locale} ${key}`).toBeTruthy()
      for (const key of ['row.lastLine', 'row.copyPeople', 'row.options', 'draft.priceNeedsLine']) expect(CATALOGUE[locale]['lines-grid']?.[key], `${locale} ${key}`).toBeTruthy()
    }
    const page = read('./OfficeDraftPage.tsx')
    expect(page).toContain("sheetsOnly: record?.request.status === 'SENT' ? t('draftPage.files.sentSheets') : null")
    expect(read('./view/OfficeDraftView.tsx')).toContain("(record.request.status === 'SENT' ? t('pc.sentPeople') : null)")
  })
  it('the factory’s price is typed with the Prices sheet’s own right only, at the LINE’s version, and the lines are read again', () => {
    const page = read('./OfficeDraftPage.tsx')
    expect(page).toContain("const mayTypePrice = manages && may('money.price') && may('pricelists.view')")
    expect(page).toContain('...(mayTypePrice ? { saveFactoryPrice } : {})')
    expect(page).toContain('const at = { orderId: current.request.id, version: line.version }')
  })
})

describe('step 3 — the header reads on Overview where the design shows it (no "Change…" door, no field)', () => {
  const overview = (record = sent()) =>
    render(createElement(DraftOverview, { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }))
  // N32 (owner round 2026-12-17, Session 3; pin moved): the message card, from the read's `message` (null: no card).
  it('the customer’s message: its subject, its text and its lines in its own words, right under "Where it is now"; no message: no card', () => {
    const message = { subject: 'Made-up race kit 2027', text: 'Made-up: two more for the mechanics', lines: [{ seq: 4, words: 'Maglietta box a maniche corte' }], sentAt: '2026-12-02T09:00:00Z', sentBy: { side: 'CUSTOMER' as const, name: 'Bea Esempio' }, files: [] }
    const page = (model: unknown) => ({ message: { model, actions: {} }, mayReply: true, mark: null, unread: false }) as unknown as NonNullable<Parameters<typeof DraftOverview>[0]['page']>
    const draw = (model: unknown) => textOf(render(createElement(DraftOverview, { record: sent(), life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/x', page: page(model) })))
    const text = draw({ door: 'office', customer: 'Brand Alpha S.r.l.', factory: 'Seed Factory A', message, files: [], previews: {}, viewer: null, problem: false })
    for (const words of ['Message from the customer', 'Made-up race kit 2027', 'Made-up: two more for the mechanics', 'Maglietta box a maniche corte']) expect(text, words).toContain(words)
    expect(text.indexOf('Message from the customer')).toBeLessThan(text.indexOf('Order facts'))
    expect(draw(null)).not.toContain('Message from the customer')
  })
  it('Order facts: their PO and the delivery address, read (kept after the six facts); Next dates: Wanted for', () => {
    const out = overview()
    const text = textOf(out)
    expect(out).toContain('<dt>Their PO</dt><dd>BA-PO-4521</dd>')
    expect(out).toMatch(/<dt>Ship to<\/dt><dd>Magazzino Esempio — Via Esempio 12[^<]*<\/dd>/)
    expect(text).toContain('Wanted for')
    expect(out).not.toContain('<textarea')
    expect(out).not.toContain('<input')
    expect(text).not.toMatch(/Change…|Change\.\.\./)
  })
  it('no ship-to chosen: no such fact (never an empty "—" for it)', () => {
    const typed = sent()
    expect(overview({ ...typed, request: { ...typed.request, shipToAddressId: null } })).not.toContain('<dt>Ship to</dt>')
  })
  it('the draft page’s dead head inputs are gone (DraftPage, OfficeDraftPage)', () => {
    expect(read('../../../../lib/order-draft/view/DraftPage.tsx')).not.toMatch(/sentHead|KeyValue|noteReadOnly/)
    expect(read('./OfficeDraftPage.tsx')).not.toMatch(/SENT_HEAD|sentHead/)
  })
})

describe('step 4 — "Make style draft": a working act with no design and no other door on a SENT order → the band’s More actions (D12)', () => {
  const screen = designScreen
  const drawCase = (id: string, over: Partial<OfficeDraftModel> = {}, locale: 'en' | 'it' = 'en') => {
    const entry = screen.cases.find((item) => item.id === id)!
    const build = (at: Locale): OfficeDraftModel => ({ ...entry.model(at), ...over })
    return render(createElement(screen.view, { model: build }), locale)
  }
  it('the SENT order’s Overview: More ▾ in Order facts (its label "More for this order"), the made style draft in Linked records', () => {
    const out = drawCase('sent-overview')
    expect(out).toContain('aria-label="More for this order"')
    expect(textOf(out)).toContain('Style draft ALPHA-SUIT-01 · Alpha race suit · draft')
    expect(out).toContain('href="/w/DEMO/products/styles/0194f0e2-1940-7000-8000-00000000c501"')
    // N15 (owner round 2026-12-17, Session 3): the reader's own mark joins that menu on a Sent order (who makes no style draft has it too).
    const page = { message: { model: null, actions: {} }, mayReply: true, mark: () => undefined, unread: false, waits: { rows: null, open: false } } as unknown as OfficeDraftModel['page']
    expect(drawCase('sent-overview', { mayStyles: false, page })).toContain('aria-label="More for this order"')
  })
  it('who may not make a style draft gets no More ▾ at all (a button this reader may not use is not drawn)', () => {
    expect(drawCase('sent-overview', { mayStyles: false })).not.toContain('aria-label="More for this order"')
  })
  it('a Draft has the same More ▾ on its Overview (Session 2 PR 2: its Lines tab has no cards beside the grid)', () => {
    const draft = drawCase('sent-overview', { record: designScreen.cases.find((item) => item.id === 'draft-owner')!.model('en').record })
    expect(draft).toContain('aria-label="More for this order"')
    expect(drawCase('sent-overview', { record: designScreen.cases.find((item) => item.id === 'draft-owner')!.model('en').record, mayStyles: false })).not.toContain('aria-label="More for this order"')
  })
  it('the SENT order’s Lines tab: no Design work card, no Make style draft there, no draft form', () => {
    const text = textOf(drawCase('sent-lines'))
    expect(text).not.toContain('Design work')
    expect(text).not.toContain('Make style draft')
    expect(text).toContain('Add lines')
  })
  it('BandDoorsRow draws More ▾ only with an act; the menu’s words in English and Italian', () => {
    const row = (more: { id: string; label: string }[]) => render(createElement(BandDoorsContext.Provider, { value: { more, moreLabel: 'More for this order' } }, createElement(DraftOverview, { record: sent(), life: 'SENT' as const, number: 'SEED-RQ-0001', customer: null, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '#' })))
    expect(row([{ id: 'style-draft', label: 'Make style draft…' }])).toContain('aria-label="More for this order"')
    expect(row([])).not.toContain('aria-label="More for this order"')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.styleDraft.make']).toBe('Make style draft…')
    expect(CATALOGUE.it[ORDER_FLOW_NS]?.['owr.styleDraft.make']).toBe('Crea bozza di modello…')
  })
})
