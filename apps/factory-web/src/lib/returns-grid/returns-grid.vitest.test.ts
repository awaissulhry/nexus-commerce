import { readFileSync } from 'node:fs'
import { createElement, Fragment, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import type { RowVerb } from '@nexus/ui/grid'
import type { MenuItemDef } from '@nexus/ui/components'
import { AMOUNT_REFUSAL_WORDS } from '@nexus/factory-domain/sales/returns/amounts'
import { rowHeld, rowWishWords } from '@nexus/factory-domain/sales/portal-returns/rules'
import type { Locale } from '../i18n/locales'
import { CATALOGUE } from '../i18n/messages'
import { everyCase, leftKeys, render, textOf } from '../record-thread/parts/testing'
import { HELD_WORDS, OFFICE_READ, PORTAL_NO_PRICE_READ, PORTAL_READ, REASONS, designScreen, localActs } from './fixtures'
import {
  AMOUNT_MAX,
  WISHES,
  amountDraft,
  amountTyped,
  bandsOf,
  movedPhoto,
  rowsOf,
  sameOf,
  sameOfRows,
  sumOf,
  takeOf,
  type AmountStep,
  type ColumnId,
  type Door,
  type ReturnsActs,
  type RowMoney,
  type SheetCase,
  type SheetLine,
  type SheetRead,
  type SheetRow,
} from './model'
import { HistoryList, ownTake, whyHeld } from './view/AmountsWindow'
import { ReturnsCards } from './view/ReturnsCards'
import { AmountValue, CaseCell, SameValue, ValueCell, actColumnOf, caseNameOf, cellSaysOf, columnChangesOf, columnChoicesOf, mayType, preferencesOf, rowItemsOf, cellSays, draftOf, draftSeen, draftWords, reasonSays, typedOf, wishWordsOf, type CellContext, type RowHands } from './view/ReturnsGridCells'
import { ReturnsGridView, TakenOutList, momentWords, portalRoomOf, roomOf, type ReturnsGridViewProps } from './view/ReturnsGridView'
import { returnsWordsFor } from './words'

/** s4 (N28) — the returns sheet's view, both doors and both languages, on the made-up cases of ./fixtures.ts: no network, no browser. */

const DOORS: readonly Door[] = ['portal', 'office']
const readerOf = (door: Door) => (door === 'portal' ? ('outside' as const) : ('office' as const))
const words = (door: Door, locale: Locale = 'en') => returnsWordsFor(locale, readerOf(door))
const ctx = (door: Door, over: Partial<CellContext> = {}, locale: Locale = 'en'): CellContext => ({ door, locale, t: words(door, locale), shut: new Set(), totals: { cases: [], selected: false }, onToggle: () => undefined, onAmounts: () => undefined, ...over })
const cell = (context: CellContext, row: SheetRow, column: ColumnId) => render(createElement(ValueCell, { data: row, context, sheetColumn: column } as unknown as Parameters<typeof ValueCell>[0]), context.locale)
const same = (money: RowMoney | null, door: Door, locale: Locale = 'en') => textOf(render(createElement(SameValue, { same: sameOf(money), ctx: ctx(door, {}, locale) }), locale))
const row = (read: SheetRead, lineId: string): Extract<SheetRow, { kind: 'C' }> => {
  const found = rowsOf(read.cases, new Set()).find((entry) => entry.kind === 'C' && entry.line.id === lineId)
  if (found?.kind !== 'C') throw new Error(lineId)
  return found
}
const caseRow = (read: SheetRead, id: string): SheetRow => rowsOf(read.cases, new Set()).find((entry) => entry.kind === 'P' && entry.item.id === id)!
const money = (brand: number | null, factory: number | null, over: Partial<RowMoney> = {}): RowMoney => ({
  currency: 'EUR',
  lineValue: null,
  brand,
  factory,
  match: brand === null || factory === null ? 'NONE' : brand === factory ? 'EQUAL' : 'NOT_EQUAL',
  diff: brand === null || factory === null ? null : factory - brand,
  agreed: null,
  aboveValue: false,
  ...over,
})
const withMoney = (line: SheetLine, value: RowMoney | null): SheetLine => ({ ...line, money: value })
const hands = (door: Door, over: Partial<RowHands> = {}): RowHands => ({ door, locale: 'en', t: words(door), onTake: () => undefined, onAmounts: () => undefined, onTakeOut: () => undefined, onPutBack: () => undefined, onNote: () => undefined, onPhotos: () => undefined, ...over })
const NO_ACTS: ReturnsActs = localActs(
  () => PORTAL_READ,
  () => undefined,
)
const page = (read: SheetRead | null, over: Partial<ReturnsGridViewProps> = {}): ReactNode =>
  createElement(ReturnsGridView, { door: read?.door ?? 'portal', read, loading: false, error: null, tab: read?.tab ?? 'OPEN', onTab: () => undefined, q: '', onQ: () => undefined, acts: NO_ACTS, ...over })
const cards = (read: SheetRead, locale: Locale = 'en') => render(createElement(ReturnsCards, { cases: read.cases, door: read.door, t: words(read.door, locale), locale, hands: { ...hands(read.door), locale, t: words(read.door, locale) }, onEdit: () => undefined }), locale)
/** An amount anywhere: a euro sign or a number with two decimals. */
const AMOUNT = /€|\d[.,]\d{2}(?!\d)/

describe('s4 N28 — the money wall: without the price right no amount is drawn anywhere', () => {
  it('no money band, no "Amounts differ" tab, no chip, one sentence why, both languages', () => {
    expect(bandsOf('portal', false).map((band) => band.id)).not.toContain('money')
    expect(bandsOf('office', false).map((band) => band.id)).not.toContain('money')
    for (const locale of ['en', 'it'] as const) {
      const text = textOf(render(page(PORTAL_NO_PRICE_READ), locale))
      expect(text).not.toMatch(AMOUNT)
      expect(text).not.toContain(words('portal', locale)('tabs.NOT_EQUAL'))
      expect(text).toContain(words('portal', locale)('noPrice.lead'))
    }
    // the same page with the right does say it (the test would see an amount)
    const priced = textOf(render(page(PORTAL_READ)))
    expect(priced).toContain('Amounts differ')
    expect(priced).toContain('Amounts: 1 differs')
    expect(priced).not.toContain('No amounts on this page.')
  })

  it('no cell, card, menu or tip of a row without money holds an amount or a dash in its place', () => {
    for (const entry of rowsOf(PORTAL_NO_PRICE_READ.cases, new Set())) {
      if (entry.kind !== 'C') continue
      for (const column of ['brand', 'same', 'factory'] as const) {
        expect(cell(ctx('portal'), entry, column)).toBe('')
        expect(cellSaysOf(ctx('portal'), column, entry)).toBeNull()
        expect(mayType('portal', column, entry)).toBe(false)
      }
      expect(rowItemsOf(hands('portal'), entry).map((item) => item.id)).not.toContain('see')
      expect(takeOf('portal', entry.line)).toBeNull()
    }
    expect(textOf(cards(PORTAL_NO_PRICE_READ))).not.toMatch(AMOUNT)
    expect(textOf(cards(PORTAL_NO_PRICE_READ))).not.toContain('amount')
    expect(textOf(cards(PORTAL_READ))).toMatch(AMOUNT)
  })
})

describe('s4 N28 — Same? in session 2’s words, on both doors', () => {
  const cases: ReadonlyArray<readonly [RowMoney | null, string, string]> = [
    [money(48_000, 48_000), 'same', 'uguale'],
    [money(48_000, 44_000), '≠ −40.00', '≠ −40,00'],
    [money(10_000, 11_500), '≠ +15.00', '≠ +15,00'],
    [money(15_000, 15_000, { match: 'AGREED', agreed: 15_000 }), 'agreed', 'concordato'],
    [money(null, 9_000), '— no brand amount', '— nessun importo del marchio'],
    [money(9_000, null), '— no factory amount', '— nessun importo della fabbrica'],
    [money(null, null), '—', '—'],
  ]
  it('every state, the same on both doors, the ✓ before "same" and "agreed"', () => {
    for (const door of DOORS) {
      for (const [value, en, it_] of cases) {
        expect(same(value, door)).toBe(en)
        expect(same(value, door, 'it')).toBe(it_)
      }
      for (const value of [cases[0]![0], cases[3]![0]]) expect(render(createElement(SameValue, { same: sameOf(value), ctx: ctx(door) }))).toContain('lucide-check')
    }
  })

  it('the ≠ and the agreed pill of a row are buttons that open the two amounts; "same" is not', () => {
    expect(cell(ctx('portal'), row(PORTAL_READ, 'l1'), 'same')).toMatch(/<button[^>]*aria-label="The amounts differ by −40\.00: see the two amounts"/)
    expect(cell(ctx('portal'), row(PORTAL_READ, 'm1'), 'same')).toMatch(/<button[^>]*aria-label="Agreed: see the amounts, or take it back"/)
    expect(cell(ctx('portal'), row(PORTAL_READ, 'l2'), 'same')).not.toContain('<button')
  })

  it('the totals count the pieces of the same rows as the money: a claim, shown only, is in neither', () => {
    const total: SheetRow = { key: 'totals', kind: 'T', item: null, line: null }
    const claims = PORTAL_READ.cases.filter((item) => item.readOnly)
    const returns = PORTAL_READ.cases.filter((item) => !item.readOnly)
    expect(claims.flatMap((item) => item.lines).length).toBeGreaterThan(0)
    const pieces = (cases: readonly SheetCase[]) => textOf(cell(ctx('portal', { totals: { cases, selected: false } }), total, 'pieces'))
    expect(pieces(PORTAL_READ.cases)).toBe(pieces(returns))
    expect(pieces(returns)).toBe('5')
    expect(pieces(claims)).toBe('')
  })

  it('the credit note is out and the factory named no amount: its sum stands there with its number, and nothing waits to be the same', () => {
    const credited = withMoney(row(PORTAL_READ, 'l1').line, money(48_000, null, { match: 'NONE', diff: null, credited: 44_000, creditNote: 'FT-MADE-UP-7' }))
    const html = render(createElement(AmountValue, { side: 'factory', line: credited, ctx: ctx('portal') }))
    expect(textOf(html)).toContain('440.00')
    expect(html).toContain('title="Credit note FT-MADE-UP-7"')
    expect(html).not.toContain('to follow')
    // What was asked stands beside what the note gives, on the row and in the totals.
    expect(sameOf(credited.money)).toEqual({ kind: 'differs', diff: -4_000, rows: 1, of: 1 })
    expect(sameOfRows([credited])).toEqual({ kind: 'differs', diff: -4_000, rows: 1, of: 1 })
    expect(sameOf({ ...credited.money!, credited: 48_000 })).toEqual({ kind: 'same' })
    expect(sameOf({ ...credited.money!, brand: null })).toEqual({ kind: 'none' })
    expect(sumOf([credited])).toEqual({ currency: 'EUR', brand: 48_000, factory: 44_000 })
    // It is no offer to take.
    expect(takeOf('portal', credited)).toBeNull()
    // The count above the sheet says the same as the row.
    const read = (lines: SheetLine[]): SheetRead => ({ ...PORTAL_READ, cases: [{ ...PORTAL_READ.cases[0]!, lines }] })
    const one = words('portal')('toolbar.differ', { count: 1 })
    expect(textOf(render(page(read([credited]))))).toContain(one)
    expect(textOf(render(page(read([withMoney(credited, { ...credited.money!, credited: 48_000 })]))))).not.toContain(one)
  })

  it('the factory named one amount and the note gives another: both are said; the same one is said once', () => {
    const named = (credited: number | null) => withMoney(row(PORTAL_READ, 'l1').line, money(48_000, 44_000, { credited, creditNote: credited === null ? null : 'FT-MADE-UP-7' }))
    const said = (credited: number | null, locale: Locale = 'en') => textOf(render(createElement(AmountValue, { side: 'factory', line: named(credited), ctx: ctx('portal', {}, locale) }), locale))
    expect(said(40_000)).toMatch(/440\.00.*Credit note: .*400\.00/)
    expect(said(40_000, 'it')).toMatch(/440,00.*Nota di credito: .*400,00/)
    for (const once of [said(44_000), said(null)]) expect(once).not.toContain('Credit note')
  })

  it('rows in two currencies are never added up: no sum, and "≠ 1 of 2" in place of a difference', () => {
    const first = withMoney(row(PORTAL_READ, 'l1').line, money(48_000, 44_000))
    const second = withMoney(first, money(10_000, 10_000, { currency: 'USD' }))
    expect(sumOf([first, second])).toBeNull()
    expect(sumOf([first, withMoney(first, money(null, 1_000))])).toEqual({ currency: 'EUR', brand: 48_000, factory: 45_000 })
    const item: SheetCase = { ...PORTAL_READ.cases[0]!, lines: [first, second] }
    const total: SheetRow = { key: 'totals', kind: 'T', item: null, line: null }
    const context = ctx('portal', { totals: { cases: [item], selected: false } })
    expect(textOf(cell(context, { key: item.key, kind: 'P', item, line: null }, 'same'))).toBe('≠ 1 of 2')
    expect(textOf(cell(context, { key: item.key, kind: 'P', item, line: null }, 'brand'))).toBe('—')
    expect(cell(context, total, 'brand')).toBe('')
    expect(textOf(cell(context, total, 'same'))).toBe('≠ 1 of 2')
  })
})

describe('s4 N28 — take the other side’s amount', () => {
  const free = row(PORTAL_READ, 'l1').line
  it('takeOf per state and door: only while the two differ or this side has none, never on a held amount', () => {
    const table: ReadonlyArray<readonly [RowMoney | null, number | null, number | null]> = [
      [null, null, null],
      [money(48_000, 44_000), 44_000, 48_000],
      [money(26_000, 26_000), null, null],
      [money(15_000, 15_000, { match: 'AGREED', agreed: 15_000 }), null, null],
      [money(null, 9_000), 9_000, null],
      [money(9_000, null), null, 9_000],
      [money(null, null), null, null],
    ]
    for (const [value, portal, office] of table) {
      expect(takeOf('portal', withMoney(free, value))).toBe(portal)
      expect(takeOf('office', withMoney(free, value))).toBe(office)
    }
    expect(takeOf('portal', { ...free, may: { ...free.may, amount: AMOUNT_REFUSAL_WORDS.DECIDED } })).toBeNull()
  })

  it('the office’s reason is 3 to 500 characters; only an amount this side took is taken back', () => {
    const t = words('office')
    expect(whyHeld('  ok ', t)).toBe('Say why: 3 characters or more.')
    expect(whyHeld('yes', t)).toBeNull()
    expect(whyHeld('x'.repeat(501), t)).not.toBeNull()
    const step = (over: Partial<AmountStep>): AmountStep => ({ id: '1', side: 'BRAND', person: null, amount: 1, currency: 'EUR', at: '2026-12-17T08:00:00Z', takesTheOther: true, inForce: true, withdrawnAt: null, withdrawnWords: null, note: null, ...over })
    expect(ownTake('portal', [step({})])?.id).toBe('1')
    expect(ownTake('office', [step({})])).toBeNull()
    expect(ownTake('portal', [step({ takesTheOther: false }), step({ inForce: false })])).toBeNull()
  })
})

describe('s4 N28 — typing in a cell', () => {
  const say = { door: 'portal' as const, locale: 'en' as const, t: words('portal') }
  const line = row(PORTAL_READ, 'l1').line

  it('amountTyped: a number, a comma, a sum, empty, below 0, words, too big; the draft reads back', () => {
    expect(amountTyped('480')).toEqual({ kind: 'value', minor: 48_000 })
    expect(amountTyped('=40+15')).toEqual({ kind: 'value', minor: 5_500 })
    expect(amountTyped('  ')).toEqual({ kind: 'empty' })
    expect(amountTyped('-5').kind).toBe('bad')
    expect(amountTyped('forty').kind).toBe('bad')
    expect(amountTyped('99999999').kind).toBe('big')
    expect(amountTyped('1.234,50')).toEqual({ kind: 'value', minor: 123_450 })
    expect(amountTyped('1.200').kind).toBe('unclear')
    expect(amountTyped(amountDraft(44_005))).toEqual({ kind: 'value', minor: 44_005 })
    expect(amountTyped(amountDraft(AMOUNT_MAX))).toEqual({ kind: 'value', minor: AMOUNT_MAX })
  })

  it('who types where: this door’s own amount, never the other side’s; item words on a free row only; nothing on a read-only group', () => {
    expect(mayType('portal', 'brand', row(PORTAL_READ, 'l1'))).toBe(true)
    expect(mayType('portal', 'factory', row(PORTAL_READ, 'l1'))).toBe(false)
    expect(mayType('office', 'factory', row(OFFICE_READ, 'l1'))).toBe(true)
    expect(mayType('office', 'brand', row(OFFICE_READ, 'l1'))).toBe(false)
    expect(mayType('portal', 'item', row(PORTAL_READ, 'l1'))).toBe(false)
    expect(mayType('portal', 'item', row(PORTAL_READ, 'l3'))).toBe(true)
    expect(mayType('portal', 'pieces', caseRow(PORTAL_READ, 'c7'))).toBe(false)
    const claim = PORTAL_READ.cases.find((item) => item.readOnly)!
    for (const column of ['item', 'pieces', 'reason', 'wish', 'brand'] as const) expect(mayType('portal', column, { key: 'k', kind: 'C', item: claim, line: claim.lines[0]! })).toBe(false)
  })

  it('one write per cell: what it means, what is no change, and the refusals in words', () => {
    expect(typedOf('pieces', line, '3', [], say)).toEqual({ kind: 'change', change: { pieces: 3 } })
    expect(typedOf('pieces', line, '1', [], say)).toEqual({ kind: 'none' })
    expect(typedOf('pieces', line, '0', [], say)).toEqual({ kind: 'refused', words: 'Type a whole number, 1 or more.' })
    expect(typedOf('wish', line, 'CREDIT', [], say)).toEqual({ kind: 'change', change: { wish: 'CREDIT' } })
    expect(typedOf('wish', line, '', [], say)).toEqual({ kind: 'change', change: { wish: null } })
    expect(typedOf('reason', line, 'WRONG_SIZE', REASONS, say)).toEqual({ kind: 'change', change: { reason: { code: 'WRONG_SIZE', note: null } } })
    expect(typedOf('reason', line, 'OTHER', REASONS, say)).toMatchObject({ kind: 'note', reason: { code: 'OTHER' } }) // asks "say what is wrong" first
    expect(typedOf('words', row(PORTAL_READ, 'l3').line, ' ', [], say).kind).toBe('refused')
    expect(typedOf('words', row(PORTAL_READ, 'l3').line, 'Zip pull lost', [], say)).toEqual({ kind: 'change', change: { words: 'Zip pull lost' } })
    expect(typedOf('amount', line, '480.00', [], say)).toEqual({ kind: 'none' })
    expect(typedOf('amount', line, '440', [], say)).toEqual({ kind: 'amount', amount: 44_000 })
    expect(typedOf('amount', line, '440', [], { ...say, door: 'office' })).toEqual({ kind: 'none' }) // the office's own amount is the factory's
    expect(typedOf('amount', line, '', [], say)).toEqual({ kind: 'amount', amount: null })
    expect(typedOf('amount', line, 'x', [], say)).toEqual({ kind: 'refused', words: 'Type a number, or a sum like =40+15.' })
  })

  it('an amount opens with the mark of who types it, and is read back as the same amount', () => {
    const paid = row(PORTAL_READ, 'l1').line
    expect([draftOf('amount', paid, 'portal'), draftSeen('amount', paid, 'portal', 'en'), draftSeen('amount', paid, 'portal', 'it')]).toEqual(['480.00', '480.00', '480,00'])
    for (const kind of ['words', 'pieces', 'reason', 'wish', 'amount'] as const) expect(typedOf(kind, paid, draftSeen(kind, paid, 'portal', 'it'), REASONS, { ...say, locale: 'it' }), kind).toEqual({ kind: 'none' })
    expect(draftSeen('words', { ...paid, item: { ...paid.item, description: 'Zip 5.5' } }, 'portal', 'it')).toBe('Zip 5.5')
    // The phone's window compares the plain words: opened and saved untouched it says nothing of a change, whatever the language.
    const cards = readFileSync(new URL('./view/ReturnsCards.tsx', import.meta.url), 'utf8')
    expect(cards).toContain("kind === 'amount' ? typedPlain(value) : value)")
    expect(readFileSync(new URL('./view/ReturnsGridView.tsx', import.meta.url), 'utf8')).toContain('return draftSeen(kind, row.line, door, locale)')
  })

  it('what somebody else wrote in a cell while it is typed in is said in words, never written over unseen; a late "no" opens no cell under the hand', () => {
    const line = row(PORTAL_READ, 'l3').line
    expect([draftOf('pieces', line, 'portal'), draftWords('pieces', line, say)]).toEqual([String(line.pieces), String(line.pieces)])
    for (const kind of ['words', 'pieces', 'reason', 'wish', 'amount'] as const) for (const door of ['portal', 'office'] as const) expect(typedOf(kind, line, draftOf(kind, line, door), REASONS, { ...say, door }), `${kind} ${door}`).toEqual({ kind: 'none' })
    expect(draftWords('amount', row(PORTAL_READ, 'l1').line, say)).toMatch(/€/)
    expect(draftWords('reason', line, say)).not.toBe(draftOf('reason', line, 'portal'))
    expect(draftWords('wish', { ...line, wish: { ...line.wish, code: null } }, say)).toBeTruthy()
    const view = readFileSync(new URL('./view/ReturnsGridView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('onCellEditingStarted={onCellEditingStarted}')
    expect(view).toMatch(/const \{ changed \} = begun\.ended\(cell, says\)[\s\S]*?if \(changed && typed\.kind !== 'refused'\)[\s\S]*?const refusal = await write\(/)
    expect(view).toContain('if (still()) return reopen(row.key, column)')
    // The phone's window: it follows the row while nothing is typed; else it says theirs once, and Save writes what stands in it.
    const cards = readFileSync(new URL('./view/ReturnsCards.tsx', import.meta.url), 'utf8')
    expect(cards).toContain('if (says !== known && both(text, note) === known)')
    expect(cards).toMatch(/if \(says !== known && says !== both\(text, needsNote \? note : null\)\) \{\s*setKnown\(says\)\s*setRefusal\(/)
    // One Enter is one act: words kept while an editor closes wait for the NEXT Enter, whatever order the grid tells its events in.
    expect(view).toContain("waited.current = text === undefined ? null : { cell, text }")
    expect(view).toContain("before?.cell === cell ? before.text : undefined")
    // A reason and its words are one answer: a colleague's new words under the same reason are said too.
    expect(reasonSays('OTHER', ' Made-up. ')).toBe(reasonSays('OTHER', 'Made-up.'))
    expect(reasonSays('OTHER', 'Made-up.')).not.toBe(reasonSays('OTHER', null))
    expect(draftWords('reason', { ...line, reasonNote: 'Made-up words.' }, say)).toMatch(/: Made-up words\.$/)
    expect(view).toContain('says={reasonSays(line.reason.code, line.reasonNote)}')
    expect(cellSays('reason', { ...line, reasonNote: 'Made-up words.' }, 'office')).not.toBe(cellSays('reason', { ...line, reasonNote: null }, 'office'))
    expect(cellSays('pieces', line, 'office')).toBe(draftOf('pieces', line, 'office'))
    expect(view).toMatch(/begun\.began\(cell, cellSays\(kind, row\.line, door\)\)[\s\S]*/)
    expect(view).toContain('const says = cellSays(kind, line, door)')
  })

  it('the five wishes and "Let us decide" in the domain’s words', () => {
    for (const locale of ['en', 'it'] as const) for (const wish of [null, ...WISHES]) expect(wishWordsOf(wish, words('portal', locale))).toBe(rowWishWords(wish)[locale])
  })

  it('Enter on a refused text that did not change is sent again (the grid asks nothing for an unchanged cell)', () => {
    const source = readFileSync(new URL('./view/ReturnsGridView.tsx', import.meta.url), 'utf8')
    expect(source).toContain('onCellEditingStopped={onCellEditingStopped}')
    expect(source).toContain('readOnlyEdit')
  })
})

describe('s4 N28 — a held cell says why, on hover and on focus', () => {
  it('the row’s hold on its fields, the decided row’s on the amount, in both languages; the other side’s amount says whose it is', () => {
    const held = designScreen.cases.find((item) => item.id === 'portal-held')!.model.read
    for (const locale of ['en', 'it'] as const) {
      const context = ctx('portal', {}, locale)
      for (const column of ['pieces', 'reason', 'wish'] as const) expect(cellSaysOf(context, column, row(held, 'l1'))).toBe(rowHeld('AUTHORISED')![locale])
      expect(cellSaysOf(context, 'item', row(held, 'l3'))).toBe(rowHeld('AUTHORISED')![locale])
      expect(cellSaysOf(context, 'brand', row(held, 'l1'))).toBe(AMOUNT_REFUSAL_WORDS.DECIDED[locale])
      expect(cellSaysOf(context, 'factory', row(held, 'l1'))).toBe(words('portal', locale)('amount.theirs.portal'))
    }
    expect(HELD_WORDS.change).toEqual(rowHeld('AUTHORISED'))
    expect(cellSaysOf(ctx('portal'), 'pieces', row(PORTAL_READ, 'l1'))).toBeNull()
  })

  it('above the row’s value: a warning mark and words with the value, never a stop', () => {
    const entry = row(OFFICE_READ, 'd1')
    expect(cellSaysOf(ctx('office'), 'factory', entry)).toContain('Above what this row is worth')
    expect(cellSaysOf(ctx('office'), 'factory', entry)).toContain('280.00')
    expect(cell(ctx('office'), entry, 'factory')).toContain('fw-rgr-above')
    expect(mayType('office', 'factory', entry)).toBe(true)
  })

  it('held menu acts stay in the menu and say why; a phone’s held field has a lock that takes the focus', () => {
    const item = rowItemsOf(hands('portal'), row(PORTAL_READ, 'm1')).find((entry) => entry.id === 'takeOut')!
    expect(item).toMatchObject({ disabled: true, description: rowHeld('AUTHORISED')!.en })
    expect(item.onSelect).toBeUndefined()
    const html = cards(designScreen.cases.find((entry) => entry.id === 'portal-held')!.model.read)
    expect(html).toMatch(/class="fw-rgr-held" tabindex="0"/)
    expect(html).toContain(AMOUNT_REFUSAL_WORDS.DECIDED.en)
  })
})

describe('s4 N28 — the brand wall in the history and the fold', () => {
  const steps: readonly AmountStep[] = [
    { id: 'a', side: 'BRAND', person: null, amount: 48_000, currency: 'EUR', at: '2026-12-16T10:00:00Z', takesTheOther: false, inForce: false, withdrawnAt: '2026-12-17T10:00:00Z', withdrawnWords: null, note: null },
    { id: 'b', side: 'FACTORY', person: 'Bea Demo', amount: 48_000, currency: 'EUR', at: '2026-12-17T10:00:00Z', takesTheOther: true, inForce: true, withdrawnAt: null, withdrawnWords: null, note: 'Margin allows it' },
  ]
  const history = (door: Door, locale: Locale = 'en') => textOf(render(createElement(HistoryList, { door, steps, t: words(door, locale), locale }), locale))

  it('the portal reads sides only: never a name or an office’s reason, even if the read held one', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(history('portal', locale)).not.toContain('Bea')
      expect(history('portal', locale)).not.toContain('Margin')
    }
    expect(history('portal')).toContain('By the factory')
    expect(history('portal')).toContain('By you')
    expect(history('portal', 'it')).toContain('Dalla fabbrica')
    expect(history('portal')).toContain('until 17/12/2026, 11:00')
  })

  it('the office reads the person’s name and reason on its own side, "By the customer" on the other', () => {
    expect(history('office')).toContain('Bea Demo')
    expect(history('office')).toContain('Margin allows it')
    expect(history('office')).toContain('By the customer')
  })

  it('the fold lists every taken-out row with its own button; the portal never reads the factory’s reason', () => {
    const out = (byYou: boolean, reason: string): SheetLine => ({ ...row(PORTAL_READ, 'l1').line, id: `o-${reason}`, removed: { at: '2026-12-17T10:00:00Z', byYou, reason }, may: { ...row(PORTAL_READ, 'l1').line.may, putBack: byYou ? null : { en: 'Only the factory', it: 'Solo la fabbrica' } } })
    const taken = [out(true, 'my mistake'), out(false, 'secret words')].map((line) => ({ item: PORTAL_READ.cases[0]!, line }))
    const list = (door: Door) => render(createElement(TakenOutList, { taken, hands: hands(door) }))
    expect(textOf(list('portal'))).toContain('taken out by you')
    expect(textOf(list('portal'))).toContain('my mistake')
    expect(textOf(list('portal'))).toContain('taken out by the factory')
    expect(list('portal')).not.toContain('secret words')
    expect(list('portal').match(/aria-label="Put back: /g)).toHaveLength(2)
    expect(list('portal')).toContain('Only the factory')
    expect(list('office')).toContain('secret words')
  })
})

describe('s4 N12 — the act column is the design system’s actionsColumn', () => {
  type Params = { readonly primary: (data: SheetRow) => readonly RowVerb<SheetRow>[]; readonly items: (data: SheetRow) => MenuItemDef[] }
  const column = (given: RowHands) => actColumnOf(() => given)
  const params = (given: RowHands) => column(given).cellRendererParams as Params

  it('last, pinned right, as wide as its buttons; by hand the sheet pins right only the money, as approved', () => {
    expect(column(hands('portal'))).toMatchObject({ colId: 'actions', pinned: 'right', lockPinned: true, resizable: false, headerName: '' })
    const source = readFileSync(new URL('./view/ReturnsGridView.tsx', import.meta.url), 'utf8')
    expect(source).toContain('return [...bands, actColumnOf(() => handsRef.current)]')
    expect([...source.matchAll(/(\w+): \{ colId: '(\w+)', pinned: 'right'/g)].map((found) => [found[1], found[2]])).toEqual([['brand', 'brand'], ['same', 'same'], ['factory', 'factory']])
    expect(source.match(/pinned:\s*'right'/g)).toHaveLength(3)
  })

  it('✓ only where an amount can be taken, with its words and amount; ⋯ holds the rest, per door', () => {
    const took: number[] = []
    const portal = params(hands('portal', { onTake: (_item, _line, amount) => took.push(amount) }))
    const first = row(PORTAL_READ, 'l1')
    const [verb, ...more] = portal.primary(first)
    expect(more).toEqual([])
    expect(verb!.ariaLabel?.(first)).toMatch(/^Take the factory’s amount \(€\s?440\.00\)$/)
    expect(render(createElement(Fragment, null, verb!.label))).toContain('lucide-check')
    verb!.onClick?.(first)
    expect(took).toEqual([44_000])
    expect(portal.primary(row(PORTAL_READ, 'l2'))).toEqual([])
    expect(portal.primary(row(PORTAL_READ, 'm1'))).toEqual([])
    const office = params(hands('office'))
    expect(office.primary(row(OFFICE_READ, 'l1'))[0]!.ariaLabel?.(first)).toMatch(/^Accept the brand’s amount \(€\s?480\.00\)$/)
    expect(portal.items(first).map((item) => item.id)).toEqual(['open', 'see', 'takeOut'])
    expect(portal.items(row(PORTAL_READ, 'm1')).map((item) => item.id)).toEqual(['open', 'see', 'takeBack', 'takeOut'])
    expect(portal.items(caseRow(PORTAL_READ, 'c7')).map((item) => item.id)).toEqual(['open', 'photos', 'back:l4'])
    expect(portal.items({ key: 'totals', kind: 'T', item: null, line: null })).toEqual([])
  })
})

describe('s4 N28 — the page and its states', () => {
  it('reading, failed with Try again, an empty search with its way out; a missing callback draws no button', () => {
    expect(textOf(render(page(null, { loading: true })))).toContain('Reading the returns and claims…')
    const failed = render(page(null, { error: 'The list could not be read.', onRetry: () => undefined }))
    expect(textOf(failed)).toContain('The list could not be read.')
    expect(textOf(failed)).toContain('Try again')
    expect(textOf(failed)).not.toContain('Reading')
    const empty = textOf(render(page({ ...PORTAL_READ, cases: [] }, { q: 'glove' })))
    expect(empty).toContain('Nothing matches “glove”.')
    expect(empty).toContain('Clear the search')
    const bare = textOf(render(page(OFFICE_READ)))
    for (const label of ['Export', 'Customise', 'New return or claim', 'New repair']) expect(bare).not.toContain(label)
  })

  it('one free row for the filter bar above the grid; the foot counts the rows and offers the fold', () => {
    const html = render(page(PORTAL_READ, { filterSlot: createElement('i', null, 'FILTERS') }))
    expect(html).toMatch(/data-slot="filters"><i>FILTERS<\/i>/)
    expect(html).toMatch(/data-slot="filters"><\/div>|data-slot="filters"/)
    expect(textOf(html)).toContain('Taken out (1)')
    expect(textOf(html)).toContain('Put it back')
  })

  it('offline never says "Live"; a refused request says why on the button', () => {
    const offline = textOf(render(page(PORTAL_READ, { offline: true })))
    expect(offline).toContain('Offline')
    expect(offline).not.toContain('Live')
    expect(render(page({ ...OFFICE_READ, mayRequest: { en: 'Not your right.', it: 'Non consentito.' } }, { onNew: () => undefined }))).toContain('Not your right.')
  })

  it('phone cards: every row with its ⋯, its fields as buttons, the take button in words; a case’s own ⋯ (its taken-out rows)', () => {
    const html = cards(PORTAL_READ)
    const text = textOf(html)
    for (const number of ['Case #7', 'Case #6', 'Claim #3']) expect(text).toContain(number)
    const name = (locale: Locale, kind: SheetCase['kind'], number: string) => caseNameOf({ kind, number }, returnsWordsFor(locale, 'outside'))
    expect([name('en', 'RETURN', '#7'), name('it', 'RETURN', '#7'), name('it', 'COMPLAINT', '#3'), name('en', 'RETURN', 'R-2026-0041')]).toEqual(['Case #7', 'Pratica #7', 'Reclamo #3', 'R-2026-0041'])
    expect(html).toContain('aria-label="More for row 1"')
    expect(html).toContain('aria-label="More for Case #7"')
    expect(html).toContain('aria-label="Change Pieces of row 1"')
    expect(html).toContain('aria-label="Change Your amount of row 1"')
    expect(html).not.toContain('aria-label="Change Factory amount of row 1"')
    expect(text).toMatch(/Take the factory’s amount \(€\s?440\.00\)/)
    expect(roomOf(639)).toBe('cards')
    // The customer's sheet: on a laptop the money lies over no column; the office's keeps it beside the row.
    expect([portalRoomOf(639), portalRoomOf(1190), portalRoomOf(2200), roomOf(1190)]).toEqual(['cards', 'narrow', 'wide', 'wide'])
    expect(roomOf(640)).not.toBe('cards')
  })

  it('the case cell: a door, a chevron with its state; a read-only group has no chevron', () => {
    const html = (entry: SheetRow) => render(createElement(CaseCell, { data: entry, context: ctx('portal') } as unknown as Parameters<typeof CaseCell>[0]))
    expect(html(caseRow(PORTAL_READ, 'c7'))).toContain('aria-expanded="true"')
    expect(html(caseRow(PORTAL_READ, 'q3'))).not.toContain('aria-expanded')
    expect(textOf(html(row(PORTAL_READ, 'l2')))).toBe('C Row 2 of 3')
  })

  it('Customise is the design system’s ONE dialog: the optional columns may be hidden, the case, the item, the status and the money never', () => {
    const columns = (door: Door, seesPrices = true) => bandsOf(door, seesPrices).flatMap((band) => band.columns)
    const free = (door: Door) => columnChoicesOf(columns(door), (column) => column).filter((choice) => !choice.locked && !choice.alwaysShown).map((choice) => choice.key)
    expect(free('portal')).toEqual(['pieces', 'reason', 'wish', 'photos', 'next'])
    expect(free('office')).toEqual(['customer', 'pieces', 'reason', 'wish', 'photos', 'next', 'received', 'decision', 'owner'])
    expect(columnChoicesOf(columns('portal', false), (column) => column).map((choice) => choice.key)).not.toContain('brand')
    const hidden = new Set<ColumnId>(['photos'])
    expect(preferencesOf(columns('portal'), hidden).visibleColumns).not.toContain('photos')
    // one call per column that changed; a fixed column is never hidden, whatever the dialog answers
    expect(columnChangesOf({ visibleColumns: ['case', 'photos', 'reason', 'wish', 'next'] }, columns('portal'), hidden)).toEqual([{ column: 'pieces', shown: false }, { column: 'photos', shown: true }])
    expect(columnChangesOf(preferencesOf(columns('portal'), hidden), columns('portal'), hidden)).toEqual([])
    const source = readFileSync(new URL('./view/ReturnsGridView.tsx', import.meta.url), 'utf8')
    expect(source).toContain("import { PreferencesModal } from '../../i18n/ds-parts'")
  })

  it('a moment says its day when it is not today; a taken-out row and the history always do', () => {
    const now = new Date('2026-12-17T12:00:00Z')
    expect(momentWords('2026-12-17T09:41:00Z', 'en', now)).toBe('10:41')
    expect(momentWords('2026-12-14T09:41:00Z', 'en', now)).toBe('14/12/2026, 10:41')
    const old = { ...PORTAL_READ, cases: PORTAL_READ.cases.map((item) => ({ ...item, lastUpdate: '2026-12-01T09:41:00Z' })) }
    expect(textOf(render(page(old)))).toContain('Live · last change 01/12/2026, 10:41')
    const line: SheetLine = { ...row(PORTAL_READ, 'l1').line, removed: { at: '2026-12-14T09:41:00Z', byYou: true, reason: null } }
    expect(textOf(render(createElement(TakenOutList, { taken: [{ item: PORTAL_READ.cases[0]!, line }], hands: hands('portal') })))).toContain('taken out by you · 14/12/2026, 10:41')
  })

  it('every design case draws in both languages with no key left on screen', () => {
    const prefixes = Object.keys(CATALOGUE.en['returns-grid'] as Record<string, unknown>)
    for (const [locale, id, html] of everyCase(designScreen)) expect({ locale, id, left: leftKeys(html, prefixes) }).toEqual({ locale, id, left: [] })
  })

  it('the fixture’s acts answer on the page: a typed amount, an accept, take out and put back', async () => {
    let read = PORTAL_READ
    const acts = localActs(
      () => read,
      (change) => {
        read = change(read)
      },
    )
    const at = { caseId: 'c7', lineId: 'l1' }
    await acts.setAmount(at, 45_000)
    expect(sameOf(row(read, 'l1').line.money)).toMatchObject({ kind: 'differs', diff: -1_000 })
    await acts.takeTheirs(at, 44_000, null)
    expect(sameOf(row(read, 'l1').line.money)).toEqual({ kind: 'agreed' })
    expect(ownTake('portal', (await acts.history(at))!)).not.toBeNull()
    await acts.takeOut(at, 'sent twice')
    expect(read.cases[0]!.lines.map((line) => line.place)).toEqual([1, 2])
    expect(read.cases[0]!.out.map((line) => line.id)).toEqual(['l4', 'l1'])
    await acts.putBack(at)
    expect(read.cases[0]!.lines).toHaveLength(3)
  })
})

// PR-5 E4 (next round 2026-12-18, R4 item 4): "Cerca una pratica o un c" — the home-made span (`.fw-prs-find`) was 16 rem wide, but the DS
// field inside kept its own width (about 20 letters). The DS search slot makes the field fill it (grid.css `.nds-grid-search .nds-field`).
describe('PR-5 E4 — the search field fills the DS search slot', () => {
  const SLOT = /<span class="nds-grid-search"><span class="nds-field[^"]*"><span class="lead"><svg[^]*?<\/svg><\/span><input [^>]*aria-label="([^"]+)"/
    // The hint in the field is short ("Pratica o cliente"); the whole sentence is its name and its hover words.
  it('the toolbar\u2019s search is the DS GridSearchSlot on both doors, in Italian and English; the whole Italian words are its label', () => {
    for (const read of [PORTAL_READ, OFFICE_READ]) {
      for (const locale of ['it', 'en'] as const) {
        const html = render(page(read), locale)
        expect(html, `${read.door} ${locale}`).toMatch(SLOT)
        expect(html, `${read.door} ${locale}`).not.toContain('fw-prs-find')
      }
    }
    expect(render(page(OFFICE_READ), 'it').match(SLOT)?.[1]).toBe('Cerca una pratica o un cliente')
  })
  it('the phone bar gives the slot the rest of its line; the old span\u2019s rules are gone (returns and prices)', () => {
    const css = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(css('./returns-grid.css')).toMatch(/\.fw-rgr-phonebar > \.nds-grid-search \{\s*flex: 1 1 12rem;\s*max-width: none;\s*\}/)
    for (const file of ['./returns-grid.css', '../prices-sheet/prices-sheet.css', './view/ReturnsGridView.tsx', '../prices-sheet/view/PricesSheet.tsx']) expect(css(file), file).not.toContain('fw-prs-find')
    expect(css('../prices-sheet/view/PricesSheet.tsx')).toContain('<GridSearchSlot>')
  })
})

describe('s4 N30 — the order of the photos', () => {
  it('Make main moves the photo to place 1; a place earlier or later is one step; the ends move nothing', () => {
    const ids = ['a', 'b', 'c', 'd']
    expect(movedPhoto(ids, 'c', 'main')).toEqual(['c', 'a', 'b', 'd'])
    expect(movedPhoto(ids, 'c', 'earlier')).toEqual(['a', 'c', 'b', 'd'])
    expect(movedPhoto(ids, 'c', 'later')).toEqual(['a', 'b', 'd', 'c'])
    expect(movedPhoto(ids, 'a', 'main')).toBeNull()
    expect(movedPhoto(ids, 'a', 'earlier')).toBeNull()
    expect(movedPhoto(ids, 'd', 'later')).toBeNull()
    expect(movedPhoto(ids, 'x', 'main')).toBeNull()
  })
})

describe('s4 N28 — the catalogues', () => {
  const keysOf = (value: unknown, at = ''): string[] => (value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([key, entry]) => keysOf(entry, at ? `${at}.${key}` : key)) : [at])
  const raw = (locale: Locale) => JSON.parse(readFileSync(new URL(`../../../messages/${locale}/returns-grid.json`, import.meta.url), 'utf8')) as unknown

  it('English and Italian hold the same keys, each with words', () => {
    expect(keysOf(raw('it'))).toEqual(keysOf(raw('en')))
    expect(JSON.stringify(raw('it'))).not.toContain(':""')
  })

  it('where a key is split by door, both doors have their words', () => {
    const keys = keysOf(raw('en'))
    const split = keys.filter((key) => key.endsWith('.portal'))
    expect(split.length).toBeGreaterThan(10)
    for (const key of split) expect(keys).toContain(key.replace(/\.portal$/, '.office'))
  })
})
