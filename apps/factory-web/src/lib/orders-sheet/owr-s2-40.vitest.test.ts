import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider, ReaderProvider } from '../i18n/provider'
import { fixedDepartments } from '../department/model'
import { departmentWordsFor } from '../department/words'
import { line, order } from './fixtures'
import type { OrdersSheetOrder } from './model'
import { GROUP_TONE, sheetPairOf } from './rows'
import { IdentityCell, OrderPictureButton, type SheetContext } from './view/SheetCells'
import { PairPicture } from './view/PairPicture'

/**
 * owr-s2-40 (plan.md § 3 D3 a "a line shows its front + back pair in its colour"; prototype ui.js:17-19 pagePic / orderPage, sheet.js:127
 * the order's page, :128 each piece's page, v2.css:765 `.pic.page`) — the ONE sheet part draws a front + back pair on ONE page tile: the
 * P row (its first line's, "+n" its other lines), each C row (the piece's own), the phone card, and the Lists (both doors, the same
 * button). Tests written; run at the end (the brief's checks).
 */

const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
const noop = () => undefined
const ctx = (kind: 'office' | 'portal'): SheetContext => ({ kind, withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: (no) => depts.get(no) ?? null, onToggle: noop, onOpen: noop, onNewOrder: noop })
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader: 'office' }, element)))
const pRow = (of: OrdersSheetOrder, kind: 'office' | 'portal' = 'office') => draw(createElement(IdentityCell, { data: { key: of.key, kind: 'P', order: of, line: null, index: -1 }, context: ctx(kind) } as never))
const cRow = (of: OrdersSheetOrder, kind: 'office' | 'portal' = 'office') => draw(createElement(IdentityCell, { data: { key: of.lines[0]!.key, kind: 'C', order: of, line: of.lines[0]!, index: 0 }, context: ctx(kind) } as never))
const css = readFileSync(new URL('./view/pair-picture.css', import.meta.url), 'utf8')
const sheetCss = readFileSync(new URL('./orders-sheet.css', import.meta.url), 'utf8')
const words = (locale: 'en' | 'it') => (JSON.parse(readFileSync(new URL(`../../../messages/${locale}/orders-sheet.json`, import.meta.url), 'utf8')) as { part: { pair: Record<string, string> } }).part.pair

const FRONT = '/api/local-files?token=front'
const BACK = '/api/local-files?token=back'

describe('owr-s2-40 the read\'s pair as the part\'s (sheetPairOf)', () => {
  it('each side\'s small address; a side with no preview yet: null; neither: null', () => {
    const small = (url: string) => ({ small: { url, expiresAt: '2026-12-01T10:01:00.000Z' } })
    expect(sheetPairOf({ front: small(FRONT), back: small(BACK) })).toEqual({ front: FRONT, back: BACK })
    expect(sheetPairOf({ front: small(FRONT), back: null })).toEqual({ front: FRONT, back: null })
    expect(sheetPairOf({ front: { small: null }, back: small(BACK) })).toEqual({ front: null, back: BACK })
    expect(sheetPairOf({ front: { small: null }, back: { small: null } })).toBeNull()
    expect(sheetPairOf({ front: null, back: null })).toBeNull()
    expect(sheetPairOf(null)).toBeNull()
    expect(sheetPairOf(undefined)).toBeNull()
  })
})

describe('owr-s2-40 PairPicture — one page tile', () => {
  const both = { both: 'Both sides', front: 'The front' }
  it('front + back: ONE page tile with the two pictures, its words; "+n" when asked', () => {
    const html = draw(createElement(PairPicture, { pair: { front: FRONT, back: BACK }, words: both, more: { count: 2, words: '+2' }, fallback: createElement('i', { children: 'one' }) }))
    expect(html).toBe(`<span class="fw-pair is-page" role="img" aria-label="Both sides" data-pair=""><img src="${FRONT}" alt="" loading="lazy"/><img src="${BACK}" alt="" loading="lazy"/><span class="fw-pair-more" aria-hidden="true">+2</span></span>`)
  })
  it('a front with no back: the front alone (the square tile); no front: the fallback, as before', () => {
    const alone = draw(createElement(PairPicture, { pair: { front: FRONT, back: null }, words: both, fallback: createElement('i', { children: 'one' }) }))
    expect(alone).toBe(`<span class="fw-pair" role="img" aria-label="The front" data-pair=""><img src="${FRONT}" alt="" loading="lazy"/></span>`)
    for (const pair of [null, undefined, { front: null, back: BACK }]) expect(draw(createElement(PairPicture, { pair, words: both, fallback: createElement('i', { children: 'one' }) }))).toBe('<i>one</i>')
    expect(draw(createElement(PairPicture, { pair: { front: FRONT, back: BACK }, words: both, more: { count: 0, words: '+0' }, fallback: null }))).not.toContain('fw-pair-more')
  })
})

describe('owr-s2-40 the P row: its first line\'s pair with "+n", else the order\'s one picture', () => {
  const twoLines = (over: Partial<OrdersSheetOrder> = {}) => order('ORDER:o1', { number: 'SO-2026-0101', lines: [line('ORDER:o1', 1), line('ORDER:o1', 2)], ...over })
  it('a pair: the page tile inside the ONE picture button (its name and camera kept), "+1" for the second line', () => {
    for (const kind of ['office', 'portal'] as const) {
      const html = pRow(twoLines({ pair: { front: FRONT, back: BACK } }), kind)
      expect(html).toContain('<span class="fw-pair is-page" role="img" aria-label="The front and the back of SO-2026-0101" data-pair="">')
      expect(html).toContain('<span class="fw-pair-more" aria-hidden="true">+1</span>')
      expect(html).toContain('aria-label="The picture of SO-2026-0101: change it"')
      expect(html).toContain('fw-osh-cam')
      expect(html).not.toContain('fw-rpic') // the order's one picture is not drawn beside it
      expect(html.indexOf('fw-pair')).toBeLessThan(html.indexOf('fw-osh-number'))
    }
  })
  it('one line: no "+n"; the front alone; no pair, or no front: the order\'s one picture as before', () => {
    const one = pRow(order('ORDER:o2', { number: 'SO-2026-0102', pair: { front: FRONT, back: BACK } }))
    expect(one).toContain('fw-pair is-page')
    expect(one).not.toContain('fw-pair-more')
    expect(pRow(order('ORDER:o2', { number: 'SO-2026-0102', pair: { front: FRONT, back: null } }))).toContain('<span class="fw-pair" role="img" aria-label="The front of SO-2026-0102" data-pair="">')
    for (const pair of [undefined, null, { front: null, back: BACK }]) {
      const html = pRow(order('ORDER:o2', { number: 'SO-2026-0102', pair }))
      expect(html).not.toContain('fw-pair')
      expect(html).toContain('fw-rpic')
    }
  })
  it('a row that may not change its picture: the pair shown, no button, no camera', () => {
    const html = draw(createElement(OrderPictureButton, { order: twoLines({ pair: { front: FRONT, back: BACK }, may: { open: true, deleteDraft: false, editLines: null, picture: false } }), number: 'SO-2026-0101', onOpen: noop, t }))
    expect(html).toContain('fw-pair is-page')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('fw-osh-cam')
  })
  it('the phone card draws the same pair (64 px: the card\'s own size)', () => {
    const html = draw(createElement(OrderPictureButton, { order: twoLines({ pair: { front: FRONT, back: BACK } }), number: 'SO-2026-0101', onOpen: noop, t, size: 'phone' }))
    expect(html).toContain('fw-osh-picbtn is-big')
    expect(html).toContain('fw-pair is-page')
  })
})

describe('owr-s2-40 the C row: the piece\'s own pair, else its one picture as before', () => {
  it('C · the page tile · "Piece n of m"; no pair: the line\'s picture or the calm mark, unchanged', () => {
    const html = cRow(order('ORDER:o3', { lines: [line('ORDER:o3', 1, { pair: { front: FRONT, back: BACK }, picture: { url: '/api/local-files?token=one' } })] }))
    expect(html).toContain('<span class="fw-pair is-page" role="img" aria-label="The front and the back of piece 1" data-pair="">')
    expect(html).not.toContain('fw-osh-linepic')
    expect(html.indexOf('>C<')).toBeLessThan(html.indexOf('fw-pair'))
    expect(html.indexOf('fw-pair')).toBeLessThan(html.indexOf('Piece 1 of 1'))
    expect(cRow(order('ORDER:o3', { lines: [line('ORDER:o3', 1, { pair: { front: FRONT, back: null } })] }))).toContain('aria-label="The front of piece 1"')
    const today = cRow(order('ORDER:o3', { lines: [line('ORDER:o3', 1, { picture: { url: '/api/local-files?token=one' } })] }))
    expect(today).toContain('<span class="fw-osh-linepic"><img src="/api/local-files?token=one" alt="The picture of piece 1" loading="lazy"/></span>')
    expect(cRow(order('ORDER:o3', { lines: [line('ORDER:o3', 1, { pair: null, picture: { url: '/api/local-files?token=one' } })] }))).toBe(today)
  })
})

describe('owr-s2-40 the look (prototype v2.css:60, :63, :458, :765; q-order.css:8; q-portal.css:108)', () => {
  it('the page: 1.414 × its height, each picture 46 % × 84 %, 4 % in, 3 % apart; the front alone 86 %; the DS surface and line', () => {
    expect(css).toMatch(/\.fw-pair \{[^}]*--fw-pair-h: 30px;[^}]*width: var\(--fw-pair-h\);[^}]*height: var\(--fw-pair-h\);[^}]*border: 1px solid var\(--nds-border-subtle\);[^}]*border-radius: var\(--nds-radius-lg\);[^}]*background: var\(--nds-surface\);/)
    expect(css).toMatch(/\.fw-pair\.is-page \{\s*width: calc\(var\(--fw-pair-h\) \* 1\.414\);\s*gap: calc\(var\(--fw-pair-h\) \* 0\.03\);\s*padding: 0 calc\(var\(--fw-pair-h\) \* 0\.04\);/)
    expect(css).toMatch(/\.fw-pair > img \{[^}]*width: 86%;[^}]*height: 86%;[^}]*object-fit: contain;/)
    expect(css).toMatch(/\.fw-pair\.is-page > img \{\s*width: 46%;\s*height: 84%;/)
    expect(css).toMatch(/\.fw-pair-more \{[^}]*min-width: 18px;[^}]*height: 18px;[^}]*background: var\(--nds-chrome-bg\);[^}]*font-size: var\(--nds-font-size-micro-plus\);/)
    // DS tokens only: no raw colour
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
  it('the sizes: the sheet\'s rows 30 px (6 px corner), the phone card 64; "+n" gives way to the camera', () => {
    expect(sheetCss).toMatch(/\.fw-osh-id \.fw-pair \{\s*--fw-pair-h: 30px;\s*border-radius: var\(--nds-radius-sm\);/)
    expect(sheetCss).toMatch(/\.fw-osh-card \.fw-pair \{\s*--fw-pair-h: 64px;/)
    expect(sheetCss).toContain('.fw-osh-id .fw-osh-picbtn:hover .fw-pair-more,')
    expect(sheetCss).toMatch(/@media \(hover: none\) \{\s*\.fw-osh-id \.fw-osh-picbtn \.fw-pair-more \{\s*visibility: hidden;/)
  })
  it('every word in en and it', () => {
    expect(words('en')).toEqual({ order: 'The front and the back of {number}', orderFront: 'The front of {number}', line: 'The front and the back of piece {seq}', lineFront: 'The front of piece {seq}', more: '+{count}' })
    expect(Object.keys(words('it')).sort()).toEqual(Object.keys(words('en')).sort())
    expect(words('it').line).toBe('Il davanti e il dietro del pezzo {seq}')
    for (const value of [...Object.values(words('en')), ...Object.values(words('it'))]) expect(value).not.toContain('\u22ef')
  })
})

// ── BASE's S2 lines (LF2/shared-asks.md 2026-12-01 09:36, after #2478 owr-b-35) ──────────────────────────────────────────────────────
describe('owr-s2-40 the sheet as the design\'s table (prototype v2.css:436-445, sheet.js:56)', () => {
  const view = readFileSync(new URL('./view/OrdersSheet.tsx', import.meta.url), 'utf8')
  it('the column names are plain: no group tint, no step in, no 2 px group edge on a name; the bands keep their tone', () => {
    expect(view).not.toContain('withGroupHeaderClass')
    expect(view).not.toContain('groupToneHeaderClasses')
    expect(view).toContain('    return [...bands, ') // N12: + the act column (the design system's actionsColumn) after the bands
    expect(view).toContain('headerClass: groupToneClasses(GROUP_TONE[group]),')
  })
  // N12 (the Owner 2026-12-17): was "the act column's band wears slate" — the act column is the design system's actionsColumn now, pinned
  // right after the bands, in no band (its slate band of no words is gone with it).
  it('the bands\' tones; the act column has no band (N12: the design system\'s actionsColumn)', () => {
    expect(GROUP_TONE).toEqual({ order: 'slate', product: 'blue', production: 'orange', news: 'pink' })
  })
  it('the New order row: tinted, and its 2 px primary-soft line under it (v2.css:445)', () => {
    expect(sheetCss).toMatch(/\.ag-row\.fw-osh-row\.is-n \{\s*background: color-mix\(in srgb, var\(--nds-primary\) 5%, var\(--nds-surface\)\);[^}]*border-bottom: 2px solid var\(--nds-primary-soft\);/)
  })
})
