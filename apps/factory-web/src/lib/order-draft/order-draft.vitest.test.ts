import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { holdsSend, PROBLEM_CODES } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { CATALOGUE, createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { draftRecord, kindsRecord, describedLine, mtmLine, TODAY } from '../../portal/customer/neworder/design-data'
import { draftSendHeld } from '../../portal/customer/neworder/model'
import { choiceWords, draftSavedWords, draftViewOf, headerChanges, headerDraftOf, headerOnDraft, personWhat, productRowsOf, rowProductOf, savedByWords } from './model'
import { DRAFT_NS, draftWordsFor } from './words'
import { DraftPage, type DraftPageModel } from './view/DraftPage'
import { PiecesBody, piecesOpenOf } from './view/RowWindows'
// owb-po3: the window, the ONE lines table's rows, Review and send, the window frame's keys.
import { render, textOf } from '../record-thread/parts/testing'
import { windowKeyOf } from '../window-shell/model'
import { lineRowsOfDraft } from '../order-lines/model'
import { DraftWindowBody, drawnWindowModel, type DraftWindowModel } from './view/DraftWindow'
import { heldHold, heldModel, heldRelease, heldStart } from '../order-lines/redraw'
import { ReviewSendBody, type ReviewSendModel } from './view/ReviewSendWindow'
import { joinedNoteOf, reviewDraftOf, reviewPointsOf, sendResultsOf } from './review-send'

/**
 * THE SIMPLE ORDER START (od-tw t.2) — the ONE draft order's pins, for both doors:
 * 1. the money wall: the shared view model and every products-table row carry NO price key (prices live only in the hosts' cards);
 * 2. "saved by": the portal never names a factory worker — any office save reads "the factory" (own Italian form);
 * 3. "Not decided yet" is an ANSWER: an option's last choice, a row's open cell, the words of an open option;
 * 4. Send is never held by a missing cell — only by an invalid value (the domain's own `holdsSend`).
 */

const td = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale][DRAFT_NS] ?? {})

/** Every key of a value, deep (objects and arrays). */
function keysOf(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) keysOf(item, out)
  else if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value)) {
      out.push(key)
      keysOf(inner, out)
    }
  return out
}
const MONEY = /price|amount|net|currency|cost|margin/i

function page(door: 'portal' | 'office', over: Partial<DraftPageModel> = {}, locale: 'it' | 'en' = 'en'): string {
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027' } })
  const model: DraftPageModel = {
    draft: draftViewOf(record),
    today: TODAY,
    header: headerDraftOf(record.request),
    headerErrors: {},
    save: { kind: 'idle' },
    writeHeld: null,
    addAddressHeld: null,
    problem: null,
    stale: false,
    notice: null,
    offlineSince: null,
    styles: [],
    saving: [],
    uploads: [],
    keys: [],
    ...over,
  }
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [DRAFT_NS, 'ds-words']) }, createElement(DraftPage, { kind: door, model })))
}

describe('the money wall: the shared part never gets a price', () => {
  it('the view model and the table rows hold no price key — the record they come from does (a price holder’s)', () => {
    for (const record of [draftRecord(), kindsRecord(), kindsRecord({ custom: [describedLine({ brandUnitPrice: '18.50' }), mtmLine({ brandUnitPrice: '420.00' })] })]) {
      expect(keysOf(record).some((key) => MONEY.test(key))).toBe(true)
      expect(keysOf(draftViewOf(record)).filter((key) => MONEY.test(key))).toEqual([])
      expect(keysOf(productRowsOf(draftViewOf(record).request)).filter((key) => MONEY.test(key))).toEqual([])
    }
  })

  it('the page draws no money in either door (no € and no price word)', () => {
    for (const door of ['portal', 'office'] as const) for (const locale of ['it', 'en'] as const) expect(page(door, {}, locale), `${door} ${locale}`).not.toMatch(/€|EUR/)
  })
})

describe('"saved by": the portal never names a factory worker', () => {
  const at = { updatedAt: '2026-11-25T09:42:00Z', lastEditedAt: null }
  it('any office save reads "the factory" (own Italian form), even when a name came along', () => {
    const time = () => '10:42'
    expect(savedByWords({ ...at, lastEditedBy: 'Sam Example', savedBy: { who: 'FACTORY', name: 'Sam Example' } }, td('en'), time)).toBe('Saved 10:42 by the factory')
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'FACTORY', name: null } }, td('it'), time)).toBe('Salvata alle 10:42 dalla fabbrica')
    expect(td('it')('head.savedByFactory', { when: 'alle 10:42' })).not.toContain('da la')
  })

  it('drawn: the portal head and a 409 say "the factory", never the worker; the office names its colleague', () => {
    const factory = { who: 'FACTORY' as const, name: 'Sam Example' }
    const record = kindsRecord({ request: { savedBy: factory, lastEditedBy: 'Sam Example' } })
    const portal = page('portal', { draft: draftViewOf(record), stale: true, staleBy: factory })
    expect(portal).not.toContain('Sam Example')
    expect(portal).toContain('by the factory')
    expect(portal).toContain(td('en')('save.changedByFactory'))
    expect(page('office', { draft: draftViewOf(kindsRecord({ request: { savedBy: { who: 'COLLEAGUE', name: 'Sam Example' } } })) })).toContain('Sam Example')
  })
})

describe('"Not decided yet" is an answer', () => {
  it('an open option reads "Not decided yet"; it is always the last choice of the option; an empty cell says it', () => {
    expect(choiceWords({ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }, td('en'))).toBe('Leather: Not decided yet')
    expect(choiceWords({ topic: 'Pelle', options: ['Vacchetta', 'Canguro'], picked: null }, td('it'))).toBe('Pelle: Non ancora deciso')
    const record = kindsRecord({ custom: [describedLine({ choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }], description: null, colourText: null, quantity: null, pieces: 0 })] })
    expect(productRowsOf(record.request).some((entry) => entry.choices.some((choice) => choice.picked === null))).toBe(true)
    expect(page('portal', { draft: draftViewOf(record) })).toContain(td('en')('state.OPEN'))
    // The Options window (a DS Modal: it draws only once hydrated, so pinned in its source): "Not decided yet" is the LAST choice.
    expect(readFileSync(new URL('./view/RowWindows.tsx', import.meta.url), 'utf8')).toMatch(/\[\.\.\.choice\.options\.map\([^\n]*\), \{ value: OPEN, label: t\('state\.OPEN'\)/)
  })
})

describe('Send is never held by a missing cell', () => {
  it('a missing count or line never holds it; an invalid value does (the domain’s holdsSend, one rule)', () => {
    const facts = { preview: false, offline: false, busy: false }
    const missing = PROBLEM_CODES.filter((code) => !holdsSend(code))
    expect(missing).toEqual(expect.arrayContaining(['NO_LINES', 'NO_SIZES', 'NO_TOTAL', 'NO_PEOPLE']))
    const nothing = draftRecord({ lines: [], request: { problems: missing.map((code) => ({ code, lineId: null, size: null })) } })
    expect(draftSendHeld(nothing.request, facts)).toBeNull()
    expect(draftSendHeld(draftRecord({ request: { problems: [{ code: 'DATE_PAST', lineId: null, size: null }] } }).request, facts)).toEqual({ key: 'held.problems', count: 1 })
  })
})

describe('od-fx8 — the walk of the shared part (W-01, W-09, W-10, W-15, W-21, W-25, looks)', () => {
  const at = { updatedAt: '2026-11-12T09:40:00Z', lastEditedAt: null }
  const time = () => '10:40'
  const day = () => '12/11/2026'
  const office = (locale: 'it' | 'en') => draftWordsFor(td(locale), locale, 'office').t

  it('W-09: the office names the person — a colleague by name, a customer’s person with the customer; the portal keeps "the factory"', () => {
    const today = '2026-11-12'
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'FACTORY', name: 'Sam Sales' } }, office('en'), { time, day, today, door: 'office' })).toBe('Saved 10:40 by Sam Sales')
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'COLLEAGUE', name: 'Bianca Brand' } }, office('en'), { time, day, today, door: 'office', customer: 'Seed Racing' })).toBe('Saved 10:40 by Bianca Brand (Seed Racing)')
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'COLLEAGUE', name: 'Bianca Brand' } }, office('it'), { time, day, today, door: 'office', customer: 'Seed Racing' })).toBe('Salvata alle 10:40 da Bianca Brand (Seed Racing)')
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'FACTORY', name: 'Sam Sales' } }, td('en'), { time, day, today, door: 'portal' })).toBe('Saved 10:40 by the factory')
    // Drawn: the office page passes its customer.
    expect(page('office', { draft: draftViewOf(kindsRecord({ request: { savedBy: { who: 'COLLEAGUE', name: 'Bianca Brand' } } })), customer: 'Seed Racing' })).toContain('Bianca Brand (Seed Racing)')
  })

  it('W-21: a save of another day says its day too ("Saved 12/11/2026, 10:40 by …")', () => {
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'COLLEAGUE', name: 'Bianca Brand' } }, td('en'), { time, day, today: '2026-11-25' })).toBe('Saved 12/11/2026, 10:40 by Bianca Brand')
    expect(savedByWords({ ...at, lastEditedBy: null, savedBy: { who: 'FACTORY', name: null } }, td('it'), { time, day, today: '2026-11-25' })).toBe('Salvata il 12/11/2026 alle 10:40 dalla fabbrica')
    expect(savedByWords({ ...at, lastEditedBy: null }, td('en'), { time, day, today: '2026-11-12' })).toBe('Draft saved 10:40')
  })

  // owr-s2-12 P4 (moved on purpose — was W-01 "Add from says its three ways"): the row went; "Remake of order N" says what it did.
  it('P4: the remake says what it did, in words (it, en); the "Add from" words are gone', () => {
    for (const locale of ['it', 'en'] as const) {
      for (const key of ['remake.card', 'remake.linked', 'remake.from', 'remake.done', 'remake.none', 'remake.failed']) expect(td(locale)(key), `${key} ${locale}`).not.toBe(key)
      for (const key of ['add.from', 'add.catalogue', 'add.pastOrder', 'add.sheet']) expect(td(locale)(key), `${key} ${locale}`).toBe(key)
    }
  })

  it('W-25: ONE name for a product — the customer’s words, else the style’s name (its code beside it in the table)', () => {
    expect(rowProductOf({ words: null, style: { id: 's', code: 'SEED-JKT-02', name: 'Seed production jacket' } })).toBe('Seed production jacket')
    expect(rowProductOf({ words: 'Team gloves', style: null })).toBe('Team gloves')
  })

  it('W-15: the Pieces window opens on what the row holds — "Not decided yet" for a row with no pieces', () => {
    const rows = productRowsOf(kindsRecord({ custom: [describedLine({ quantity: null, pieces: 0 })] }).request)
    const own = rows.find((row) => !row.catalogue)!
    expect(own.pieces.mode).toBe('NONE')
    expect(piecesOpenOf(own).mode).toBe('NONE')
    const catalogue = rows.find((row) => row.catalogue)!
    expect(piecesOpenOf(catalogue)).toMatchObject({ mode: 'SIZES' })
    expect(piecesOpenOf({ ...own, sizing: 'MADE_TO_MEASURE' }).mode).toBe('PEOPLE')
  })

  it('W-10: a reader’s Pieces window reads — no field, no size grid to type in', () => {
    const rows = productRowsOf(kindsRecord().request)
    const catalogue = rows.find((row) => row.catalogue)!
    const record = kindsRecord()
    const view = draftViewOf(record)
    const model = { row: catalogue, ...piecesOpenOf(catalogue), roster: { draft: view, writeHeld: 'You can read, not change: your role does not manage orders.', uploadsOpen: true, addHeld: null, draftName: '' }, rosterLine: null, busy: false, failed: null, writeHeld: 'You can read, not change: your role does not manage orders.' }
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DRAFT_NS, 'ds-words']) }, createElement(PiecesBody, { model })))
    expect(html).toContain('You can read, not change')
    expect(html).not.toContain('<input')
    expect(html).toContain('data-mode="view"')
  })

  it('looks (W-07, W-11, W-16, W-18): the phone bar above the bottom bars, boxes in their tracks, Still open fills its row, a card’s number', () => {
    const css = readFileSync(new URL('./order-draft.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-portal .fw-od-actionbar {\n    bottom: calc(56px + env(safe-area-inset-bottom));')
    expect(css).toContain('.fw-office-main .fw-od-actionbar {\n    bottom: calc(64px + env(safe-area-inset-bottom));')
    expect(css).toContain('grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));')
    // owb-po-f1c: the old products table's rules went with it (the ONE lines table, lib/order-lines, draws the lines now).
    expect(css).not.toMatch(/\.fw-od-(trow|table|c-product)\b/)
  })
})

describe('od-fx10 — re-walk 1 of the shared part (W-12, W-17, W-19, W-22, W-27, W-29, W-30, W-31, W-32)', () => {
  const office = (locale: 'it' | 'en') => draftWordsFor(td(locale), locale, 'office').t

  it('W-29: a person sending later says it once — "How we get the size" says it, "What is there" a short state', () => {
    for (const locale of ['it', 'en'] as const) {
      expect(personWhat({ measureBy: 'LATER', size: null, sheet: null }, td(locale)), locale).toBe(td(locale)('draftPage.roster.notYet'))
      expect(td(locale)('draftPage.roster.notYet'), locale).not.toBe(td(locale)('draftPage.measure.LATER'))
    }
  })

  it('W-22 / W-31: the roster says "row", the office reads the privacy line in its own voice', () => {
    expect(td('en')('draftPage.roster.title', { seq: 1, kind: 'Custom size', title: 'Suit' })).toBe('Row 1 · Custom size · Suit — one row per person')
    expect(td('en')('draftPage.roster.title', { seq: 1, kind: 'x', title: 'y' })).not.toMatch(/\bline\b/)
    for (const locale of ['it', 'en'] as const) {
      expect(office(locale)('draftPage.roster.privacy'), locale).not.toBe(td(locale)('draftPage.roster.privacy'))
      expect(office(locale)('draftPage.roster.privacy'), locale).not.toMatch(/\byour\b|vostr/i)
    }
  })

  it('W-31 / W-27: a reader’s Pieces window on a custom size says "You can read, not change…" ONCE; a writer’s roster drop area ONE prompt', () => {
    const record = kindsRecord()
    const view = draftViewOf(record)
    const row = productRowsOf(record.request).find((entry) => entry.sizing === 'MADE_TO_MEASURE')!
    const line = view.request.customLines!.find((entry) => entry.id === row.id)!
    const held = 'You can read, not change: your role does not manage orders.'
    const draw = (writeHeld: string | null) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DRAFT_NS, 'ds-words']) }, createElement(PiecesBody, { model: { row, ...piecesOpenOf(row), roster: { draft: view, writeHeld, uploadsOpen: true, addHeld: null, draftName: '' }, rosterLine: line, busy: false, failed: null, writeHeld } })))
    expect(draw(held).split('You can read, not change').length - 1).toBe(1)
    const writer = draw(null)
    expect(writer).toContain(td('en')('draftPage.roster.attach'))
    expect(writer).not.toContain('Drag &amp; drop')
  })

  it('looks (W-17): the host cards fill their row, the price card the widest of its line', () => {
    const css = readFileSync(new URL('./order-draft.css', import.meta.url), 'utf8')
    // owb-po-f1c: the old products table's boxes and its two-line / card forms went with it (the ONE lines table, lib/order-lines,
    // follows its own room: one card per line in a narrow room — pinned there).
    // od-fx11 W-33: a wrapping flex row (every line fills its width), the price card the widest of its line.
    expect(css).toMatch(/\.fw-od-hostrow \{\n  display: flex;\n  flex-wrap: wrap;/)
    expect(css).toContain('.fw-od-hostrow > * {\n  flex: 1 1 260px;')
    expect(css).toContain('.fw-od-hostrow > .fw-od-pricecard {\n  flex: 2 1 420px;')
    expect(css).not.toContain('grid-column: 1 / -1;\n}\n/* ---- end od-fx10')
  })
})

describe('od-fx12 — the Owner’s look: nothing required, the mail saves as you type', () => {
  it('a draft with no product says no "Add at least one line." (a missing value); an invalid one (a past date) is still said', () => {
    const empty = draftRecord({ lines: [], request: { problems: [{ code: 'NO_LINES', lineId: null, size: null }] } })
    for (const locale of ['it', 'en'] as const) expect(page('portal', { draft: draftViewOf(empty) }, locale), locale).not.toContain(td(locale)('problem.NO_LINES'))
    const past = draftRecord({ request: { problems: [{ code: 'DATE_PAST', lineId: null, size: null }] } })
    expect(page('portal', { draft: draftViewOf(past) })).toContain(td('en')('problem.DATE_PAST'))
  })

  it('both hosts save the mail after a short pause in typing (the hint says "the draft saves as you type")', () => {
    for (const host of ['../../portal/customer/neworder/NewOrderPage.tsx', '../../areas/sales/orders/draft/OfficeDraftPage.tsx']) {
      const src = readFileSync(new URL(host, import.meta.url), 'utf8')
      expect(src, host).toContain('typingTimer.current = setTimeout(() => {')
      expect(src, host).toContain('}, TYPING_PAUSE_MS)')
    }
    expect(td('en')('mail.nothing')).toContain('saves as you type')
  })
})


// ---- owb-po3.1 + po3.4: THE NEW ORDER WINDOW, the office host on the ONE lines table, Review and send ---------------------------------
describe('owb-po3: the New order window', () => {
  const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027' } })
  const windowModel = (over: Partial<DraftWindowModel> = {}): DraftWindowModel => ({
    open: true,
    phase: 'draft',
    title: 'Race team kit for 2027',
    to: 'Seed Factory A',
    saved: 'Draft saved 10:42',
    drafts: [{ id: 'd-2', title: 'Gloves for the juniors', line: '2 lines' }],
    picture: { chosen: false, held: null },
    header: headerDraftOf(record.request),
    headerErrors: {},
    shipTo: [],
    today: TODAY,
    lines: { rows: lineRowsOfDraft(record.request), mode: 'draft', columns: [], styles: [], kinds: [], prices: null, pending: false, removed: [], writeHeld: null, saving: [], columnsDoor: true, room: 'wide' },
    files: { files: [], logos: [], sheets: [], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Race team kit for 2027', dropKey: 'mail.drop', accept: '.pdf' },
    side: { lines: 3, pieces: '42', sum: null, stillOpen: [{ id: 'row-x', label: 'Team gloves · row 3', what: 'Sizes', rowId: 'x' }], openCount: 1 },
    sendHeld: null,
    busy: false,
    deleteHeld: null,
    deleteAsk: false,
    writeHeld: null,
    banner: null,
    sent: null,
    end: null,
    ...over,
  })
  const body = (over: Partial<DraftWindowModel> = {}, locale: 'it' | 'en' = 'en') => textOf(render(createElement(DraftWindowBody, { model: windowModel(over), actions: { onClose: () => undefined } }), locale))
  // owr-s2-12: the body's markup (the tests that read a class or a bold word).
  const markup = (over: Partial<DraftWindowModel> = {}, locale: 'it' | 'en' = 'en') => render(createElement(DraftWindowBody, { model: windowModel(over), actions: { onClose: () => undefined } }), locale)

  // ---- owb-po-f4b (S1's golden stop cp-portal-draft: the Subject typed at speed landed as "aeu:18ihlowpiigtear") ----------------------
  const TYPED = 'Made-up: team jackets with the yellow piping on the collar'
  const typedModel = (subject: string, over: Partial<DraftWindowModel> = {}) => windowModel({ header: { ...headerDraftOf(record.request), subject }, ...over })

  it('owb-po-f4b: type, the first save answers with the older subject → the field keeps what was typed (a draft OPENED shows what it holds)', () => {
    const typed = { ...headerDraftOf(null), subject: TYPED }
    // The pause saved "Made-up: team jac…" and made the draft; its answer comes back while the person has typed on.
    const answer = { ...record.request, subject: 'Made-up: team jac' }
    expect(headerOnDraft(typed, answer, 'made').subject).toBe(TYPED)
    expect(headerOnDraft(typed, answer, 'opened').subject).toBe('Made-up: team jac')
    expect(source('../../portal/customer/neworder/NewOrderPage.tsx')).toContain("if (existing) startFrom(next)\n        else setHeader((typed) => headerOnDraft(typed, next.request, 'made'))")
  })

  it('owr-s1-r5-fix: a MADE draft shows the Ship to the server chose (none picked) — nothing to save, no "changed elsewhere"; a picked one stays', () => {
    const typed = { ...headerDraftOf(null), subject: TYPED }
    const answer = { ...record.request, subject: TYPED, shipToAddressId: 'address-default' }
    const made = headerOnDraft(typed, answer, 'made')
    expect(made).toEqual({ ...typed, shipToAddressId: 'address-default' })
    expect(headerChanges(headerDraftOf(answer), made, 'shipToAddressId')).toEqual({})
    expect(headerOnDraft({ ...typed, shipToAddressId: 'address-picked' }, answer, 'made').shipToAddressId).toBe('address-picked')
    // A read that left before the page's own save and came back after it (an older version) changes nothing.
    expect(source('../../portal/customer/neworder/NewOrderPage.tsx')).toContain('if (next.request.version <= (recordRef.current?.request.version ?? -1)) return')
  })

  it('owb-po-f4b: type in the Subject, then Tab — a key held keeps the window still, yet every key typed is drawn in the Subject', () => {
    let held = heldStart(typedModel(''))
    let given = typedModel('Made-up')
    held = heldModel(held, given)
    // Tab goes down (the window holds: nothing moves under it) while the person still types; the host's model has the new keys.
    held = heldHold(held)
    given = typedModel('Made-up: team', { saved: 'Saving…' })
    held = heldModel(held, given)
    const drawn = drawnWindowModel(held.shown, given)
    expect(drawn.header.subject).toBe('Made-up: team') // the keys typed are drawn at once (before: 'Made-up', the keys lost)
    expect(drawn.saved).toBe('Draft saved 10:42') // the rest of the window waits for the key to come up
    held = heldRelease(held)
    expect(drawnWindowModel(held.shown, given)).toBe(given)
  })

  it('owb-po-f4b: type in the Subject, then click Send — the answer that comes back during the press waits, the click lands, the words stay', () => {
    let held = heldStart(typedModel(''))
    const typed = typedModel(TYPED, { sendHeld: 'Type a subject or a line first: then there is a draft.' })
    held = heldModel(held, typed)
    // The pointer goes down on Send: the Subject is left (its save goes out) and the draft's answer comes back DURING the press.
    held = heldHold(held)
    const answered = typedModel(TYPED, { sendHeld: null, saved: 'Draft saved 10:43' })
    held = heldModel(held, answered)
    const pressed = drawnWindowModel(held.shown, answered)
    expect(pressed.sendHeld).toBe('Type a subject or a line first: then there is a draft.') // nothing moved under the pointer
    expect(pressed.header.subject).toBe(TYPED)
    held = heldRelease(held)
    expect(drawnWindowModel(held.shown, answered).sendHeld).toBeNull()
    expect(drawnWindowModel(held.shown, answered).header.subject).toBe(TYPED)
  })

  it('the window opens as a mail laid out as an order: picture + Subject, Wanted for, Your reference · Lines · Files · Message; beside it one look, Still open, What happens next', () => {
    const html = body()
    // owb-po-lm2 (look match): the "To:" chip, the files' hint; the side's summary names the order (its heading is the aside's label).
    for (const words of ['Subject', 'To: Seed Factory A · Sales', 'Wanted for', 'Your reference', 'Lines', 'Drop a file on this window, or attach one.', 'A mockup', 'A size file', 'Another file', 'Message to the factory', 'Race team kit for 2027', 'Still open', 'What happens next'])
      expect(html, words).toContain(words)
    expect(html).not.toContain('For your customer') // waits for Your customers (built:false)
    expect(html).toContain('Team gloves · row 3') // Still open is a list…
    expect(body({}, 'it')).toContain('Messaggio alla fabbrica')
    // owb-po-lm2e (moved on purpose): "Drafts n" lives in the head now; the body draws the list only once it is opened there.
    expect(html).not.toContain('Drafts 1')
    expect(textOf(render(createElement(DraftWindowBody, { model: windowModel(), actions: { onClose: () => undefined }, draftsShown: true })))).toContain('Gloves for the juniors')
  })

  it('Esc saves and closes; ⌘ / Ctrl + Enter sends (the field you are in is left first, so its words go with it)', () => {
    expect(windowKeyOf({ key: 'Escape', metaKey: false, ctrlKey: false, altKey: false }, { acts: true })).toBe('leave')
    expect(windowKeyOf({ key: 'Enter', metaKey: true, ctrlKey: false, altKey: false }, { acts: true, held: null })).toBe('act')
    expect(windowKeyOf({ key: 'Enter', metaKey: false, ctrlKey: true, altKey: false }, { acts: true, held: 'Ask Bianca Brand' })).toBeNull()
    const win = source('./view/DraftWindow.tsx')
    // owb-po-lm2d: made small, the shell closes and the bar stands for it (moved on purpose: the prototype's minimise).
    expect(win).toContain('open={model.open && !small}')
    // owr-s2-12 (walk 35): while the bin asks, Esc / the X / Cancel take the question back.
    expect(win).toContain('onClose={asking ? () => actions.onAskCancel?.() : actions.onClose}')
    // owb-po-lm2 (S2's props #2132): near the whole screen, the mail tile, the way out "Save and close", the send icon on the act.
    // owr-s2-12 (walks 35 + 105; moved on purpose): the question's Cancel, "Save and close" while written, Close once sent; the Sent window lg (620 px).
    expect(win).toContain("{...(asking ? { leave: t('dialog.cancel') } : editing ? { leave: t('window.saveClose'), onMinimise: () => setSmall(true) } : sent ? { leave: t('window.close') } : {})}")
    expect(win).toContain("size={sent ? 'lg' : 'full'}")
    expect(win).toContain('icon={sent ? Check : Mail}')
    expect(win).toContain("icon: <Send size={14} aria-hidden />")
    expect(win).toMatch(/words: t\('window\.send'\), icon: <Send size=\{14\} aria-hidden \/>, onAct: leaveFieldThen\(\(\) => actions\.onSend\?\.\(\)\)/)
    // the portal host: closing = everything typed goes to the server, then the orders page (owr-portal-fa H1, moved pin: after Send the
    // orders page with `?sent=<id>`, its green line — prototype app.js:148)
    const host = readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')
    expect(host).toContain('const after = sent ? `${frame.prefix}/orders?${SENT_TERM}=${encodeURIComponent(sent.requestId)}` : `${frame.prefix}/orders`')
    expect(host).toContain('void flush().finally(() => router.push(after))')
  })

  // owr-s2-12 (walk 105; prototype composeSent — moved on purpose: "Your order · <subject> is with the factory" over "3 lines · 42 pieces").
  // owr-s2-22 (pin moved: "never a number"): a Send whose answer names no number of its own (an older server) says "Your order" — the new
  // truth with the number is the next test.
  it('after Send: "Your order is with the factory.", the order card (subject + its facts, or "Sent as a message"), bold Now / Next / Until then — no number read: none', () => {
    const html = markup({ phase: 'sent', sent: { subject: 'Race team kit for 2027', lines: 3, pieces: '42', pieceCount: 42, files: 2, wanted: '12/12/2026', openHref: '/p/BRAND-ALPHA/orders/requests/r-1' } })
    const text = textOf(html)
    expect(text).toContain('Your order is with the factory.')
    expect(html).toContain('class="fw-odw-sentcard"')
    expect(text).toContain('Race team kit for 2027')
    expect(text).toContain('3 lines · 42 pieces · 2 files · wanted for 12/12/2026')
    expect(html).toContain('<b>Now:</b> the factory reads your order.')
    expect(html).toContain('<b>Until then</b> you can change everything: the lines, the files, the picture. After that a change is an ask.')
    expect(text).not.toContain('take it back')
    expect(html).not.toMatch(/RQ-|SO-|order \d/)
    const message = textOf(body({ phase: 'sent', sent: { subject: 'Team jackets', lines: 0, pieces: '0', pieceCount: 0, wanted: null, openHref: null } }))
    expect(message).toContain('Sent as a message')
    expect(message).not.toContain('0 lines')
    const one = textOf(body({ phase: 'sent', sent: { subject: 'One suit', lines: 1, pieces: '1', pieceCount: 1, wanted: null, openHref: null } }))
    expect(one).toContain('1 line · 1 piece')
  })

  // owr-s2-22 (design portal.js:114-115 composeSent `portalNo(o)`; lead 14): the sent order's own number, given by the database at this Send.
  it('after Send with its number: "Your order 7 is with the factory.", the card named by it (en + it); never an office series', () => {
    const sent = { subject: 'Race team kit for 2027', lines: 3, pieces: '42', pieceCount: 42, files: 2, wanted: '12/12/2026', openHref: '/p/BRAND-ALPHA/orders/requests/r-1' }
    const en = markup({ phase: 'sent', sent: { ...sent, yourNumber: 'Your order 7' } })
    expect(textOf(en)).toContain('Your order 7 is with the factory.')
    expect(textOf(en)).not.toContain('Your order is with the factory.')
    expect(en).not.toMatch(/RQ-|SO-|SH-/)
    const it = textOf(markup({ phase: 'sent', sent: { ...sent, yourNumber: 'Il vostro ordine 7' } }, 'it'))
    expect(it).toContain('Il vostro ordine 7 è dalla fabbrica.')
    // null (a request sent before the number existed): as before.
    expect(textOf(markup({ phase: 'sent', sent: { ...sent, yourNumber: null } }))).toContain('Your order is with the factory.')
    // The head says it too ("Sent · Your order 7"), the window's own words otherwise.
    expect(source('./view/DraftWindow.tsx')).toContain("<OrderPic picture={picture} words={sent.yourNumber ?? t('window.yourOrder')} />")
    // The words, en + it, with the number's place.
    for (const locale of ['en', 'it'] as const) expect(td(locale)('window.sentLineNumbered', { number: 'N-7' })).toMatch(/^N-7 /)
    // The portal host reads it from the send's answer (`request.yourNumber`), in the reader's language.
    expect(readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')).toContain('yourNumber: answer.request.yourNumber?.words[locale] ?? null')
  })

  it('the Sent window: 620 px, its foot Close · + Write another order · › Open the order at the right (walk 105)', () => {
    const win = source('./view/DraftWindow.tsx')
    expect(win).toContain("<Plus size={14} aria-hidden /> {t('window.another')}")
    expect(win).toContain("words: t('window.openOrder'), icon: <ChevronRight size={14} aria-hidden />")
    // owr-s2-22 (pin moved): the head is "Sent · Your order 7" when the send's answer names the number, else "Sent · Your order".
    expect(win).toContain("subtitle={editing ? headLine : sent ? (model.sent?.yourNumber ?? t('window.yourOrder')) : undefined}")
    const css = source('./order-draft.css')
    expect(css).toContain('.nds-modal.lg.fw-wsh:has(.fw-odw-sent) { width: min(620px, calc(100vw - 2 * var(--nds-space-24))); }')
    expect(css).toContain('.nds-modal.fw-wsh:has(.fw-odw-sent) > .nds-modal-f > .grow { order: -1; }')
  })

  it('the bin\'s question REPLACES the foot: bold words, Cancel, the red Delete — never a banner at the top (walk 35)', () => {
    expect(body({ deleteAsk: true })).not.toContain('Delete this draft? It was not sent.')
    const win = source('./view/DraftWindow.tsx')
    expect(win).toContain("? { words: t('window.deleteGo'), icon: <Trash2 size={14} aria-hidden />, danger: true, onAct: () => actions.onDelete?.(), held: model.deleteHeld }")
    expect(win).toContain('<span className="fw-odw-askfoot" role="alert">')
    expect(win).not.toContain('title={t(\'window.deleteAsk\')}')
    expect(source('./order-draft.css')).toContain('.nds-modal.fw-wsh:has(.fw-odw-askfoot) > .nds-modal-f { background: var(--nds-warning-soft); }')
  })

  it('the office host still draws its draft PAGE, now on the ONE lines table (Model · Material · Sizes · Pieces), never a price', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = page('office', {}, locale)
      expect(html).toContain('fw-ol')
      expect(textOf(html)).toContain(locale === 'en' ? 'Model' : 'Modello')
      expect(html).not.toMatch(/€|EUR|Your price|Il vostro prezzo/)
    }
  })
})

// ---- owb-po-lm2d (look S1 row 3): the window as the prototype — the columns' door in the Lines head, Still open in one column with
// the prototype's words, "✓ Draft saved", a full screen on a phone, Make it small → a bar --------------------------------------------
describe('owb-po-lm2d: the New order window', () => {
  const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027' } })
  const model = (over: Partial<DraftWindowModel> = {}): DraftWindowModel => ({
    open: true,
    phase: 'draft',
    title: 'Race team kit for 2027',
    saved: 'Draft saved 10:42',
    savedDone: true,
    drafts: null,
    picture: { chosen: false, held: null },
    header: headerDraftOf(record.request),
    headerErrors: {},
    shipTo: [],
    today: TODAY,
    lines: { rows: lineRowsOfDraft(record.request), mode: 'draft', columns: [], styles: [], kinds: [], prices: null, pending: false, removed: [], writeHeld: null, saving: [], columnsDoor: true, room: 'wide' },
    files: { files: [], logos: [], sheets: [], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Race team kit for 2027', dropKey: 'mail.drop', accept: '.pdf' },
    side: { lines: 3, pieces: '42', sum: null, stillOpen: [{ id: 'row-x', label: 'Team gloves · row 3', what: 'Sizing · Colour · Pieces', rowId: 'x' }, { id: 'date', label: 'Requested delivery date', what: null, rowId: null }], openCount: 2 },
    sendHeld: null,
    busy: false,
    deleteHeld: null,
    deleteAsk: false,
    writeHeld: null,
    banner: null,
    sent: null,
    end: null,
    ...over,
  })
  const html = (over: Partial<DraftWindowModel> = {}, locale: 'it' | 'en' = 'en') => render(createElement(DraftWindowBody, { model: model(over), actions: { onClose: () => undefined } }), locale)

  it('the own columns\u2019 door sits in the Lines head ("Add a column…" / "Columns · 3…"), not in the table\u2019s foot; "Only if you want…" stays beside the count', () => {
    const drawn = html()
    const head = drawn.slice(drawn.indexOf('fw-odw-lineshead'), drawn.indexOf('fw-ol-', drawn.indexOf('fw-odw-lineshead')))
    expect(textOf(head)).toContain('Lines')
    expect(textOf(head)).toContain('Only if you want. The factory can fill them from your message.')
    expect(textOf(head)).toContain('Add a column…')
    expect(textOf(drawn.slice(drawn.indexOf('fw-ol-foot')))).not.toContain('Add a column…')
    const three = { ...model().lines, columns: [1, 2, 3].map((n) => ({ id: `c-${n}`, name: `Column ${n}`, kind: 'TEXT' as const, choices: [], closed: false, version: 1 })) }
    expect(textOf(html({ lines: three }))).toMatch(/Columns · 3/)
  })

  it('Still open: "Still open [n]", the prototype\u2019s words, one row each with a dot and › — no "Not decided yet" chip to run off the card', () => {
    // The side card only (the table's Material select says "Not decided yet" as its empty choice).
    const drawn = html().slice(html().indexOf('fw-odw-side'))
    const text = textOf(drawn)
    expect(text).toContain('Nothing here stops you. You can send now and fill the rest later.')
    expect(text).toContain('The date you want it')
    expect(text).toContain('Team gloves · row 3')
    expect(text).not.toContain('Not decided yet')
    expect(text).not.toContain('Information only')
    expect(drawn.match(/fw-od-stilldot/g)).toHaveLength(2)
    // Neither a subject nor a message: "A subject — one word is enough" comes first, with the warm dot, and the count grows by one.
    const empty = html({ header: { ...headerDraftOf(record.request), subject: '', note: '' } })
    expect(textOf(empty)).toContain('Nothing here stops you, but a subject. You can send now and fill the rest later.')
    expect(textOf(empty).indexOf('A subject — one word is enough')).toBeLessThan(textOf(empty).indexOf('Team gloves · row 3'))
    expect(empty).toContain('fw-od-stilldot is-need')
    expect(textOf(html({}, 'it'))).toContain('Niente qui vi blocca. Potete inviare ora e completare il resto più tardi.')
    // In the side card the list is ONE column (the page's 300 px tracks ran off it).
    expect(source('./order-draft.css')).toContain('.fw-odw-side .fw-od-still { grid-template-columns: minmax(0, 1fr);')
    // owr-s2-39b step 4 (look round 7 S2-5; prototype v2.css:1272 `.cmp-o`, measured 13 px / 34 px rows): the window's rows at the design's size.
    expect(source('./order-draft.css')).toContain('.fw-od-stillwin .fw-od-stillitem { min-height: 34px; padding: var(--nds-space-4) var(--nds-space-6); gap: var(--nds-space-8); border-radius: var(--nds-radius-lg); font-size: var(--nds-font-size-base); line-height: 1.45; }')
    // The host takes "A subject…" to the Subject field itself.
    expect(readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')).toContain("document.getElementById(id === 'subject' ? 'od-subject' : rowId ? `line-${rowId}` : 'od-date')")
  })

  it('the head says "✓ Draft saved hh:mm" once saved; Make it small folds the window into a bar (title + saved line, open again, close)', () => {
    const win = source('./view/DraftWindow.tsx')
    expect(win).toContain('const savedLine = <SavedLine words={model.saved} done={model.savedDone === true} />')
    expect(win).toContain('{done ? <Check size={12} aria-hidden /> : null}')
    // owb-po-lm2e: the saved line and "Drafts n" (moved on purpose); owr-s2-12 (moved pin, owb-of-wf3): once sent the head says "Your order".
    // owr-s2-22 (moved pin): "Your order 7" when the send's answer names the number, else "Your order".
    expect(win).toContain("subtitle={editing ? headLine : sent ? (model.sent?.yourNumber ?? t('window.yourOrder')) : undefined}")
    expect(win).toMatch(/\{model\.open && small \? \(\s*<div className="fw-odw-bar" role="dialog" aria-label=\{t\('window\.smallLabel'\)\}>/)
    expect(win).toMatch(/aria-label=\{t\('window\.openSmall'\)\} onClick=\{\(\) => setSmall\(false\)\}/)
    expect(win).toMatch(/aria-label=\{t\('window\.closeSmall'\)\}[^>]*onClick=\{actions\.onClose\}/)
    expect(readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')).toContain("savedDone: save.kind !== 'saving' && save.kind !== 'failed' && request !== null")
    for (const locale of ['en', 'it'] as const) for (const key of ['window.smallLabel', 'window.openSmall', 'window.closeSmall', 'still.subject', 'still.date', 'still.intro', 'still.introSubject']) expect(td(locale)(key), `${locale} ${key}`).not.toBe(key)
  })

  it('on a phone the window fills the screen (no gap of the backdrop around it) — through S2\u2019s window shell (owb-po-lm7, #2229)', () => {
    // Moved on purpose: S2's shell does it for every full window, so this part's own rule and its mark went.
    expect(source('./order-draft.css')).not.toContain('fw-odw-frame')
    expect(source('./view/DraftWindow.tsx')).not.toContain('fw-odw-frame')
    expect(source('../window-shell/window-shell.css')).toContain('.nds-backdrop:has(> .nds-modal.fw-wsh-full) { padding: 0; }')
  })
})

// ---- owb-po-lm2e (look S1 row 3, final round): the head says only "Draft saved", "Drafts n" in the head, the Picture box, the bin
// at the right, a field in every row, step 3 in the prototype's words -------------------------------------------------------------
describe('owb-po-lm2e: the New order window, final round', () => {
  const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
  const at = { updatedAt: '2026-11-28T09:42:00.000Z', lastEditedAt: '2026-11-28T09:42:00.000Z' }
  const time = (iso: string) => iso.slice(11, 16)
  const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

  it('the head says "Draft saved hh:mm" whoever saved it — never "by …"; another day keeps its day', () => {
    expect(draftSavedWords(at, td('en'), { time, day, today: '2026-11-28' })).toBe('Draft saved 09:42')
    expect(draftSavedWords(at, td('it'), { time, day, today: '2026-11-28' })).toBe('Bozza salvata alle 09:42')
    expect(draftSavedWords({ updatedAt: '2026-11-12T10:40:00.000Z', lastEditedAt: null }, td('en'), { time, day, today: '2026-11-28' })).toBe('Draft saved 12/11/2026, 10:40')
    const host = readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')
    expect(host).toContain("request ? draftSavedWords(request, dw.t, { time: words.time, day: words.day, today }) : dw.t('save.notYet')")
    expect(host).not.toContain('savedByWords(')
  })

  it('"Drafts n" sits in the head beside the saved line and opens the list at the body\u2019s top', () => {
    const win = source('./view/DraftWindow.tsx')
    expect(win).toMatch(/const headLine = \(\s*<span className="fw-odw-headline">\s*\{savedLine\}\s*\{drafts \? \(\s*<Button size="sm" variant="quiet" className="fw-odw-draftsbtn" aria-expanded=\{draftsShown\}/)
    expect(win).toContain('<DraftWindowBody model={model} actions={actions} slots={slots} draftsShown={draftsShown} />')
    expect(td('en')('window.draftsTip')).toBe('Your other drafts')
    expect(td('it')('window.draftsTip')).toBe('Le vostre altre bozze')
  })

  it('the Picture is a dashed box (a 92 px tile, "Picture" under it); the bin sits at the right, just before "Save and close"', () => {
    const win = source('./view/DraftWindow.tsx')
    // owr-s2-12 (walk 106; moved pin, owb-of-wf3): the tile holds the order's picture (the design of the first line until a file is chosen).
    expect(win).toMatch(/<span className="fw-odw-pictile" aria-hidden>\s*<OrderPic picture=\{model\.pictureRecord \?\? null\} words=\{model\.title\} \/>/)
    expect(win).toMatch(/<span className="fw-odw-bin">\s*<Button size="sm" aria-label=\{t\('window\.delete'\)\}/)
    const css = source('./order-draft.css')
    expect(css).toMatch(/\.fw-odw-top \.fw-odw-pic\.nds-btn \{[^}]*border: 1px dashed var\(--nds-border-strong\);/)
    expect(css).toContain('.fw-odw-pictile { display: inline-flex; align-items: center; justify-content: center; width: 92px; height: 92px;')
    expect(css).toContain('.nds-modal-f:has(> .fw-wsh-more .fw-odw-only) > .grow { display: none; }')
    expect(css).toContain('.fw-odw-bin { margin-left: auto; display: inline-flex; }')
  })

  it('What happens next, step 3, in the prototype\u2019s words', () => {
    expect(td('en')('window.next3')).toBe('Until then you can change everything.')
    expect(td('it')('window.next3')).toBe('Fino ad allora potete cambiare tutto.')
  })
})

describe('owb-po3.4: Review and send', () => {
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027', requestedDate: null, stillOpen: { items: [], openCount: 2, confirmHeld: false } } })
  const one = reviewDraftOf(record, 'Race team kit for 2027')
  const review = (over: Partial<ReviewSendModel> = {}, locale: 'it' | 'en' = 'en') =>
    textOf(render(createElement(ReviewSendBody, { model: { open: true, drafts: [one], currency: 'EUR', note: '', noteDoor: true, held: null, busy: false, results: null, ...over }, actions: { onClose: () => undefined } }), locale))

  it('send one: its lines, its price (money only), the open points as WARNINGS — nothing stops it', () => {
    expect(reviewPointsOf(one).map((point) => [point.ok, point.key])).toEqual([[true, 'review.lines'], [false, 'review.noWanted'], [false, 'review.open']])
    const html = review()
    expect(html).toContain('No wanted date. You can give it later.')
    expect(html).toContain('2 details still open. They can come later.')
    expect(html).toContain('Nothing here stops you.')
    expect(html).toContain('A note to the factory (if you want)')
    expect(review({ drafts: [{ ...one, price: null }] })).not.toMatch(/€|Agreed|answers with its price/)
  })

  it('send many: each draft answers — the sent ones counted, a refused one by its title with the server’s words in the page’s language', () => {
    const drafts = [one, { ...one, id: 'r-2', title: 'Gloves for the juniors' }]
    const answers = [{ id: one.id, ok: true, words: null }, { id: 'r-2', ok: false, words: { en: 'The factory has already answered this order.', it: 'La fabbrica ha già risposto a questo ordine.' } }]
    const results = sendResultsOf(answers, drafts, 'it', '—')
    expect(results).toEqual({ sent: 1, refused: [{ id: 'r-2', title: 'Gloves for the juniors', words: 'La fabbrica ha già risposto a questo ordine.' }] })
    const html = review({ drafts, results: sendResultsOf(answers, drafts, 'en', '—') })
    expect(html).toContain('1 order is with the factory.')
    expect(html).toContain('1 order was not sent: Gloves for the juniors : The factory has already answered this order.')
  })

  it('a colleague who may not order reads why (the button waits); still open never blocks one who may', () => {
    expect(review({ held: 'Ask Bianca Brand: she may order.' })).toContain('Ask Bianca Brand: she may order.')
    expect(review()).not.toContain('Ask Bianca Brand')
  })

  // owr-s2-3 (walk 33; prototype sheet.js sendModal): the note to the factory joins the draft's own note; each card shows its picture.
  it('owr-s2-3: the note to the factory joins the draft\u2019s note after a blank line (nothing typed: nothing saved); each card its picture', () => {
    expect(joinedNoteOf(null, '  Please start with rider 44.  ')).toBe('Please start with rider 44.')
    expect(joinedNoteOf('Sizes come on Monday.', 'Please start with rider 44.')).toBe('Sizes come on Monday.\n\nPlease start with rider 44.')
    expect(joinedNoteOf('Kept', '   ')).toBeNull()
    expect(joinedNoteOf('a', 'b'.repeat(2000))!.length).toBe(1000)
    expect(one.note).toBe(record.request.note)
    const html = render(createElement(ReviewSendBody, { model: { open: true, drafts: [one], currency: 'EUR', note: '', noteDoor: true, held: null, busy: false, results: null, pictures: { read: null, source: 'customerRequest' } }, actions: { onClose: () => undefined } }))
    expect(html).toContain('fw-rpic fw-rpic-phone')
    expect(render(createElement(ReviewSendBody, { model: { open: true, drafts: [one], currency: 'EUR', note: '', noteDoor: true, held: null, busy: false, results: null }, actions: { onClose: () => undefined } }))).not.toContain('fw-rpic')
  })
})
