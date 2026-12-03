import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { headerDraftOf } from '../../../lib/order-draft/model'
import { Button } from '@nexus/ui/primitives'
import { reviewDraftOf, reviewPointsOf, reviewSendHeldOf } from '../../../lib/order-draft/review-send'
import { actHeldOf, windowKeyOf } from '../../../lib/window-shell/model'
import type { DraftFile } from '../../../lib/order-draft/schema'
import { DraftWindowBody, type DraftWindowModel } from '../../../lib/order-draft/view/DraftWindow'
import { ReviewSendBody, type ReviewSendModel } from '../../../lib/order-draft/view/ReviewSendWindow'
import { lineRowsOfDraft } from '../../../lib/order-lines/model'
import { kindsRecord, TODAY } from '../neworder/design-data'
import { draftListWords } from '../neworder/model'
import { orderRowSchema, type OrderRow } from './api'
import { sheetOrderOf } from './sheet/adapter'
import { SENT_TERM, sentIdsOfAddress, sentLineOf, sentSubjectOf } from './sheet/model'
import { SentLine } from './sheet/view/SheetParts'

/**
 * owr-portal-fa — the portal's finish-audit rows H1, H2, H3 and L2, L3, L6, L11 (design-finish-audit 2026-12-03 PORTAL.md; prototype
 * js/portal.js, sheet.js, app.js): the green line after the New order window's Send, the Designer's New order and Send…, the "Delete this
 * draft?" window, the green line's words, the remake card, Review and send, the side summary and the drafts' rows. Made-up data only.
 */

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const tp = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale]['portal-ordering'] ?? {})
const td = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale]['order-draft'] ?? {})
const ctx = { locale: 'en' as const, t: (key: string) => key, ownColumns: [] }

function row(kind: 'ORDER' | 'REQUEST' | 'DRAFT', over: Record<string, unknown> = {}): OrderRow {
  return orderRowSchema.parse({
    kind,
    id: `${kind.toLowerCase()}-1`,
    customerRef: null,
    subject: 'Race suits 2027',
    number: null,
    yourNumber: kind === 'DRAFT' ? null : { seq: 7, words: { it: 'Il vostro ordine 7', en: 'Your order 7' } },
    orderedOn: null,
    status: 'REQUESTED',
    words: { it: 'Inviato', en: 'Sent' },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: null,
    pieces: { ordered: 4, shipped: 0, open: 4 },
    netAmount: null,
    currency: 'EUR',
    nextShipment: null,
    progressPercent: null,
    page: kind === 'DRAFT' ? null : { kind: 'request', id: `${kind.toLowerCase()}-1` },
    life: kind === 'DRAFT' ? 'DRAFT' : 'SENT',
    lines: [],
    ownColumnIds: [],
    waits: [],
    may: { edit: kind === 'DRAFT', send: false, delete: false, takeBack: kind === 'REQUEST', picture: true },
    ...over,
  })
}

describe('H1 — after the New order window’s Send, Orders shows the green line with Take it back', () => {
  it('the window’s Close after Send lands on Orders with ?sent=<id>; Orders reads it once, then drops it from the address', () => {
    expect(SENT_TERM).toBe('sent')
    expect(sentIdsOfAddress('r-1')).toEqual(['r-1'])
    expect(sentIdsOfAddress('r-1,r-2,r-1')).toEqual(['r-1', 'r-2'])
    expect(sentIdsOfAddress('')).toEqual([])
    expect(sentIdsOfAddress(null)).toEqual([])
    expect(sentIdsOfAddress('<script>')).toEqual([])
    const host = source('../neworder/NewOrderPage.tsx')
    expect(host).toContain('const after = sent ? `${frame.prefix}/orders?${SENT_TERM}=${encodeURIComponent(sent.requestId)}` : `${frame.prefix}/orders`')
    const page = source('./OrdersPage.tsx')
    expect(page).toContain('const ids = sentIdsOfAddress(sentParam)')
    expect(page).toContain('setSentIds(ids)')
    expect(page).toContain('params.delete(SENT_TERM)')
  })

  it('the line names the sent order and offers Open the order · Take it back (the existing take-back command) · OK', () => {
    const sent = row('REQUEST')
    const line = sentLineOf([sent], [sent.id])!
    expect(line.takeBack).toEqual([sent.id])
    expect(line.numbers).toEqual(['Your order 7'])
    const text = textOf(render(createElement(SentLine, { model: { titles: line.titles, numbers: line.numbers, takeBack: true, busy: false, refused: null, open: '/p/X/orders/requests/request-1' } })))
    expect(text).toContain('Sent: Your order 7 · Race suits 2027.')
    expect(text.indexOf('Open the order')).toBeLessThan(text.indexOf('Take it back'))
    expect(text.indexOf('Take it back')).toBeLessThan(text.indexOf('OK'))
    // Take it back is the app's own command (POST …/take-back: SENT back to DRAFT, its number kept) — no new write path.
    expect(source('./OrdersPage.tsx')).toContain('await takeBack(api, id, record.request.version, newIdempotencyKey())')
  })
})

describe('H2 — the Designer (keeps drafts, may not order) has + New order on Orders, and Send… names who sends', () => {
  it('New order on Orders for who may order OR keeps drafts (as Home); the bulk band’s Send the drafts too', () => {
    const page = source('./OrdersPage.tsx')
    expect(page).toContain("const newOrder = (frame.me.permissions.includes('portal.orderRequests.manage') || frame.me.permissions.includes('portal.orderDrafts.edit')) && !frame.me.preview ? `${frame.prefix}/orders/new` : null")
    expect(page).toContain("...(mayOrder || mayDraft ? [{ id: 'send'")
    expect(page).toContain('keepsDrafts: mayDraft')
  })

  it('a draft row’s Send… shows for a draft keeper even where the server’s may.send is no; never on a sent row', () => {
    const draft = row('DRAFT')
    expect(sheetOrderOf(draft, ctx).may.send).toBe(false)
    expect(sheetOrderOf(draft, { ...ctx, keepsDrafts: true }).may.send).toBe(true)
    expect(sheetOrderOf(row('REQUEST'), { ...ctx, keepsDrafts: true }).may.send).toBe(false)
  })

  it('its window says who prepares and who sends, by name; Send holds (the server still refuses her send)', () => {
    const one = reviewDraftOf(kindsRecord({ request: { subject: 'Race team kit' } }), 'Race team kit')
    const base: ReviewSendModel = { open: true, drafts: [one], currency: 'EUR', note: '', noteDoor: true, held: 'A colleague who may order sends it: the draft stays as it is.', busy: false, results: null }
    const named = textOf(render(createElement(ReviewSendBody, { model: { ...base, noSend: { names: 'Bianca Brand' } }, actions: { onClose: () => undefined } })))
    expect(named).toContain('You prepare orders; a colleague who may order sends them.')
    expect(named).toContain('Ask Bianca Brand. The draft stays as it is.')
    expect(named).not.toContain('Nothing here stops you.')
    expect(textOf(render(createElement(ReviewSendBody, { model: { ...base, noSend: { names: null } }, actions: { onClose: () => undefined } })))).toContain('Ask your admin. The draft stays as it is.')
    expect(textOf(render(createElement(ReviewSendBody, { model: { ...base, noSend: { names: 'Bianca Brand' } }, actions: { onClose: () => undefined } }), 'it'))).toContain('Chiedete a Bianca Brand. La bozza resta com’è.')
    expect(source('./OrdersPage.tsx')).toContain("held: review.busy && review.drafts.length === 0 ? ts('ordersSheet.busy') : mayOrder ? heldOffline : ts('ordersSheet.sendNotYours')")
  })
})

describe('H2 (the lead\u2019s fix) — a reader who may not order never gets a live Send (prototype sheet.js:144 `${cant ? \'disabled\' : \'\'}`)', () => {
  const cant = td('en')('review.cantTitle')
  const ctrlEnter = { key: 'Enter', ctrlKey: true, metaKey: false, altKey: false }

  it('noSend → the window\u2019s Send is disabled (the DS held button: aria-disabled, its reason said; no press, no Ctrl + Enter), whatever the host passes', () => {
    const held = reviewSendHeldOf({ held: null, noSend: { names: 'Bianca Brand' } }, cant)
    expect(held).toBe('You prepare orders; a colleague who may order sends them.')
    expect(reviewSendHeldOf({ held: 'You are offline.', noSend: { names: null } }, cant)).toBe('You are offline.')
    expect(reviewSendHeldOf({ held: null, noSend: null }, cant)).toBeNull()
    expect(reviewSendHeldOf({ held: null }, cant)).toBeNull()
    // the window frame: a held act takes no Ctrl + Enter, and its button is drawn held
    expect(windowKeyOf(ctrlEnter, { acts: true, held })).toBeNull()
    expect(windowKeyOf(ctrlEnter, { acts: true, held: null })).toBe('act')
    const button = render(createElement(Button, { size: 'sm', variant: 'primary', heldReason: actHeldOf({ held }, 'Working on it…'), onClick: () => undefined }, 'Send to the factory'))
    expect(button).toContain('aria-disabled="true"')
    expect(button).toContain('aria-description="You prepare orders; a colleague who may order sends them."')
    expect(source('../../../lib/order-draft/view/ReviewSendWindow.tsx')).toContain("held: reviewSendHeldOf(model, t('review.cantTitle')), busy: model.busy")
    expect(source('../../../lib/window-shell/view/WindowShell.tsx')).toContain('heldReason={held} aria-busy={act.busy || undefined}')
  })

  it('the row\u2019s Send… and "Send the drafts" only open the window (they never send themselves)', () => {
    const page = source('./OrdersPage.tsx')
    expect(page).toContain("else if (act === 'send') void openReview([row.id])")
    expect(page).toContain('run: (keys: readonly string[]) => void openReview(keys) }] : []),')
    expect(page.match(/sendDraft\(|bulkSend\(/g)?.length).toBe(2) // both inside sendReviewed, the window's own Send
  })
})

describe('H3 — deleting a draft asks in the design’s window "Delete this draft?", not a yellow banner', () => {
  it('the row’s bin and "Delete the drafts" open the window; the banner is gone', () => {
    const page = source('./OrdersPage.tsx')
    expect(page).toContain('<DeleteDraftsWindow')
    expect(page).not.toContain('ordersSheet.deleteAll')
    expect(page).toContain("else if (act === 'deleteDraft') setAskDelete([row.id])")
    const win = source('./sheet/view/DeleteDraftsWindow.tsx')
    expect(win).toContain('<WindowShell')
    expect(win).toContain('width={520}')
    expect(win).toContain('icon={Trash2}')
    expect(win).toContain('tone="red"')
    expect(win).toContain('danger: true')
  })

  it('the design’s words, one and several, in both languages', () => {
    const en = tp('en')
    expect(en('ordersSheet.del.title', { count: 1 })).toBe('Delete this draft?')
    expect(en('ordersSheet.del.body', { count: 1 })).toBe('The draft was never sent. The factory has no record of it. You cannot get it back.')
    expect(en('ordersSheet.del.go', { count: 1 })).toBe('Delete the draft')
    expect(en('ordersSheet.del.title', { count: 2 })).toBe('Delete the selected drafts?')
    expect(en('ordersSheet.del.body', { count: 2 })).toBe('Only drafts are deleted. They were never sent. Sent orders stay.')
    expect(en('ordersSheet.del.go', { count: 2 })).toBe('Delete the drafts')
    expect(tp('it')('ordersSheet.del.title', { count: 1 })).toBe('Eliminare questa bozza?')
    expect(tp('it')('ordersSheet.del.go', { count: 2 })).toBe('Eliminate le bozze')
  })
})

describe('L2 — the green line in the design’s words', () => {
  const draw = (model: Parameters<typeof SentLine>[0]['model'], locale: 'en' | 'it' = 'en') => textOf(render(createElement(SentLine, { model }), locale))

  it('one: its number and subject; a remake names the remade order; a price holder reads how many lines have the agreed price', () => {
    const sent = row('REQUEST', { remakeOf: { id: 'o-13', yourNumber: { seq: 13, words: { it: 'Il vostro ordine 13', en: 'Your order 13' } } } })
    const line = sentLineOf([sent], [sent.id])!
    expect(line.remakeOf).toBe('Your order 13')
    const text = draw({ titles: line.titles, numbers: line.numbers, remakeOf: line.remakeOf, listed: 2, takeBack: false, busy: false, refused: null, open: null, prices: '/p/X/prices' })
    expect(text).toContain('Sent: Your order 7 · Race suits 2027.')
    expect(text).toContain('The factory has it, as a remake of Your order 13.')
    expect(text).toContain('It is on your Prices page too: 2 lines with the agreed price.')
    expect(draw({ titles: ['A'], numbers: ['Your order 7'], listed: 0, takeBack: false, busy: false, refused: null, prices: '/p/X/prices' })).toContain('It is on your Prices page too: type your price there, the factory answers with its price.')
    expect(draw({ titles: ['A'], numbers: ['Il vostro ordine 7'], listed: 1, takeBack: false, busy: false, refused: null, prices: '/p/X/prices' }, 'it')).toContain('È anche nella vostra pagina Prezzi: 1 riga con il prezzo concordato.')
  })

  it('a subject over 60 is cut at 59 with "…" (no full stop); several sent are named in brackets', () => {
    const long = 'x'.repeat(70)
    expect(sentSubjectOf(long)).toEqual({ words: `${'x'.repeat(59)}…`, cut: true })
    expect(sentSubjectOf('Race suits')).toEqual({ words: 'Race suits', cut: false })
    const html = render(createElement(SentLine, { model: { titles: [long], numbers: ['Your order 7'], takeBack: false, busy: false, refused: null } }))
    expect(textOf(html)).toContain(`Sent: Your order 7 · ${'x'.repeat(59)}…`)
    expect(html).toContain(`title="${long}"`)
    const rows = [row('REQUEST', { id: 'r-7' }), row('REQUEST', { id: 'r-8', yourNumber: { seq: 8, words: { it: 'Il vostro ordine 8', en: 'Your order 8' } } })]
    const many = sentLineOf(rows, ['r-7', 'r-8'])!
    expect(draw({ titles: many.titles, numbers: many.numbers, takeBack: true, busy: false, refused: null })).toContain('Sent: 2 orders (Your order 7, Your order 8).')
    expect(draw({ titles: ['A', 'B'], takeBack: true, busy: false, refused: null })).toContain('Sent: 2 orders.')
  })
})

const windowModel = (over: Partial<DraftWindowModel> = {}): DraftWindowModel => {
  const record = kindsRecord({ request: { subject: 'Remake of order 13' } })
  return {
    open: true,
    phase: 'draft',
    title: 'Remake of order 13',
    saved: 'Draft saved 10:42',
    drafts: null,
    picture: { chosen: false, held: null },
    header: headerDraftOf(record.request),
    headerErrors: {},
    shipTo: [],
    today: TODAY,
    lines: { rows: lineRowsOfDraft(record.request), mode: 'draft', columns: [], styles: [], kinds: [], prices: null, pending: false, removed: [], writeHeld: null, saving: [], columnsDoor: true, room: 'wide' },
    files: { files: [], logos: [], sheets: [], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Remake of order 13', dropKey: 'mail.drop', accept: '.pdf' },
    side: { lines: 2, pieces: '4', pieceCount: 4, sum: null, stillOpen: [], openCount: 0 },
    sendHeld: null,
    busy: false,
    deleteHeld: null,
    deleteAsk: false,
    writeHeld: null,
    banner: null,
    sent: null,
    end: null,
    ...over,
  }
}

describe('L3 — the remake card: the remade order’s picture, "Remake of Your order 13 · <subject>"', () => {
  it('its picture and its subject when read; the number alone before', () => {
    const html = render(createElement(DraftWindowBody, { model: windowModel({ remake: { order: 'Your order 13', linked: true, id: 'o-13', subject: 'Race suits 2026' } }), actions: { onClose: () => undefined } }))
    expect(textOf(html)).toContain('Remake of Your order 13 · Race suits 2026')
    expect(html).toMatch(/fw-odw-remake[\s\S]*fw-rpic fw-rpic-cell/)
    expect(textOf(render(createElement(DraftWindowBody, { model: windowModel({ remake: { order: 'Your order 13', linked: false, id: 'o-13', subject: null } }), actions: { onClose: () => undefined } })))).toContain('Remake of Your order 13')
    expect(td('it')('remake.cardSubject', { order: 'Il vostro ordine 13', subject: 'Tute 2026' })).toBe('Rifacimento di Il vostro ordine 13 · Tute 2026')
    expect(source('../neworder/NewOrderPage.tsx')).toContain('fetchOrder(api, remakeId, controller.signal)')
  })
})

describe('L6 — Review and send as the design’s window', () => {
  const record = kindsRecord({ request: { subject: null, yourNumber: { seq: 9, words: { it: 'Il vostro ordine 9', en: 'Your order 9' } } } })
  const one = reviewDraftOf(record, 'No subject yet')

  it('a card: the draft’s number, a box for a subject when it has none, what its lines hold; For your customer', () => {
    expect(one.number).toBe('Your order 9')
    expect(one.hasSubject).toBe(false)
    expect(one.items).toContain('18 × Giacca Corsa Esempio')
    expect(one.items).toContain('30 × Maglietta box a maniche corte')
    expect(one.items).toContain('Rosso e bianco')
    expect(one.listed).toBe(1)
    expect(reviewDraftOf(kindsRecord({ seesPrices: false }), 'x').listed).toBe(0)
    expect(reviewPointsOf({ ...one, forCustomer: 'Rossi Racing' }).at(-1)).toEqual({ ok: true, key: 'review.forCustomer', params: { name: 'Rossi Racing' } })
    const html = render(createElement(ReviewSendBody, { model: { open: true, drafts: [{ ...one, forCustomer: 'Rossi Racing' }], currency: 'EUR', note: '', noteDoor: true, held: null, busy: false, results: null }, actions: { onClose: () => undefined } }))
    const text = textOf(html)
    expect(text).toContain('Your order 9')
    expect(html).toContain('placeholder="Give it a subject (one word is enough)"')
    expect(html).toContain('aria-label="Subject of Your order 9"')
    expect(text).toContain('For your customer: Rossi Racing')
    const named = reviewDraftOf(kindsRecord({ request: { subject: 'Race team kit' } }), 'Race team kit')
    expect(named.hasSubject).toBe(true)
    expect(named.number).toBeNull()
    expect(textOf(render(createElement(ReviewSendBody, { model: { open: true, drafts: [named], currency: 'EUR', note: '', noteDoor: true, held: null, busy: false, results: null }, actions: { onClose: () => undefined } })))).toContain('Your order')
  })

  it('"To <company> · Sales." under the title, "Ctrl + Enter sends" in the foot; several sent: the window closes onto the green line', () => {
    expect(td('en')('review.subTo', { company: 'Seed Factory A' })).toBe('To Seed Factory A · Sales. You can still change everything until the factory confirms.')
    expect(td('it')('review.subTo', { company: 'Seed Factory A' })).toBe('A Seed Factory A · Vendite. Potete ancora cambiare tutto finché la fabbrica non conferma.')
    expect(td('en')('review.ctrlEnter')).toBe('Ctrl + Enter sends')
    const win = source('../../../lib/order-draft/view/ReviewSendWindow.tsx')
    expect(win).toContain("subtitle={model.to ? t('review.subTo', { company: model.to }) : t('review.sub')}")
    expect(win).toContain("<Info size={14} aria-hidden /> {t('review.ctrlEnter')}")
    expect(win).toContain('act={act} more={hint} size="lg" width={760')
    const page = source('./OrdersPage.tsx')
    expect(page).toContain('setReview(results.refused.length === 0 ? null : { ...review, busy: false, results })')
    expect(page).toContain('to: frame.me.company.name')
    expect(page).toContain("...(typed !== '' ? { subject: typed } : {})")
  })
})

describe('L11 — the side summary counts the files; a draft’s row says when, who and its lines', () => {
  it('"2 lines · 4 pieces · 2 files"', () => {
    const file = (id: string): DraftFile => ({ id, lineId: null, originalName: `${id}.pdf`, kind: 'DOCUMENT', contentType: 'application/pdf', sizeBytes: 10, status: 'AVAILABLE', version: 1, createdAt: '2026-12-03T08:00:00.000Z' })
    const text = textOf(render(createElement(DraftWindowBody, { model: windowModel({ files: { files: [file('a')], logos: [], sheets: [file('b')], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'x', dropKey: 'mail.drop', accept: '.pdf' } }), actions: { onClose: () => undefined } })))
    expect(text).toContain('2 lines · 4 pieces · 2 files')
  })

  it('"08:12 · Dario · 1 line": the time today, else the day; the office as "the factory"; yourself by your first name', () => {
    const how = { time: (iso: string) => iso.slice(11, 16), day: (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`, today: '2026-12-03', me: 'Bianca' }
    const at = '2026-12-03T08:12:00.000Z'
    expect(draftListWords({ updatedAt: at, lines: 1, draft: { title: null, savedBy: { who: 'COLLEAGUE', name: 'Dario Designer' }, savedAt: at } }, tp('en'), how)).toBe('08:12 · Dario · 1 line')
    expect(draftListWords({ updatedAt: at, lines: 0, draft: { title: null, savedBy: { who: 'YOU', name: null }, savedAt: at } }, tp('en'), how)).toBe('08:12 · Bianca')
    expect(draftListWords({ updatedAt: '2026-11-28T09:00:00.000Z', lines: 3, draft: { title: null, savedBy: { who: 'FACTORY', name: null } } }, tp('en'), how)).toBe('28/11 · the factory · 3 lines')
    expect(draftListWords({ updatedAt: at, lines: 2, draft: null }, tp('it'), how)).toBe('08:12 · 2 righe')
  })
})
