import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { holdsSend, PROBLEM_CODES } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { CATALOGUE, createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { draftRecord, kindsRecord, describedLine, mtmLine, TODAY } from '../../portal/customer/neworder/design-data'
import { draftSendHeld } from '../../portal/customer/neworder/model'
import { choiceWords, draftSavedWords, draftViewOf, headerChanges, headerDraftOf, headerOnDraft, waitedForDraft, personWhat, productRowsOf, rowProductOf, sendHoldOf } from './model'
import { DRAFT_NS, DraftDoorProvider, draftWordsFor, type DraftDoor } from './words'
import { CELL_OF_FIELD, shownGridOf } from '../lines-grid/draft/model'
import { FootLine } from './view/FootLine'
import { OrderTop, type OrderTopModel } from './view/OrderTop' // N22 (session 6)
import { StillOpen, stillRowsOf } from './view/StillOpen'
import { DraftPage, type DraftPageModel } from './view/DraftPage'
import { PiecesBody, piecesOpenOf } from './view/RowWindows'
// owb-po3: the window, Review and send, the window frame's keys.
import { render, textOf } from '../record-thread/parts/testing'
import { windowKeyOf } from '../window-shell/model'
import { DraftWindowBody, drawnWindowModel, type DraftWindowModel } from './view/DraftWindow'
import { heldHold, heldModel, heldRelease, heldStart } from './held-model'
import { ReviewSendBody, type ReviewSendModel } from './view/ReviewSendWindow'
import { ApiError, type ApiErrorKind, type ApiIssue } from '../api/errors'
import { afterSend, joinedNoteOf, reviewDraftOf, reviewPointsOf, sendResultsOf } from './review-send'

/**
 * THE SIMPLE ORDER START (od-tw t.2) — the ONE draft order's pins, for both doors:
 * 1. the money wall: the shared view model and every products-table row carry NO price key (prices live only in the hosts' cards);
 * 2. changed elsewhere: the portal never names a factory worker — any office save reads "the factory" (own Italian form);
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

/** The office's page (the portal's order is a window: `DraftWindowBody`). */
function page(over: Partial<DraftPageModel> = {}, locale: 'it' | 'en' = 'en'): string {
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027' } })
  const model: DraftPageModel = {
    draft: draftViewOf(record),
    today: TODAY,
    header: headerDraftOf(record.request),
    headerErrors: {},
    save: { kind: 'idle' },
    writeHeld: null,
    problem: null,
    stale: false,
    notice: null,
    offlineSince: null,
    styles: [],
    uploads: [],
    keys: [],
    ...over,
  }
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [DRAFT_NS, 'ds-words']) }, createElement(DraftPage, { model, grid: shownGridOf(model.draft?.request ?? null) })))
}

describe('the money wall: the shared part never gets a price', () => {
  it('the view model and the table rows hold no price key — the record they come from does (a price holder’s)', () => {
    for (const record of [draftRecord(), kindsRecord(), kindsRecord({ custom: [describedLine({ brandUnitPrice: '18.50' }), mtmLine({ brandUnitPrice: '420.00' })] })]) {
      expect(keysOf(record).some((key) => MONEY.test(key))).toBe(true)
      expect(keysOf(draftViewOf(record)).filter((key) => MONEY.test(key))).toEqual([])
      expect(keysOf(productRowsOf(draftViewOf(record).request)).filter((key) => MONEY.test(key))).toEqual([])
    }
  })

  it('the office’s page draws no money without the prices (no € and no price word)', () => {
    for (const locale of ['it', 'en'] as const) expect(page({}, locale), locale).not.toMatch(/€|EUR/)
  })
})

describe('changed elsewhere: the portal never names a factory worker', () => {
  it('the portal’s window says "the factory"; the office’s page names its colleague', () => {
    expect(readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')).toContain("staleBy.who === 'FACTORY' ? dw.t('save.changedByFactory')")
    expect(td('it')('save.changedByFactory')).toContain('fabbrica')
    expect(page({ stale: true, staleBy: { who: 'COLLEAGUE', name: 'Sam Example' } })).toContain('Sam Example')
  })
})

describe('"Not decided yet" is an answer', () => {
  it('an open option reads "Not decided yet"; it is always the last choice of the option; an empty cell says it', () => {
    expect(choiceWords({ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }, td('en'))).toBe('Leather: Not decided yet')
    expect(choiceWords({ topic: 'Pelle', options: ['Vacchetta', 'Canguro'], picked: null }, td('it'))).toBe('Pelle: Non ancora deciso')
    const record = kindsRecord({ custom: [describedLine({ choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }], description: null, colourText: null, quantity: null, pieces: 0 })] })
    expect(productRowsOf(record.request).some((entry) => entry.choices.some((choice) => choice.picked === null))).toBe(true)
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

  // Session 2 PR 2 (the look: "54 long" held Send, and only the pale button's tooltip said "1 problem").
  const kit = (locale: 'it' | 'en') => ({ t: td(locale), price: (value: string | null | undefined) => (value ? `€ ${value}` : null), locale })
  const foot = (hold: ReturnType<typeof sendHoldOf>, locale: 'it' | 'en' = 'en', sendHeld: string | null = null, onTakePrices?: () => void) =>
    textOf(render(createElement(FootLine, { hold, sendHeld, onShow: () => undefined, writeHeld: null, ...(onTakePrices ? { onTakePrices } : {}) }), locale))

  it('a size outside the style’s list never holds it, on a line or on a person: told as made to order, no error', () => {
    const line = draftRecord().request.lines[0]!
    const own = draftRecord({ request: { problems: [{ code: 'SIZE_NOT_OFFERED', lineId: line.id, size: '54 long' }, { code: 'SIZE_NOT_OFFERED', lineId: line.id, size: 'XXL', personId: 'p1' }] } }).request
    expect(draftSendHeld(own, { preview: false, offline: false, busy: false })).toBeNull()
    expect(sendHoldOf(own, productRowsOf(own), kit('en'))).toBeNull()
  })

  it('every code that holds it is said in the foot in its own words, with the way to it — never "Nothing else is required." beside it', () => {
    const request = draftRecord().request
    const line = request.lines[0]!
    const rows = productRowsOf(request)
    const HEADER = ['DATE_PAST', 'SHIP_TO_ARCHIVED', 'TOO_MANY_LINES']
    const places: Record<string, string | null> = {}
    for (const code of PROBLEM_CODES.filter(holdsSend)) {
      const lineId = HEADER.includes(code) ? null : line.id
      const hold = sendHoldOf({ ...request, problems: [{ code, lineId, size: null }] }, rows, kit('en'))!
      for (const locale of ['en', 'it'] as const) {
        const said = foot(sendHoldOf({ ...request, problems: [{ code, lineId, size: null }] }, rows, kit(locale)), locale)
        expect(said, `${code} ${locale}`).not.toMatch(/window\.|problem\.|draftPage\.|\{/)
        expect(said.length, `${code} ${locale}`).toBeGreaterThan(20)
        expect(said).toContain(locale === 'en' ? 'Show me' : 'Mostratemi')
        if (lineId) expect(said).toContain(locale === 'en' ? 'Line 1: ' : 'Riga 1: ')
      }
      places[code] = hold.entry.rowId ? CELL_OF_FIELD[hold.entry.field!] : hold.entry.id
    }
    expect(places).toEqual({ TOO_MANY_LINES: 'lines', DATE_PAST: 'date', SHIP_TO_ARCHIVED: 'address', STYLE_NOT_SOLD: 'product', COLOUR_DISCONTINUED: 'colour', PRICE_CHANGED: 'price:factory', SIZES_NOT_TOTAL: 'pieces', MTM_CLOSED: 'size', GARMENT_TYPE_GONE: 'size' })
    // The window draws this line IN PLACE OF "Only a subject is needed. Nothing else is required."
    const win = readFileSync(new URL('./view/DraftWindow.tsx', import.meta.url), 'utf8')
    expect(win).toMatch(/\{holds \?\? <span className="fw-od-quiet fw-odw-only">\{model\.side\.lines > 0 \? \(model\.asks\?\.who \?\? t\('window\.readyToSend'\)\) : t\('window\.only'\)\}<\/span>\}/)
  })

  it('the first problem, then how many more; offline says why; prices no longer today’s are taken right there', () => {
    const request = draftRecord().request
    const two = { ...request, problems: [{ code: 'NO_TOTAL' as const, lineId: null, size: null }, { code: 'DATE_PAST' as const, lineId: null, size: null }, { code: 'SHIP_TO_ARCHIVED' as const, lineId: null, size: null }] }
    expect(foot(sendHoldOf(two, [], kit('en')))).toBe('The requested delivery date has passed: choose today or a later day. +1 more Show me')
    expect(foot(null)).toBe('')
    expect(foot(null, 'en', 'You are offline.')).toBe('You are offline.')
    const price = sendHoldOf({ ...request, problems: [{ code: 'PRICE_CHANGED', lineId: request.lines[0]!.id, size: null }] }, productRowsOf(request), kit('en'))
    expect(foot(price, 'en', null, () => undefined)).toContain("Take today's prices")
    expect(foot(price, 'it', null, () => undefined)).toContain('Prendete i prezzi di oggi')
  })
})

describe('od-fx8 — the walk of the shared part (W-01, W-09, W-10, W-15, W-21, W-25, looks)', () => {
  const at = { updatedAt: '2026-11-12T09:40:00Z', lastEditedAt: null }
  const time = () => '10:40'
  const day = () => '12/11/2026'

  it('W-21: a save of another day says its day too ("Draft saved 12/11/2026, 10:40")', () => {
    expect(draftSavedWords(at, td('en'), { time, day, today: '2026-11-25' })).toBe('Draft saved 12/11/2026, 10:40')
    expect(draftSavedWords(at, td('it'), { time, day, today: '2026-11-25' })).toBe('Bozza salvata il 12/11/2026 alle 10:40')
    expect(draftSavedWords(at, td('en'), { time, day, today: '2026-11-12' })).toBe('Draft saved 10:40')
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

  // PR-5 E6 (next round 2026-12-18, R4 item 6; pin moved on purpose): the od-w2.6 phone bar is gone — at 390 the office page showed two
  // Confirm buttons (the band's "Confirm the order…" and the bar's "Confirm order…"). The band holds the ONE; nothing of the bar stays.
  it('looks: no phone bar (the band holds the ONE Confirm), its slot and rules are gone; the old table’s rules are gone', () => {
    const css = readFileSync(new URL('./order-draft.css', import.meta.url), 'utf8')
    expect(css).not.toContain('fw-od-actionbar')
    expect(readFileSync(new URL('./view/DraftPage.tsx', import.meta.url), 'utf8')).not.toMatch(/actionBar|fw-od-actionbar/)
    // Session 2 PR 2: THE lines grid draws the lines (lib/lines-grid).
    expect(css).not.toMatch(/\.fw-od-(trow|table|c-product|hostrow)\b/)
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

})

describe('od-fx12 — the Owner’s look: nothing required, the mail saves as you type', () => {
  it('a draft with no product says no "Add at least one line." (a missing value); an invalid one (a past date) is still said', () => {
    const empty = draftRecord({ lines: [], request: { problems: [{ code: 'NO_LINES', lineId: null, size: null }] } })
    for (const locale of ['it', 'en'] as const) expect(page({ draft: draftViewOf(empty) }, locale), locale).not.toContain(td(locale)('problem.NO_LINES'))
    const past = draftRecord({ request: { problems: [{ code: 'DATE_PAST', lineId: null, size: null }] } })
    expect(page({ draft: draftViewOf(past) })).toContain(td('en')('problem.DATE_PAST'))
  })

  it('both hosts save the mail after a short pause in typing (the head says "Saves when you type")', () => {
    for (const host of ['../../portal/customer/neworder/NewOrderPage.tsx', '../../areas/sales/orders/draft/OfficeDraftPage.tsx']) {
      const src = readFileSync(new URL(host, import.meta.url), 'utf8')
      expect(src, host).toContain('typingTimer.current = setTimeout(() => {')
      expect(src, host).toContain('}, TYPING_PAUSE_MS)')
    }
    expect(td('en')('save.notYet')).toBe('Saves when you type')
  })
})


// ---- owb-po3.1 + po3.4: THE NEW ORDER WINDOW, the office host on the lines grid, Review and send ---------------------------------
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
    lines: { mode: 'draft', columns: [], styles: [], prices: null, removed: [], writeHeld: null, door: 'portal' },
    files: { files: [], logos: [], sheets: [], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Race team kit for 2027' },
    side: { lines: 3, draft: true, stillOpen: [{ id: 'row-x', label: 'Team gloves · row 3', what: 'Sizes', rowId: 'x' }], openCount: 1 },
    sendHeld: null,
    busy: false,
    deleteHeld: null,
    writeHeld: null,
    banner: null,
    sent: null,
    end: null,
    ...over,
  })
  const actions = { onClose: () => undefined, grid: shownGridOf(record.request) }
  const body = (over: Partial<DraftWindowModel> = {}, locale: 'it' | 'en' = 'en') => textOf(render(createElement(DraftWindowBody, { model: windowModel(over), actions }), locale))
  // owr-s2-12: the body's markup (the tests that read a class or a bold word).
  const markup = (over: Partial<DraftWindowModel> = {}, locale: 'it' | 'en' = 'en') => render(createElement(DraftWindowBody, { model: windowModel(over), actions }), locale)

  // ---- owb-po-f4b (S1's golden stop cp-portal-draft: the Subject typed at speed landed as "aeu:18ihlowpiigtear") ----------------------
  const TYPED = 'Made-up: team jackets with the yellow piping on the collar'
  const typedModel = (subject: string, over: Partial<DraftWindowModel> = {}) => windowModel({ header: { ...headerDraftOf(record.request), subject }, ...over })

  it('owb-po-f4b: type, the first save answers with the older subject → the field keeps what was typed (a draft OPENED shows what it holds)', () => {
    const typed = { ...headerDraftOf(null), subject: TYPED }
    // The pause saved "Made-up: team jac…" and made the draft; its answer comes back while the person has typed on.
    const answer = { ...record.request, subject: 'Made-up: team jac' }
    expect(headerOnDraft(typed, answer, 'made').subject).toBe(TYPED)
    expect(headerOnDraft(typed, answer, 'opened').subject).toBe('Made-up: team jac')
    const page = source('../../portal/customer/neworder/NewOrderPage.tsx')
    expect(page).toContain("if (existing) startFrom(next)\n        else {\n          setHeader((typed) => headerOnDraft(typed, next.request, 'made'))\n          headerRef.current = headerOnDraft(headerRef.current, next.request, 'made')")
    expect(page).toContain("if (Object.keys(waitedForDraft(headerRef.current, next.request, 'made')).length > 0) void saveHeaderNow.current()")
    expect(page.match(/saveHeaderNow\.current\(\)/g)).toHaveLength(1)
  })

  it('what was chosen before the first word is saved when the draft is made; a draft that was there already is never written over', () => {
    const typed = { ...headerDraftOf(null), subject: 'Team', requestedDate: '2027-02-10', customerRef: 'PO 77' }
    const made = { ...record.request, subject: 'Team', note: null, customerRef: null, requestedDate: null, shipToAddressId: 'address-default' }
    expect(waitedForDraft(typed, made, 'made')).toEqual({ requestedDate: '2027-02-10', customerRef: 'PO 77' })
    expect(waitedForDraft({ ...typed, shipToAddressId: 'address-2' }, made, 'made')).toMatchObject({ shipToAddressId: 'address-2' })
    // Only the subject: nothing waited, and the address the server chose stays.
    expect(waitedForDraft({ ...headerDraftOf(null), subject: 'Team' }, made, 'made')).toEqual({})
    // "Order it…" opens the newest draft, a colleague's perhaps, with all it holds.
    const theirs = { ...record.request, subject: 'Race suits', note: 'Dear factory', customerRef: 'PO 77', requestedDate: '2027-02-10', shipToAddressId: 'address-2' }
    expect(waitedForDraft({ ...headerDraftOf(null), subject: 'Team' }, theirs, 'opened')).toEqual({})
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
    expect(drawn.lines).toBe(given.lines) // session 2 PR 2: the grid's rows do not wait (a row typed just now went blank until Tab came up)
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

  it('the mail part on top (picture · Subject · To · Wanted for · Your reference · Deliver to · message · Attach), the lines under it, nothing beside it', () => {
    const html = markup()
    const text = textOf(html)
    const order = ['Order picture', 'Subject', 'To', 'Wanted for', 'Your reference', 'Deliver to (the whole order)', 'Message to the factory', 'Attach']
    const places = order.map((words) => text.indexOf(words))
    expect(places.every((place) => place >= 0), JSON.stringify(places)).toBe(true)
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    expect(html).toContain('value="Race team kit for 2027"')
    expect(html).toContain('value="Seed Factory A"')
    expect(html.indexOf('fw-ot')).toBeLessThan(html.indexOf('fw-odw-lines'))
    expect(html).toContain('fw-lg') // THE grid, not the old table
    expect(html).not.toMatch(/fw-ol-table|fw-odw-side/)
    expect(text).not.toContain('For your customer') // waits for Your customers (built:false)
    expect(body({}, 'it')).toContain('Messaggio alla fabbrica')
    // owb-po-lm2e: "Drafts n" lives in the head; the body draws the list only once it is opened there.
    expect(text).not.toContain('Drafts 1')
    expect(textOf(render(createElement(DraftWindowBody, { model: windowModel(), actions, draftsShown: true })))).toContain('Gloves for the juniors')
  })

  it('Esc saves and closes; ⌘ / Ctrl + Enter sends (the field you are in is left first, so its words go with it)', () => {
    expect(windowKeyOf({ key: 'Escape', metaKey: false, ctrlKey: false, altKey: false }, { acts: true })).toBe('leave')
    expect(windowKeyOf({ key: 'Enter', metaKey: true, ctrlKey: false, altKey: false }, { acts: true, held: null })).toBe('act')
    expect(windowKeyOf({ key: 'Enter', metaKey: false, ctrlKey: true, altKey: false }, { acts: true, held: 'Ask Bianca Brand' })).toBeNull()
    const win = source('./view/DraftWindow.tsx')
    // owb-po-lm2d: made small, the shell closes and the bar stands for it (moved on purpose: the prototype's minimise).
    expect(win).toContain('open={model.open && !small}')
    expect(win).toContain('onClose={actions.onClose}')
    // owb-po-lm2 (S2's props #2132): near the whole screen, the mail tile, the way out "Save and close", the send icon on the act.
    // owr-s2-12 (walks 35 + 105; moved on purpose): the question's Cancel, "Save and close" while written, Close once sent; the Sent window lg (620 px).
    // Session 2 PR 2 (design 1; moved on purpose): "Make it small" is a button of the head with its words, "Delete draft" stands before "Save and close".
    expect(win).toContain("{...(editing ? { leave: t('window.saveClose'), ...(model.side.draft ? { before: askDelete } : {}) } : sent ? { leave: t('window.close') } : {})}")
    expect(win).toMatch(/className="fw-odw-small" onClick=\{makeSmall\}>\s*\{t\('window\.makeSmall'\)\}/)
    // Session 2 PR 2 (the lead's point 2): the grid leaves the screen then, so cells that are not saved are said first.
    expect(win).toContain('const makeSmall = () => void (actions.onLeaveLines?.() ?? Promise.resolve(true)).then((go) => (go ? setSmall(true) : undefined))')
    expect(win).toContain("size={sent ? 'lg' : 'full'}")
    expect(win).toContain('icon={sent ? Check : editing ? null : Mail}')
    expect(win).toContain("icon: <Send size={14} aria-hidden />")
    expect(win).toMatch(/words: model\.asks\?\.act \?\? t\('window\.send'\), icon: <Send size=\{14\} aria-hidden \/>, onAct: leaveFieldThen\(\(\) => actions\.onSend\?\.\(\)\)/)
    // the portal host: closing = everything typed goes to the server, then the orders page (owr-portal-fa H1, moved pin: after Send the
    // orders page with `?sent=<id>`, its green line — prototype app.js:148)
    const host = readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')
    expect(host).toContain('const after = sent ? `${frame.prefix}/orders?${SENT_TERM}=${encodeURIComponent(sent.requestId)}` : `${frame.prefix}/orders`')
    // Session 2 PR 2 (the lead's point 2): cells that are not saved are said first; then everything typed goes, as before.
    expect(host).toMatch(/if \(!\(await linesDoor\.settled\('close'\)\)\) return[^\n]*\n\s*await flush\(\)\.catch\(\(\) => undefined\)\n\s*router\.push\(after\)/)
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
    expect(html).toContain('<b>Until then</b> to change your order, press “Take it back” first. After that a change is an ask.')
    // A sent order is only read: the words name the way to change it, never "you can change everything".
    expect(text).not.toContain('change everything')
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

  it('a draft goes with one press and comes back with one: no question, the message has the Undo', () => {
    const win = source('./view/DraftWindow.tsx')
    expect(win).toContain('onClick={() => actions.onDelete?.()}')
    expect(win).not.toMatch(/deleteAsk|onAskCancel/)
    const host = readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')
    expect(host).toMatch(/holdDiscards\(api[\s\S]*doneWithUndo\([\s\S]*bringBack\(api/)
    expect(host).not.toContain('discardDraft')
  })

  it('the office draws its draft PAGE: the fields on top, THE lines grid under them, never a price without the right', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = page({ customer: 'Seed Racing' }, locale)
      expect(html).toContain('value="Seed Racing"')
      expect(html).toContain('fw-lg')
      expect(html.indexOf('fw-ot')).toBeLessThan(html.indexOf('fw-od-lines'))
      expect(html).not.toMatch(/fw-ol-table|€|EUR|Your price|Il vostro prezzo/)
    }
  })
  it('the office: the message and the attachments stand on top only while the customer wrote nothing (`letter`)', () => {
    const words = draftWordsFor(td('en'), 'en', 'office').t('window.message')
    expect(textOf(page({ letter: true }))).toContain(words)
    expect(textOf(page())).not.toContain(words)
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
    lines: { mode: 'draft', columns: [], styles: [], prices: null, removed: [], writeHeld: null, door: 'portal' },
    files: { files: [], logos: [], sheets: [], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Race team kit for 2027' },
    side: { lines: 3, draft: true, stillOpen: [{ id: 'row-x', label: 'Team gloves · row 3', what: 'Sizing · Colour · Pieces', rowId: 'x' }, { id: 'date', label: 'Requested delivery date', what: null, rowId: null }], openCount: 2 },
    sendHeld: null,
    busy: false,
    deleteHeld: null,
    writeHeld: null,
    banner: null,
    sent: null,
    end: null,
    ...over,
  })
  it('Still open: "Still open 2 ▾" in the foot lists what is open, the prototype\u2019s words; nothing open: not drawn', () => {
    const entries = model().side.stillOpen
    const drawn = (subjectNeeded: boolean, list = entries, count = 2) => textOf(render(createElement(StillOpen, { entries: list, openCount: count, subjectNeeded })))
    expect(drawn(false)).toContain('Still open 2')
    // Neither a subject nor a message: "A subject — one word is enough" comes first, and the count grows by one.
    expect(drawn(true)).toContain('Still open 3')
    expect(stillRowsOf(entries, true, td('en')).map((row) => row.label)).toEqual(['A subject — one word is enough', 'Team gloves · row 3', 'The date you want it'])
    expect(stillRowsOf(entries, false, td('it')).map((row) => row.label)).toEqual(['Team gloves · row 3', 'La data in cui lo volete'])
    expect(drawn(false, [], 0)).toBe('')
    for (const [key, words] of [['still.intro', 'Nothing here stops you. You can send now and fill the rest later.'], ['still.introSubject', 'Nothing here stops you, but a subject. You can send now and fill the rest later.']] as const) expect(td('en')(key)).toBe(words)
    expect(td('it')('still.intro')).toBe('Niente qui vi blocca. Potete inviare ora e completare il resto più tardi.')
    // A row takes you to its field: a line's cell in the grid, the Subject or the date on top.
    const win = source('./view/DraftWindow.tsx')
    expect(win).toContain('gridDoor.goTo(rowId, field ?? null)')
    expect(win).toContain("document.getElementById(id === 'subject' ? 'od-subject' : 'od-date')")
  })

  it('the head says "Saves when you type" (the grid\u2019s bar says "Saved hh:mm"); a field that was not saved says so; Make it small folds the window into a bar (title + saved line, open again, close)', () => {
    const win = source('./view/DraftWindow.tsx')
    expect(win).toContain("{model.saveFailed ? <span role=\"alert\">{model.saveFailed}</span> : <span className=\"fw-odw-types\">{t('save.notYet')}</span>}")
    expect(win).toContain('{done ? <Check size={12} aria-hidden /> : null}')
    // owr-s2-22 (moved pin): once sent "Your order 7" when the send's answer names the number, else "Your order".
    expect(win).toContain("subtitle={editing ? headLine : sent ? (model.sent?.yourNumber ?? t('window.yourOrder')) : undefined}")
    expect(win).toMatch(/\{model\.open && small \? \(\s*<div className="fw-odw-bar" role="dialog" aria-label=\{t\('window\.smallLabel'\)\}>/)
    expect(win).toMatch(/aria-label=\{t\('window\.openSmall'\)\} onClick=\{\(\) => setSmall\(false\)\}/)
    expect(win).toMatch(/aria-label=\{t\('window\.closeSmall'\)\}[^>]*onClick=\{actions\.onClose\}/)
    expect(readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')).toContain("savedDone: save.kind !== 'saving' && save.kind !== 'failed' && request !== null")
    for (const locale of ['en', 'it'] as const) for (const key of ['window.smallLabel', 'window.openSmall', 'window.closeSmall', 'window.makeSmall', 'window.savedTag']) expect(td(locale)(key), `${locale} ${key}`).not.toBe(key)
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

  it('"Drafts n" sits in the head and opens the list at the body\u2019s top', () => {
    const win = source('./view/DraftWindow.tsx')
    expect(win).toMatch(/<span className="fw-odw-headline">[\s\S]*?<Button size="sm" variant="quiet" className="fw-odw-draftsbtn" aria-expanded=\{draftsShown\}/)
    expect(win).toContain('draftsShown={draftsShown}')
    expect(td('en')('window.draftsTip')).toBe('Your other drafts')
    expect(td('it')('window.draftsTip')).toBe('Le vostre altre bozze')
  })

  it('the Picture is a dashed box (64 px, "Order picture" in it); once the order has one it fills the box', () => {
    const win = source('./view/DraftWindow.tsx')
    // owr-s2-12 (walk 106): the tile holds the order's picture (the design of the first line until a file is chosen).
    expect(win).toContain('<OrderPic picture={model.pictureRecord ?? null} words={model.title} />')
    const css = source('./order-draft.css')
    expect(css).toMatch(/\.fw-ot \.fw-ot-pictile\.nds-btn \{[^}]*width: 64px; height: 64px;[^}]*border: 1px dashed var\(--nds-border-strong\);/)
    expect(css).toContain('.nds-modal-f:has(> .fw-wsh-more .fw-odw-only) > .grow { display: none; }')
  })
  it('a phone: the foot holds "Add lines" and "Send" only; Still open and Delete draft stand at the body\u2019s end', () => {
    const css = source('./order-draft.css')
    expect(css).toContain('.nds-modal.fw-wsh:has(.fw-odw) > .nds-modal-f > :not(.fw-odw-addlines, :last-child) { display: none; }')
    expect(css).toContain('.fw-odw > .fw-odw-phoneend { display: flex;')
    const win = source('./view/DraftWindow.tsx')
    // Session 2 PR 2 (pin moved): what holds Send stands there too, first, in words.
    expect(win).toMatch(/phoneEnd=\{\s*<>\s*\{holds\}\s*\{stillOpen\}\s*\{model\.side\.draft \? askDelete : null\}/)
    expect(win).toMatch(/className="fw-odw-addlines" onClick=\{gridDoor\.addLines\}/)
  })

})

describe('owb-po3.4: Review and send', () => {
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027', requestedDate: null, stillOpen: { items: [], openCount: 2, confirmHeld: false } } })
  const one = reviewDraftOf(record, 'Race team kit for 2027')
  const review = (over: Partial<ReviewSendModel> = {}, locale: 'it' | 'en' = 'en') =>
    textOf(render(createElement(ReviewSendBody, { model: { open: true, drafts: [one], currency: 'EUR', note: '', noteDoor: true, held: null, busy: false, results: null, ...over }, actions: { onClose: () => undefined } }), locale))

  it('send one: its lines, its price (money only), the open points as WARNINGS — nothing stops it', () => {
    expect(reviewPointsOf(one).map((point) => [point.ok, point.key])).toEqual([[true, 'review.lines'], [false, 'review.noWanted'], [false, 'review.open']])
    // Nothing at all is not "a message"; it is said, and still no stop.
    expect(reviewPointsOf({ ...one, lines: 0, pieces: 0 })[0]).toEqual({ ok: false, key: 'review.noLines' })
    expect(reviewPointsOf({ ...one, lines: 0, pieces: 0, nothing: true })[0]).toEqual({ ok: false, key: 'review.nothingInIt' })
    const html = review()
    expect(html).toContain('No wanted date. You can give it later.')
    // One is said as one, in both languages; and the list of points has a look of its own (it had none).
    const single = { drafts: [{ ...one, lines: 1, pieces: 1 }] }
    expect(review(single)).toContain('1 line · 1 piece')
    expect(review(single, 'it')).toContain('1 riga · 1 pezzo')
    expect(review({ drafts: [{ ...one, lines: 1, pieces: 20 }] }, 'it')).toContain('1 riga · 20 pezzi')
    expect(readFileSync(new URL('./order-draft.css', import.meta.url), 'utf8')).toMatch(/\.fw-od-still \{[^}]*list-style: none;/)
    expect(html).toContain('2 details still open. They can come later.')
    expect(html).toContain('Nothing here stops you.')
    expect(html).toContain('A note to the factory (if you want)')
    expect(review({ drafts: [{ ...one, price: null }] })).not.toMatch(/€|Agreed|answers with its price/)
  })

  it('what does stop it is said before the press, each with its line; then "nothing stops you" is not said', () => {
    const [first] = record.request.lines
    const holds = { ...record.request, problems: [
      { code: 'STYLE_NOT_SOLD' as const, lineId: first!.id, size: null },
      { code: 'DATE_PAST' as const, lineId: null, size: null },
      { code: 'NO_SIZES' as const, lineId: first!.id, size: null },
    ] }
    const stopped = { drafts: [{ ...one, holds }] }
    expect(review(stopped)).toContain(`2 things stop the send`)
    expect(review(stopped)).toContain(`Line ${first!.seq}: ${first!.style.code} is no longer sold to you: remove the line.`)
    expect(review(stopped, 'it')).toContain(`Riga ${first!.seq}: ${first!.style.code} non è più in vendita per voi: togliete la riga.`)
    expect(review(stopped)).not.toContain('Nothing here stops you.')
    // A price that changed has its way out beside it, where the host gives one.
    const price = { drafts: [{ ...one, holds: { ...holds, problems: [{ code: 'PRICE_CHANGED' as const, lineId: first!.id, size: null }] } }] }
    const drawn = (actions: object) => render(createElement(ReviewSendBody, { model: { open: true, drafts: price.drafts, currency: 'EUR', note: '', noteDoor: false, held: null, busy: false, results: null }, actions: { onClose: () => undefined, ...actions } }), 'it')
    expect(drawn({ onTakePrices: () => undefined })).toContain('Prendete i prezzi di oggi')
    expect(drawn({})).not.toContain('<button')
    // On a sheet every other stop has the way to the order's own page.
    expect(render(createElement(ReviewSendBody, { model: { open: true, ...stopped, currency: 'EUR', note: '', noteDoor: false, held: null, busy: false, results: null }, actions: { onClose: () => undefined, onOpenDraft: () => undefined } }), 'it')).toContain("Aprite l&#x27;ordine")
    // Of many, those that nothing stops do go; of one there are no others.
    expect(review({ drafts: [...stopped.drafts, { ...one, id: 'r-2' }] }, 'it')).toContain('Gli ordini che niente ferma partono comunque.')
    expect(review(stopped, 'it')).not.toContain('Gli ordini che niente ferma')
    // Many were sent and this one stayed: why, with its line, not how many things.
    const results = { sent: 2, refused: [{ id: one.id, title: 'Race team kit', words: '1 problem holds the send: fix it first.' }, { id: 'r-9', title: 'Gloves', words: 'Un altro motivo.' }] }
    expect(review({ ...stopped, results }, 'it')).toContain(`: Riga ${first!.seq}: ${first!.style.code} non è più in vendita per voi: togliete la riga.`)
    expect(review({ ...stopped, results }, 'it')).toContain(': Un altro motivo.')
    expect(review({ ...stopped, results }, 'it')).not.toContain('problem holds')
    // Today's prices refused: said, though the price goes on stopping it; offline the button waits and says why.
    const no = new ApiError('conflict', 409, 'conflict', 'Marta l’ha appena cambiato.', null, [], null, 'Marta changed it a moment ago.')
    expect(review({ ...price, pricesRefused: no }, 'it')).toContain('Marta l’ha appena cambiato.')
    expect(review({ ...price, refused: no }, 'it')).not.toContain('Marta')
    expect(review({ ...price, pricesRefused: new ApiError('unavailable', 0, 'network', 'No answer.') }, 'it')).not.toContain('non parte due volte')
    expect(render(createElement(ReviewSendBody, { model: { open: true, ...price, currency: 'EUR', note: '', noteDoor: false, held: 'Nessuna connessione', busy: false, results: null }, actions: { onClose: () => undefined, onTakePrices: () => undefined } }), 'it')).toMatch(/aria-disabled="true"[^>]*aria-description="Nessuna connessione"/)
  })

  it('a no of the server is said as it is, in the reader’s language and with its line; only a lost answer is "press again"', () => {
    const [first] = record.request.lines
    const no = (kind: ApiErrorKind, issues: ApiIssue[], words?: { en: string; it: string }) => new ApiError(kind, 409, 'invalid_state', words?.it ?? 'Made-up: no.', null, issues, null, words?.en ?? 'Made-up: no.')
    const sold = { en: 'X is no longer sold to you: remove the line.', it: 'X non è più in vendita per voi: togliete la riga.' }
    const byLine = no('conflict', [{ path: `lines/${first!.id}`, message: sold.en, words: sold }, { path: 'request', message: 'Made-up.', words: { en: 'Made-up.', it: 'Inventato.' } }])
    expect(review({ refused: byLine }, 'it')).toContain(`Riga ${first!.seq}: ${sold.it}`)
    expect(review({ refused: byLine }, 'it')).toContain('Inventato.')
    expect(review({ refused: no('forbidden', [], { en: 'Not you.', it: 'Non voi.' }) }, 'it')).toContain('Non voi.')
    // English only, on an Italian page: the page's own words, and never "try again in a moment".
    expect(review({ refused: no('conflict', []) }, 'it')).toContain('Nel frattempo è cambiato qualcosa: è stato riletto.')
    expect(review({ refused: new ApiError('unavailable', 0, 'network', 'No answer.') }, 'it')).toContain('Premete di nuovo, non parte due volte.')
    expect(review({ refused: new Error('made-up') }, 'it')).toContain('Qualcosa non è andato da parte nostra')
    expect(review({ refused: null }, 'it')).toBe(review({}, 'it'))
    // The draft was read again and says the same itself: once is enough.
    const holds = { ...record.request, problems: [{ code: 'STYLE_NOT_SOLD' as const, lineId: first!.id, size: null }] }
    expect(review({ refused: byLine, drafts: [{ ...one, holds }] }, 'it')).not.toContain('Inventato.')
  })

  it('after a press that was not heard: it went (then it is no draft any more), or it stands as it is now, and what was typed stays once', () => {
    const now = (over: object) => ({ ...record, request: { ...record.request, version: 9, ...over } })
    expect(afterSend(one, 'Start with 44.', null, 'it')).toEqual({ gone: false, sent: false, draft: one, note: 'Start with 44.' })
    expect(afterSend(one, 'Start with 44.', now({ note: 'Hello.' }), 'it')).toMatchObject({ gone: false, draft: { version: 9, title: one.title }, note: 'Start with 44.' })
    expect(afterSend(one, 'Start with 44. ', now({ note: 'Hello.\n\nStart with 44.' }), 'it').note).toBe('')
    expect(afterSend(one, '', now({ status: 'SENT' }), 'it')).toMatchObject({ gone: true, sent: true })
    expect(afterSend(one, '', now({ status: 'WITHDRAWN' }), 'it')).toMatchObject({ gone: true, sent: false })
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

// N22 (owner round 2026-12-17, session 6): the brand's addresses are hidden from this reader.
describe('N22 — Deliver to while the addresses are hidden', () => {
  it('says by whom in each door\u2019s voice, picks nothing and offers no new address', () => {
    const model: OrderTopModel = { header: headerDraftOf(null), headerErrors: {}, today: TODAY, writeHeld: null, shipTo: [], shipToHidden: true }
    const top = (door: DraftDoor, over: Partial<OrderTopModel> = {}) => render(createElement(DraftDoorProvider, { door, children: createElement(OrderTop, { model: { ...model, ...over }, actions: { onAddAddress: () => undefined } }) }))
    expect(top('portal')).toContain('Hidden by your Admin')
    expect(top('office')).toContain('Hidden by the customer')
    expect(top('portal')).not.toContain('value="NEW"')
    expect(top('portal', { shipToHidden: false })).toContain('value="NEW"')
  })

  it('the draft\u2019s view carries the mark of the read, and leaves it out when the addresses are here', () => {
    expect(draftViewOf({ ...draftRecord(), addresses: [], addressesHidden: true }).addressesHidden).toBe(true)
    expect(draftViewOf(draftRecord())).not.toHaveProperty('addressesHidden')
  })
})
