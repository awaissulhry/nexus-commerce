import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { draftRecord, describedLine, kindsRecord } from '../../portal/customer/neworder/design-data'
import { COLUMNS, ROWS, designScreen } from './fixtures'
import { lineRowsOfDraft, modelChoiceOf, modelFields, modelGroupsOf, modelValueOf, nextLineFields, piecesTyped, priceHintOf, type LineRow } from './model'
import { cellEscape, cellFocus, cellLeave, cellOnModel, cellStart, cellType, heldHold, heldModel, heldRelease, heldStart } from './redraw'
import { OwnColumnsBody, type OwnColumnsWindowModel } from './own-columns/OwnColumnsWindow'
import { ownChipsOf } from './own-columns/OwnChips'
import { choicesOf, cleanOwnValue, newColumnProblem, OWN_COLUMNS_MAX, switchOff, toggledColumns } from './own-columns/rules'
import { COLUMN_MIN_REM, gridStyleOf, leastRemOf, lineSubOf, linesRoomOf, OrderLinesColumnsDoor, OrderLinesTable, stackRoomOf, type OrderLinesModel } from './view/OrderLinesTable'
import { ORDER_LINES_NS } from './words'

/**
 * owb-po3.2 + po3.3 — THE ONE LINES TABLE and "Columns of your own": a new line copies the model and the material of the line above;
 * copy, take out, put back; phone cards; the trap "type then click" (every editable cell TYPES first, then clicks or tabs, and the
 * click does its work); no price key without money; the own-column rules and refusals; chips 2 + "+ n"; every word in en AND it.
 */

const t = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale][ORDER_LINES_NS] ?? {})
const MONEY = /price|amount|net|currency|cost|margin/i
function keysOf(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) keysOf(item, out)
  else if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value)) {
      out.push(key)
      keysOf(inner, out)
    }
  return out
}
const model = (over: Partial<OrderLinesModel> = {}): OrderLinesModel => ({ ...designScreen.cases[0]!.model, ...over })
const ACTS = { onCopy: () => undefined, onTakeOut: () => undefined, onPutBack: () => undefined }
const table = (over: Partial<OrderLinesModel> = {}, locale: 'en' | 'it' = 'en', actions: object = ACTS) => render(createElement(OrderLinesTable, { model: model(over), actions }), locale)

describe('a new line, copy, take out, put back', () => {
  it('a new line takes the model and the material of the line above; the first line takes nothing (Choose the model…)', () => {
    const above = ROWS[0]!
    expect(nextLineFields(above)).toEqual({ styleId: 's-1', colourwayId: 'cw-black' })
    expect(nextLineFields(ROWS[1]!)).toEqual({ garmentType: 'JACKET' })
    expect(nextLineFields(undefined)).toBeNull()
    const choiceAbove: LineRow = { ...ROWS[2]!, model: { ...ROWS[2]!.model, kind: 'NEW', value: 'new:GLOVES', garmentType: 'GLOVES' }, material: { how: 'CHOICE', words: 'Kangaroo', value: 'Kangaroo', options: [{ value: 'Cowhide', words: 'Cowhide' }, { value: 'Kangaroo', words: 'Kangaroo' }], topic: 'Leather' } }
    expect(nextLineFields(choiceAbove)).toEqual({ garmentType: 'GLOVES', choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: 'Kangaroo' }] })
    expect(nextLineFields({ ...ROWS[2]!, model: { ...ROWS[2]!.model, value: '' } })).toBeNull()
    expect(textOf(table({ rows: [], pending: true, columns: [] }))).toContain('Choose the model…')
  })

  it('the model choices: Your designs · The factory’s range · A new design · As in my message; a pick writes only its own fields', () => {
    const groups = modelGroupsOf(model().styles, model().kinds)
    expect(groups.map((group) => group.kind)).toEqual(['OWN', 'RANGE', 'NEW', 'TEXT'])
    expect(modelChoiceOf(modelValueOf({ kind: 'STYLE', styleId: 'x' }))).toEqual({ kind: 'STYLE', styleId: 'x' })
    expect(modelChoiceOf('')).toBeNull()
    expect(modelFields({ kind: 'NEW', garmentType: 'JACKET' })).toEqual({ garmentType: 'JACKET', styleId: null, colourwayId: null })
    expect(modelFields({ kind: 'TEXT' })).toEqual({ styleId: null, colourwayId: null, garmentType: null })
  })

  it('every line has Copy and Take out in a draft; a line taken out says so with Put it back; a sent order has neither', () => {
    const html = table({ removed: [{ id: 'l-9', seq: 4, words: 'Track gloves', removedAt: '2026-11-28T09:00:00Z' }] })
    for (const seq of [1, 2, 3]) {
      expect(html).toContain(`aria-label="Copy line ${seq}"`)
      expect(html).toContain(`aria-label="Take line ${seq} out"`)
    }
    expect(textOf(html)).toContain('Line 4 is taken out: Track gloves. Put it back')
    // a host that gives no copy / put-back command (the office twin before it wires them) shows neither door
    const bare = table({ removed: [{ id: 'l-9', seq: 4, words: 'Track gloves', removedAt: '2026-11-28T09:00:00Z' }] }, 'en', { onTakeOut: () => undefined })
    expect(bare).not.toContain('Copy line 1')
    expect(textOf(bare)).not.toContain('Put it back')
    const sent = table({ mode: 'sent', removed: [{ id: 'l-9', seq: 4, words: 'Track gloves', removedAt: '2026-11-28T09:00:00Z' }] })
    expect(sent).not.toContain('Copy line 1')
    expect(textOf(sent)).not.toContain('Put it back')
    expect(textOf(sent)).toContain('Sent to the factory: take it back to change the lines.')
    expect(textOf(table({ mode: 'shipped' }))).toContain('It left the factory. A change now is a return.')
  })

  it('a draft’s rows by seq, catalogue and its own lines together; the model of a line in words with nothing chosen reads empty', () => {
    const record = kindsRecord({ custom: [describedLine({ seq: 2, description: null, quantity: 4, pieces: 4 })] })
    const rows = lineRowsOfDraft(record.request)
    expect(rows.map((row) => row.seq)).toEqual([...rows.map((row) => row.seq)].sort((a, b) => a - b))
    const own = rows.find((row) => row.seq === 2)!
    expect(own.model.value).toBe('')
    expect(own.pieces).toEqual({ count: 4, typed: true })
    // owb-po-lm2c (#2187): a draft line's small picture reaches the table's picture place (catalogue and custom lines alike).
    const pictured = kindsRecord({ custom: [describedLine({ seq: 2, picture: { small: { url: 'https://store.example/d2.webp', expiresAt: '2026-11-28T10:01:00Z' } } })] })
    expect(lineRowsOfDraft(pictured.request).find((row) => row.seq === 2)!.picture).toEqual({ url: 'https://store.example/d2.webp' })
    expect(lineRowsOfDraft(record.request).find((row) => row.seq === 1)!.picture).toBeNull()
  })
})

describe('the room and the money wall', () => {
  it('a phone (375 px) gets one card per line, no grid; the window\u2019s ~560 px lines column and wider rooms the grid', () => {
    expect(linesRoomOf(375)).toBe('narrow')
    // owb-po-lm2 (look match): the New order window's lines column (~560 px) keeps the TABLE, as the prototype draws it.
    expect(linesRoomOf(560)).toBe('wide')
    expect(linesRoomOf(0)).toBe('wide') // not measured yet
    const phone = table({ room: 'narrow' })
    expect(phone).toContain('fw-ol-cards')
    expect(phone).not.toContain('role="grid"')
    expect(phone.match(/class="fw-ol-card[ "]/g)?.length).toBe(3)
    expect(table()).toContain('role="grid"')
  })

  it('no money: no Your price column, no hint, and no price key in any row or the model', () => {
    const html = textOf(table({ prices: null }))
    expect(html).not.toContain('Your price')
    expect(html).not.toContain('agreed')
    expect(html).not.toContain('the factory answers')
    expect(html).not.toContain('no agreed price yet')
    expect(keysOf(ROWS).filter((key) => MONEY.test(key))).toEqual([])
    expect(keysOf(lineRowsOfDraft(draftRecord().request)).filter((key) => MONEY.test(key))).toEqual([])
    expect(keysOf(model({ prices: null })).filter((key) => MONEY.test(key))).toEqual(['prices'])
  })

  it('owb-po-lm2 (the order page): Factory price + Line total only when the host asks (price grain); the record layout\u2019s order; a line\u2019s picture', () => {
    const plain = textOf(table())
    expect(plain).not.toContain('Factory price')
    const record = table({ layout: 'record', prices: { ...model().prices!, factory: true }, rows: [{ ...ROWS[0]!, picture: { url: 'https://store.example/l-1.webp' } }] })
    const text = textOf(record)
    expect(text).toContain('Factory price')
    expect(text).toContain('Line total')
    expect(text).toContain('€ 45 agreed')
    expect(text).toContain('€ 135') // 45 × 3 pieces
    expect(text.indexOf('Sizes')).toBeLessThan(text.indexOf('Material'))
    expect(record).toContain('src="https://store.example/l-1.webp"')
    expect(textOf(table({ prices: null, layout: 'record' }))).not.toMatch(/Factory price|Line total|€/)
  })

  // owr-s2-12 (walks 106 + 112; prototype composeWin hint — moved on purpose: "the factory answers" in grey): "no agreed price yet" in a pill.
  it('with money: "agreed € 45" from today’s list price · "choose the material" · "no agreed price yet"', () => {
    const html = textOf(table())
    expect(html).toContain('Your price')
    expect(html).toContain('agreed € 45')
    expect(html).toContain('no agreed price yet')
    expect(html).not.toContain('the factory answers')
    expect(priceHintOf({ ...ROWS[0]!, material: { ...ROWS[0]!.material, value: '' } }, { list: null })).toEqual({ kind: 'MATERIAL' })
    expect(priceHintOf(ROWS[1]!, undefined)).toEqual({ kind: 'FACTORY' })
  })
})

describe('the trap "type then click": what you type is never lost', () => {
  it('type, then click Send: the model that comes back while the pointer is down WAITS; the click lands, then it is drawn', () => {
    let shown = heldStart({ pieces: '3' })
    let sent = 0
    let saved: string | null = null
    // 1. type in the Pieces cell
    let cell = cellType(cellFocus(cellStart('3')), '12')
    // 2. the pointer goes down on Send → the field is left (its save goes out) → the answer comes back DURING the press
    shown = heldHold(shown)
    const left = cellLeave(cell)
    cell = left.state
    saved = left.save
    shown = heldModel(shown, { pieces: '12' })
    expect(shown.shown).toEqual({ pieces: '3' }) // nothing moved under the pointer
    // 3. the click runs on what was pressed, then the pointer is up and the new model is drawn
    sent += 1
    shown = heldRelease(shown)
    expect(sent).toBe(1)
    expect(saved).toBe('12')
    expect(shown.shown).toEqual({ pieces: '12' })
    expect(cell.text).toBe('12')
  })

  it('type, then Tab: the next field keeps the keys typed in it while the first one’s answer comes back', () => {
    let first = cellType(cellFocus(cellStart('3')), '12')
    const left = cellLeave(first)
    first = left.state
    let next = cellType(cellFocus(cellStart('')), 'Rider 19')
    // the first field's save answers while the person types in the next one: the next field is NOT overwritten
    next = cellOnModel(next, '')
    first = cellOnModel(first, '12')
    expect(left.save).toBe('12')
    expect(next.text).toBe('Rider 19')
    expect(first.text).toBe('12')
    // Esc puts back what was there when the person came in; leaving with nothing changed saves nothing
    expect(cellLeave(cellEscape(next)).save).toBeNull()
  })

  it('a refused value says what to type and the value from before comes back (pieces, own number)', () => {
    expect(piecesTyped('2.5')).toEqual({ problem: 'pieces.refused' })
    expect(piecesTyped('')).toEqual({ count: null })
    expect(piecesTyped('12')).toEqual({ count: 12 })
    expect(cleanOwnValue({ kind: 'NUMBER', choices: [] }, 'ten')).toEqual({ problem: 'own.refused.number' })
    expect(cleanOwnValue({ kind: 'NUMBER', choices: [] }, '1,5')).toEqual({ value: 1.5 })
  })
})

describe('columns of your own', () => {
  const open = (name: string, over: Partial<(typeof COLUMNS)[number]> = {}) => ({ id: name, name, kind: 'TEXT' as const, choices: [], closed: false, version: 1, ...over })

  it('the rules, in words: a name · ≤ 40 · a fixed column’s name (EN + IT) · the same name twice (case-free) · a choice needs two', () => {
    expect(newColumnProblem({ name: ' ', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.name')
    expect(newColumnProblem({ name: 'x'.repeat(41), kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.long')
    expect(newColumnProblem({ name: 'Material', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.fixed')
    expect(newColumnProblem({ name: 'Taglie', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.fixed')
    expect(newColumnProblem({ name: 'sizing', kind: 'TEXT', choices: '' }, COLUMNS)).toBe('own.refused.twice')
    expect(newColumnProblem({ name: 'sizing', kind: 'TEXT', choices: '' }, [open('Sizing', { closed: true })])).toBeNull()
    expect(newColumnProblem({ name: 'Team', kind: 'CHOICE', choices: 'Home, home' }, COLUMNS)).toBe('own.refused.choices')
    expect(choicesOf('Home, Away, home, , Third')).toEqual(['Home', 'Away', 'Third'])
  })

  it('at most 8 on one order; a column with a value asks before it goes off; the others go at once', () => {
    const eight = Array.from({ length: OWN_COLUMNS_MAX }, (_, index) => `c${index}`)
    expect(toggledColumns(eight, 'c9')).toBeNull()
    expect(toggledColumns(eight, 'c3')).toHaveLength(7)
    expect(switchOff('c-comment', { 'l-1': { 'c-comment': { value: 'Lower collar' } } })).toBe('ask')
    expect(switchOff('c-comment', { 'l-1': { 'c-comment': { value: null } } })).toBe('go')
  })

  it('chips: two, then "+ n" with the rest in the tip; a Yes reads the column’s name; a text its name; the same fact once', () => {
    const tr = t('en')
    const { chips, more } = ownChipsOf(COLUMNS, [ROWS[0]!.own, ROWS[0]!.own], tr, 'en')
    expect(chips.map((chip) => chip.words)).toEqual(['Made to measure', 'Remake'])
    expect(more).toEqual({ count: 1, tip: 'Comment: Rider 19 wants the collar 1 cm lower.' })
    expect(ownChipsOf(COLUMNS, [{ 'c-remake': false }], tr, 'en').chips).toEqual([])
  })

  it('the window: your columns on or off, the quick ones, a new one with its kinds; the office reads the customer’s words', () => {
    const win: OwnColumnsWindowModel = { open: true, door: 'portal', columns: COLUMNS, used: ['c-sizing'], values: {}, busy: false, refused: null, writeHeld: null }
    const html = textOf(render(createElement(OwnColumnsBody, { model: win, actions: { onClose: () => undefined } })))
    expect(html).toContain('Your columns — switch one on for this order')
    expect(html).toContain('Name on the piece')
    expect(html).not.toMatch(/Often used.*\bSizing\b.*A new column/) // a quick one the customer already has is not offered again
    for (const kind of ['Text', 'Yes / No', 'Choice', 'Number', 'Date']) expect(html).toContain(kind)
    const office = textOf(render(createElement(OwnColumnsBody, { model: { ...win, door: 'office' }, actions: { onClose: () => undefined } }), 'it'))
    expect(office).toContain('Le colonne del cliente — attivane una per questo ordine')
  })

  it('every word in en AND it, with the same placeholders; the design cases draw in both languages with no key left', () => {
    const flat = (value: unknown, prefix = ''): Record<string, string> =>
      Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) => (typeof inner === 'string' ? [[`${prefix}${key}`, inner]] : Object.entries(flat(inner, `${prefix}${key}.`)))))
    const en = flat(CATALOGUE.en[ORDER_LINES_NS])
    const it = flat(CATALOGUE.it[ORDER_LINES_NS])
    expect(Object.keys(it).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en)) expect((it[key]!.match(/\{\w+\}/g) ?? []).sort()).toEqual((en[key]!.match(/\{\w+\}/g) ?? []).sort())
    for (const locale of ['en', 'it'] as const)
      for (const item of designScreen.cases) expect(textOf(render(createElement(OrderLinesTable, { model: item.model }), locale))).not.toMatch(/\b(col|own|model|mode|price|sizes|material|pieces|removed|columns)\.[a-zA-Z]/)
  })
})

// ── owb-po-lm2d (look S1 row 3 items 1 and 6): the columns' door a host may draw in its own head; the Material select whole ─────────
describe('owb-po-lm2d — the own columns\u2019 door for a host\u2019s head, and each column\u2019s least width', () => {
  it('columnsDoor="host": the table keeps no door in its foot; OrderLinesColumnsDoor draws it ("Columns · n…" / "Add a column…")', () => {
    const own = model().columns.length
    expect(textOf(table())).toContain(own > 0 ? `Columns · ${own}…` : 'Add a column…')
    const hosted = render(createElement(OrderLinesTable, { model: model(), actions: ACTS, columnsDoor: 'host' }))
    expect(textOf(hosted)).not.toMatch(/Columns · \d+…|Add a column…/)
    expect(textOf(render(createElement(OrderLinesColumnsDoor, { model: model({ columns: [] }), actions: ACTS })))).toBe('Add a column…')
    expect(textOf(render(createElement(OrderLinesColumnsDoor, { model: model(), actions: ACTS })))).toBe(own > 0 ? `Columns · ${own}…` : 'Add a column…')
    // No door on a record without one, nor once shipped.
    expect(render(createElement(OrderLinesColumnsDoor, { model: model({ columnsDoor: false }), actions: ACTS }))).toBe('')
    expect(render(createElement(OrderLinesColumnsDoor, { model: model({ mode: 'shipped' }), actions: ACTS }))).toBe('')
  })

  it('the Material column is wide enough for "Not decided yet" (10.5 rem); the model 11 rem with 2 shares; the rest 7.5 rem', () => {
    expect(COLUMN_MIN_REM).toEqual({ model: 11, material: 10.5, other: 7.5 })
    const style = gridStyleOf([{ min: 11 }, { min: 10.5 }, { min: 7.5 }, { min: 7.5 }]) as Record<string, string>
    expect(style['--fw-ol-template']).toBe('2.75rem minmax(11rem, 2fr) minmax(10.5rem, 1fr) minmax(7.5rem, 1fr) minmax(7.5rem, 1fr) 5rem')
    expect(style['--fw-ol-least']).toBe('44.25rem')
    expect(table()).toContain('--fw-ol-template:2.75rem minmax(11rem, 2fr) minmax(10.5rem, 1fr)')
  })
})
// ── end owb-po-lm2d

// ── owb-po-lm2e (look S1 row 3, final round; prototype `composeWin`: a field in every row) ───────────────────────────────────────────
describe('owb-po-lm2e — in a draft every row shows its Sizes and Pieces as fields', () => {
  it('the Sizes door looks like a field ("Can come later" when empty); counted pieces sit in a read-only field that says why', () => {
    const drawn = table()
    expect(drawn).toContain('class="fw-ol-cell is-field"')
    expect(drawn).toMatch(/<span class="fw-ol-fieldbox" title="Counted from the sizes or the people: change them there\.">/)
    // The door is still the line's sizes window (its class unchanged: the office reader's test opens it).
    expect(drawn).toMatch(/<div role="gridcell" class="fw-ol-cell is-field"[^>]*><button type="button" class="fw-ol-cellbtn" aria-haspopup="dialog"/)
    // Read modes keep plain words.
    const sent = table({ mode: 'sent' })
    expect(sent).not.toContain('is-field')
    expect(sent).not.toContain('fw-ol-fieldbox')
    expect(table({}, 'it')).toContain('title="Contati dalle taglie o dalle persone: cambiatele lì."')
    expect(render(createElement(OrderLinesTable, { model: model({ door: 'office' }), actions: ACTS }), 'it')).toContain('title="Contati dalle taglie o dalle persone: cambiale lì."')
  })
})
// ── end owb-po-lm2e

// ── owb-po-lm2f (web B's ask; prototype `rec.js linesTab`): the line cell — the name at body size, a small grey line under it ──────────
describe('owb-po-lm2f — the line cell: the name at body size and "n pieces · made to measure" under it', () => {
  const en = { t: t('en'), count: (n: number) => String(n) }
  it('the small line says the pieces, and "made to measure" for such a line; nothing when there is nothing to say', () => {
    expect(lineSubOf({ pieces: { count: 4, typed: false }, sizes: { mode: 'SIZES', run: '1 × 50', people: 0 } }, en)).toBe('4 pieces')
    expect(lineSubOf({ pieces: { count: 1, typed: false }, sizes: { mode: 'MTM', run: null, people: 1 } }, en)).toBe('1 piece · made to measure')
    expect(lineSubOf({ pieces: { count: null, typed: true }, sizes: { mode: 'MTM', run: null, people: 0 } }, en)).toBe('made to measure')
    expect(lineSubOf({ pieces: { count: null, typed: true }, sizes: { mode: 'NONE', run: null, people: 0 } }, en)).toBeNull()
    expect(lineSubOf({ pieces: { count: 2, typed: false }, sizes: { mode: 'MTM', run: null, people: 2 } }, { t: t('it'), count: (n: number) => String(n) })).toBe('2 pezzi · su misura')
  })
  it('the order page (record, read) and a fixed line in the New order window draw it: name + small line; CSS keeps the name at body size', () => {
    const record = table({ layout: 'record', mode: 'confirmed' })
    expect(record).toContain('<span class="fw-ol-name"><span class="fw-ol-strong">Alpha race suit</span><span class="fw-ol-sub">3 pieces</span></span>')
    const fixed = table({ rows: [{ ...ROWS[0]!, model: { ...ROWS[0]!.model, fixed: true } }] })
    expect(fixed).toContain('<span class="fw-ol-name"><span class="fw-ol-strong">Alpha race suit</span><span class="fw-ol-sub">3 pieces</span></span>')
    const css = readFileSync(new URL('./order-lines.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-ol-name > .fw-ol-strong { font-size: var(--nds-font-size-base); line-height: 1.3; }')
    expect(css).toContain('.fw-ol-sub { font-size: var(--nds-font-size-sm); color: var(--nds-text-muted); }')
  })
})
// ── end owb-po-lm2f

// ── owr-s2-17 (S1's look round 09:4x: the order page's Lines cut at the right at a 974 px page; prototype rec.js linesTab
// "THE TABLE FOLLOWS ITS ROOM", data-stackw = the columns' least widths) ──────────────────────────────────────────────────────────
describe('owr-s2-17 — the order page’s table follows its room: one card a line below its columns’ least widths, never cut', () => {
  it('`stack: least` — cards below the least width (and always under 520 px), the grid from it; 0 = not measured: the grid', () => {
    // the order page's columns: Line 11 · Sizes 7.5 · Pieces 7.5 · Material 10.5 · Factory price 7.5 · Line total 7.5 · Your price 7.5
    const least = leastRemOf([{ min: 11 }, { min: 7.5 }, { min: 7.5 }, { min: 10.5 }, { min: 7.5 }, { min: 7.5 }, { min: 7.5 }])
    expect(least).toBe(66.75)
    expect(gridStyleOf([{ min: 11 }, { min: 7.5 }])).toMatchObject({ '--fw-ol-least': `${leastRemOf([{ min: 11 }, { min: 7.5 }])}rem` })
    expect(stackRoomOf(800, least)).toBe('narrow') // a 974 px page beside the rail: the card is ~800 px — cards, nothing cut
    expect(stackRoomOf(least * 16, least)).toBe('wide')
    expect(stackRoomOf(1400, least)).toBe('wide')
    expect(stackRoomOf(400, 20)).toBe('narrow') // a phone always cards
    expect(stackRoomOf(0, least)).toBe('wide')
    // without `stack` (the New order window) the ~560 px column keeps its table, as before
    expect(linesRoomOf(800)).toBe('wide')
  })

  it('the order page (layout record) has no "N pieces in all" foot — the card head says its pieces (M-49 / M-109)', () => {
    const html = table({ layout: 'record', room: 'wide' })
    expect(html).not.toContain('fw-ol-total')
    expect(html).not.toMatch(/pieces in all/)
  })

  it('the portal Lines tab and the request page ask for `stack: least`', () => {
    const lines = readFileSync(new URL('../../portal/customer/orders/view/LinesTab.tsx', import.meta.url), 'utf8')
    const request = readFileSync(new URL('../../portal/customer/orders/request-lines.ts', import.meta.url), 'utf8')
    expect(lines).toContain("stack: 'least'")
    expect(request).toContain("stack: 'least'")
  })
})

// ── owr-s2-19 (steps 2 + 3): the ONE table's two opt-in parts for the portal order page — the line's picture opens its design file big
// (`opensBig` + `onOpenBig`) and the line's notes (`note`: the icon, the row under the line). A host that gives neither draws as before.
describe('owr-s2-19 — "Open big" on a line’s picture and the line’s notes (prototype rec.js:370, 375-376)', () => {
  const rows = (over: Partial<LineRow>[]): LineRow[] => ROWS.slice(0, over.length).map((row, index) => ({ ...row, ...over[index] }))

  it('opensBig + the host’s onOpenBig: the picture is a button "Open the mockup of line N"; without either: the picture as before', () => {
    const big = table({ layout: 'record', room: 'wide', rows: rows([{ opensBig: true }, {}]) }, 'en', { onOpenBig: () => undefined })
    expect(big).toContain('<button type="button" class="fw-ol-pic is-big" aria-label="Open the mockup of line 1" title="Open the mockup of line 1">')
    expect(big).not.toContain('Open the mockup of line 2')
    expect(table({ layout: 'record', room: 'wide', rows: rows([{ opensBig: true }]) }, 'en', {})).not.toContain('fw-ol-pic is-big')
    expect(table({ layout: 'record', room: 'wide', rows: rows([{}]) }, 'en', { onOpenBig: () => undefined })).not.toContain('fw-ol-pic is-big')
    // a phone card too
    expect(table({ layout: 'record', room: 'narrow', rows: rows([{ opensBig: true }]) }, 'en', { onOpenBig: () => undefined })).toContain('class="fw-ol-pic is-big"')
  })

  it('a line with a note: the notes icon first of its buttons ("Hide the notes of this line", open), the row under it with the eye and the note', () => {
    const html = table({ layout: 'record', mode: 'confirmed', room: 'wide', rows: rows([{ note: 'Logo on the left sleeve, as the sample.' }]) }, 'en', {})
    expect(html).toContain('aria-label="Hide the notes of this line"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain(`aria-controls="line-notes-l-1"`)
    expect(html).toContain('id="line-notes-l-1" class="fw-ol-notes"')
    expect(textOf(html)).toContain('On the order — the factory sees it Logo on the left sleeve, as the sample.')
    expect(html).toMatch(/class="fw-ol-notes-h"><svg[^>]*lucide-eye/)
    expect(html).toMatch(/class="fw-ol-acts"[^>]*><button[^>]*aria-label="Hide the notes of this line"/) // first of the row's buttons
  })

  it('a line with no note yet: the icon "Notes of this line" (closed); no row until pressed; absent `note`: no icon at all', () => {
    const none = table({ layout: 'record', mode: 'confirmed', room: 'wide', rows: rows([{ note: null }]) }, 'en', {})
    expect(none).toContain('aria-label="Notes of this line"')
    expect(none).toContain('aria-expanded="false"')
    expect(none).not.toContain('class="fw-ol-notes"')
    const absent = table({ layout: 'record', mode: 'confirmed', room: 'wide', rows: rows([{}]) }, 'en', {})
    expect(absent).not.toContain('Notes of this line')
    expect(absent).not.toContain('fw-ol-notes')
    // the New order window and the office pass no note: as before
    expect(table()).not.toContain('Notes of this line')
  })

  it('the toggle keeps a state per line (open at first when it holds a note); the empty row says "—"; the card spans its row', () => {
    const view = readFileSync(new URL('./view/OrderLinesTable.tsx', import.meta.url), 'utf8')
    expect(view).toContain('open: (row) => notesShown[row.id] ?? Boolean(row.note),')
    expect(view).toContain('toggle: (rowId, open) => setNotesShown((current) => ({ ...current, [rowId]: !open })),')
    expect(view).toContain('{row.note ? <p className="fw-ol-note">{row.note}</p> : <p className="fw-ol-note fw-ol-quiet">—</p>}')
    const css = readFileSync(new URL('./order-lines.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-ol-notes { grid-column: 2 / -1;')
    expect(css).toContain('.fw-ol-card .fw-ol-notes { grid-column: 1 / -1; padding: 0; }')
    const block = css.slice(css.indexOf('/* owr-s2-19'))
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgb\(/)
  })

  it('the notes in a phone card: the icon and the row inside the card', () => {
    const html = table({ layout: 'record', mode: 'confirmed', room: 'narrow', rows: rows([{ note: 'Two more in 50.' }]) }, 'en', {})
    expect(html).toContain('aria-label="Hide the notes of this line"')
    expect(html).toMatch(/<li class="fw-ol-card"[^>]*>(?:(?!<\/li>).)*class="fw-ol-notes"(?:(?!<\/li>).)*Two more in 50\./s)
  })

  it('every word in en AND it (the portal’s register), no "⋯"', () => {
    for (const key of ['openBig', 'notes.show', 'notes.hide', 'notes.onOrder']) {
      for (const locale of ['en', 'it'] as const) {
        const words = CATALOGUE[locale][ORDER_LINES_NS]?.[key]
        expect(words, `${locale} ${key}`).toBeTruthy()
        expect(words).not.toContain('⋯')
      }
    }
    expect(t('en')('notes.onOrder')).toBe('On the order — the factory sees it')
    expect(t('it')('notes.hide')).toBe('Nascondete le note di questa riga')
    expect(t('it')('openBig', { seq: 2 })).toBe('Aprite il mockup della riga 2')
  })
})
