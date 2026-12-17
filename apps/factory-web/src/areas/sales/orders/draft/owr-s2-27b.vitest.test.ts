import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { lineRowsOfDraft } from '../../../../lib/order-lines'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { sentGroupsOf, sentPricesOf, sentTotalsOf } from './sent-lines'
import { SentLines, type SentLinesModel } from './view/SentLines'
import { DraftOverview } from './view/DraftOverview'
import { BandDoorsContext } from '../record/band/view/BandDoors'
import { designScreen } from './fixtures'
import type { OfficeDraftModel } from './view/OfficeDraftView'

/**
 * owr-s2-27b step 2 — the SENT office order's Lines tab as the design (the lead's decision (a), 2026-11-30; prototype rec.js linesTab): the
 * answer line, ONE card per kind + material holding the ONE lines table (owb-of-wf3 / wf5's writes kept: Add a line, the cells, take-out),
 * Unit price · Line total for who sees prices (no Your price, no "agreed" the read cannot know), Charges ("No extra charge.") | Totals. No
 * draft form on it: no Subject, no message, no Attachments, no Date and delivery, no Still open, no Confirm / Design work / Price card.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const sent = (seesPrices = true) => kindsRecord({ seesPrices, request: { status: 'SENT', number: 'SEED-RQ-0001', subject: 'Made-up race kit 2027', note: 'Made-up: two more for the mechanics' } })
const model = (over: Partial<SentLinesModel> = {}): SentLinesModel => ({ record: sent(), styles: [], writeHeld: null, sentAdds: true, saving: [], sheetHref: '/w/SCA/sales/orders?q=SEED-RQ-0001', problem: null, stale: false, ...over })
const html = (over: Partial<SentLinesModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(SentLines, { model: model(over), table: { onAdd: () => undefined, onRemove: () => undefined } }), locale)

describe('the cards: ONE per kind + material, in the order of their first line (pure)', () => {
  const record = sent()
  const rows = lineRowsOfDraft(record.request)
  it('the catalogue line (its style + its colour), the line in the customer’s words, the new design (its kind in the page’s language)', () => {
    const groups = sentGroupsOf(rows, (code) => (code === 'SUIT-1PC' ? 'Tuta intera da corsa' : null))
    expect(groups.map((group) => [group.kind, group.title, group.material, group.materialOpen, group.pieces])).toEqual([
      ['MODEL', 'Giacca Corsa Esempio', 'Nero Esempio', false, 18],
      ['TEXT', null, null, false, 30],
      ['MODEL', 'Tuta intera da corsa', null, true, 4],
    ])
    expect(groups.map((group) => group.rowIds.length)).toEqual([1, 1, 1])
    expect(groups.map((group) => group.n)).toEqual([1, 2, 3]) // each card's own address (line-group-n), never a lookup
  })
  it('two lines of the same model and material share ONE card; another material makes another card', () => {
    const one = rows[0]!
    const same = { ...one, id: 'x-2', seq: 9 }
    const other = { ...one, id: 'x-3', seq: 10, material: { ...one.material, words: 'Rosso Esempio' } }
    const groups = sentGroupsOf([one, same, other])
    expect(groups.map((group) => group.rowIds)).toEqual([[one.id, 'x-2'], ['x-3']])
    expect(groups[0]!.pieces).toBe(36)
  })
  it('a line with no model yet: its own card, no material flag', () => {
    const none = { ...rows[1]!, model: { ...rows[1]!.model, kind: null, value: '', words: null } }
    expect(sentGroupsOf([none])[0]).toMatchObject({ kind: 'NONE', title: null, materialOpen: false })
  })
})

describe('the money (pure): the line’s price now, no customer price, no "agreed"; none without the price grain', () => {
  it('Unit price from priceNow (a catalogue line and a line in the customer’s words alike), the office’s flags', () => {
    const prices = sentPricesOf(sent())!
    expect(prices).toMatchObject({ currency: 'EUR', edit: false, factory: true, ownPrice: false, agreedTag: false })
    expect(Object.values(prices.byLine).every((price) => price.own === null)).toBe(true)
    const jacket = sent().request.lines[0]!
    expect(prices.byLine[jacket.id]!.list).toBe('410.00')
    const custom = sent().request.customLines![0]!
    const withPrice = sentPricesOf({ ...sent(), request: { ...sent().request, customLines: [{ ...custom, priceNow: '22.50' }] } })!
    expect(withPrice.byLine[custom.id]!.list).toBe('22.50')
    expect(sentPricesOf(sent(false))).toBeNull()
  })
  it('the Totals: the pieces, the lines’ sum in cents (lines with a price), no charge on a request; null without money or without a price', () => {
    const record = sent()
    const rows = lineRowsOfDraft(record.request)
    expect(sentTotalsOf(rows, sentPricesOf(record))).toEqual({ pieces: 52, lines: 7380, charges: 0, total: 7380 })
    expect(sentTotalsOf(rows, null)).toEqual({ pieces: 52, lines: null, charges: 0, total: null })
    const none = { ...sentPricesOf(record)!, byLine: {} }
    expect(sentTotalsOf(rows, none).total).toBeNull()
  })
})

describe('the Lines tab of a SENT order (the order page’s face)', () => {
  it('the answer line: "52 pieces · 3 lines · 0 charges · total € 7,380." and Add a line', () => {
    const text = textOf(html())
    expect(text).toContain('52 pieces · 3 lines · 0 charges · total € 7,380 .')
    expect(text).toContain('Add a line')
  })
  it('ONE card per kind + material: its shirt mark, its title, the material tag or "Material: not decided", its pieces', () => {
    const out = html()
    expect(out.match(/id="line-group-\d"/g)).toEqual(['id="line-group-1"', 'id="line-group-2"', 'id="line-group-3"'])
    const text = textOf(out)
    expect(text).toContain('Giacca Corsa Esempio Nero Esempio 18 pieces')
    expect(text).toContain('As in the message 30 pieces')
    expect(text).toContain('One-piece race suit Material: not decided 4 pieces')
    expect(out).toContain('<span class="fw-lt-szb">Nero Esempio</span>')
    expect(out.match(/role="grid"/g)?.length).toBe(3)
  })
  it('the card of lines in the customer’s words: "Pick the product in the sheet" and Open the sheet (the sheet at this order)', () => {
    const out = html()
    expect(textOf(out)).toContain('Pick the product in the sheet')
    expect(out).toContain('href="/w/SCA/sales/orders?q=SEED-RQ-0001"')
    expect(textOf(html({ sheetHref: null }))).not.toContain('Open the sheet')
  })
  it('the table: Line · Sizes · Pieces · Material · Unit price · Line total; no Your price; take-out on each line (more than one)', () => {
    const out = html()
    const text = textOf(out)
    for (const head of ['Line', 'Sizes', 'Pieces', 'Material', 'Unit price', 'Line total']) expect(text, head).toContain(head)
    expect(text).not.toContain('Your price')
    expect(text).not.toContain('agreed')
    for (const seq of [1, 2, 3]) expect(out).toContain(`aria-label="Take line ${seq} out"`)
    expect(out).not.toContain('Copy line 1')
  })
  it('Charges "No extra charge." | Totals: Pieces · Lines · Charges · Total (two by two)', () => {
    const out = html()
    const text = textOf(out)
    expect(text).toContain('Charges No extra charge.')
    expect(out).toContain('class="fw-flow-kv fw-lt-tot2"')
    expect(text).toContain('Pieces 52 Lines € 7,380 Charges € 0 Total € 7,380')
    expect(out).toContain('fw-pt-pairs fw-lt-cards')
  })
  it('no draft form on it: no Subject, no message, no Attachments, no Date and delivery, no Still open, no Confirm / Design work / Price card', () => {
    const out = html()
    const text = textOf(out)
    expect(out).not.toContain('<textarea')
    expect(out).not.toContain('value="Made-up race kit 2027"')
    expect(text).not.toContain('Made-up: two more for the mechanics')
    expect(text).not.toContain('BA-PO-4521')
    for (const words of ['Attachments', 'Still open', 'Design work', 'Make style draft', 'Confirm order']) expect(text, words).not.toContain(words)
  })
  it('Sales (no price grain): no amount anywhere; the Totals say the pieces and who sets prices', () => {
    const text = textOf(html({ record: sent(false) }))
    expect(text).not.toMatch(/€|EUR|Unit price|Line total/)
    expect(text).toContain('Totals 52 pieces . You change pieces, sizes and notes; prices are set by someone who sees them.')
    expect(text).toContain('52 pieces · 3 lines · 0 charges.')
  })
  it('a reader who may not change it: no Add a line, no take-out, the table says why; the Totals say "You read the lines."', () => {
    const out = html({ sentAdds: false, record: sent(false) })
    const text = textOf(out)
    expect(text).not.toContain('Add a line')
    expect(out).not.toContain('Take line 1 out')
    expect(text).toContain('Sent by the customer: it reads until you confirm it or the customer takes it back.')
    expect(text).toContain('You read the lines. Prices are not part of your access.')
  })
  // owr-s2-addline (pin moved, was "the new line waits in the last card; Add a line is held while it waits"): Add a line opens the page's
  // window (P core.js:705) — no empty row in any card, the button held only for a reader.
  it('Add a line draws no empty row; the button is held only for a reader', () => {
    const out = html()
    expect(out).not.toContain('id="line-new"')
    expect(out).not.toContain('Choose the model of the new line first.')
    expect(html({ writeHeld: 'You read orders only.' })).toContain('aria-description="You read orders only."')
  })
  it('a refused write (a cell, a take-out) is said in ONE banner on top; a change made elsewhere says "Read it again" first', () => {
    const refused = html({ problem: 'Made-up: the factory refused this change.' })
    expect(refused).toContain('Made-up: the factory refused this change.')
    const stale = textOf(html({ problem: 'Made-up: refused.', stale: true, staleBy: { who: 'COLLEAGUE', name: 'Bea Esempio' } }))
    expect(stale).toContain('This draft changed elsewhere')
    expect(stale).toContain('Read it again')
    expect(stale).toContain('Changed by Bea Esempio a moment ago.')
    expect(stale).not.toContain('Made-up: refused.')
    expect(textOf(html())).not.toContain('Read it again')
  })
  it('⌘↵ opens the band’s Confirm the order… from the Lines tab, as the draft form did', () => {
    expect(read('./view/SentLines.tsx')).toContain("if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSendKey) {")
    expect(read('./view/OfficeDraftView.tsx')).toContain('onSendKey={() => (model.mayConfirm ? actions?.confirm?.onOpen?.() : undefined)}')
  })
  it('Italian: the words of the face', () => {
    const text = textOf(html({}, 'it'))
    for (const words of ['Come nel messaggio', 'Scegli il prodotto nel foglio', 'Apri il foglio', 'Prezzo unitario', 'Nessun costo extra.']) expect(text, words).toContain(words)
  })
  it('every new word in English and Italian, no "⋯"', () => {
    const keys = ['asWritten', 'noModel', 'pickInSheet', 'openSheet', 'totalsInfo'].map((key) => `owr.sentLines.${key}`) // owr-s2-addline: `pending` went with the empty row
    for (const locale of LOCALES)
      for (const key of keys) {
        const words = CATALOGUE[locale][ORDER_FLOW_NS]?.[key]
        expect(words, `${locale} ${key}`).toBeTruthy()
        expect(words).not.toContain('⋯')
      }
  })
  it('the view mounts the ONE table grouped (never a copy) with the office’s money and the record’s columns order', () => {
    const view = read('./view/SentLines.tsx')
    expect(view).toContain("import { lineRowsOfDraft, ownColumnsOfRecord, OrderLinesTable, useLinesWords")
    expect(view).toContain("layout: 'record', // the order page's columns: Line · Sizes · Pieces · Material")
    // owr-s2-30 (pin moved): + the opt-in countedOpensSizes (counted Pieces as the design's field) after the groups.
    expect(view).toContain("groups,\n          countedOpensSizes: true, // owr-s2-30 (prototype rec.js linesTab: Pieces is a field): the counted pieces in the field face; a press opens Sizes\n        }}\n        actions={actions}\n        card={card}")
    // owr-s2-fl2 (pin moved; full list row 9): the products-table actions, + the customer's own columns beside them
    expect(view).toContain('const fromTable = linesFromTable(table, rows, kinds)')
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
    expect(text).toContain('As in the message')
    expect(text).toContain('No extra charge.')
  })
  it('BandDoorsRow draws More ▾ only with an act; the menu’s words in English and Italian', () => {
    const row = (more: { id: string; label: string }[]) => render(createElement(BandDoorsContext.Provider, { value: { more, moreLabel: 'More for this order' } }, createElement(DraftOverview, { record: sent(), life: 'SENT' as const, number: 'SEED-RQ-0001', customer: null, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '#' })))
    expect(row([{ id: 'style-draft', label: 'Make style draft…' }])).toContain('aria-label="More for this order"')
    expect(row([])).not.toContain('aria-label="More for this order"')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.styleDraft.make']).toBe('Make style draft…')
    expect(CATALOGUE.it[ORDER_FLOW_NS]?.['owr.styleDraft.make']).toBe('Crea bozza di modello…')
  })
})
