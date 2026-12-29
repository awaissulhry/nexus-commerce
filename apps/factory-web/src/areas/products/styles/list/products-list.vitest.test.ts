import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { BRANDS, GRAINS, ROWS } from '../demo/fixtures'
import type { ProductRow } from '../api'
import type { LooksState } from '../gallery/gallery-model'
import { designScreen } from './fixtures'
import { StylesListView } from './view/StylesListView'
import { mayBringShop } from '../import/use-shop-products'
import { agreedText, askedFirst, askedOf, CHIP_VIEWS, isTypeId, CODE_TRIES, codeFromName, codeTry, familyWords, isStyleCode, isOwnKind, kindsOffered, marginHintKey, productCardOf, productColumns, protectionWords, READY_LOOK, revisionWords, sizesWords, STATUS_LOOK, thingsBefore, thingsBeforeRelease, filtersOf, rowsQuery, searchOf, STYLE_BAR, typeChoiceOf, typeWords, withTypeChoice, waitsForAnswer, waitsForWord } from './list-model'
import { PHONE_LIST_QUERY } from './use-phone'
import { viewQuery } from '../model'
import { sums } from '../../../../lib/testing/sums'

/**
 * owb-pd4 step 4.1 (design § 5q "Office › Products", prototype prod.js prodList) — the Products list's pure rules: the columns per
 * money grain (no agreed price without the price grain, no margin without the margin grain — pd1 marks it money.margin), the family words, and the phone card at
 * 375 px (one card per product, money only with its grain).
 */

const row = (over: Partial<(typeof ROWS)[number]> = {}) => ({ ...ROWS[0]!, ...over })

describe('the columns follow the money grains', () => {
  it('the picture first; the agreed price only with the price grain; the margin only with the margin grain', () => {
    expect(productColumns({ price: true, margin: true })).toEqual(['picture', 'product', 'type', 'status', 'revision', 'sizes', 'protection', 'orders', 'price', 'margin'])
    expect(productColumns({ price: true, margin: false })).not.toContain('margin')
    expect(productColumns({ price: false, margin: true })).not.toContain('price')
    const none = productColumns({ price: false, margin: false })
    expect(none).not.toContain('price')
    expect(none).not.toContain('margin')
    expect(none[0]).toBe('picture')
  })
  it('a cost grain alone (the product office) gives no margin; sales (price + margin grains) reads both; the production manager neither', () => {
    expect(productColumns(GRAINS.product)).not.toContain('margin')
    expect(productColumns(GRAINS.sales)).toEqual(expect.arrayContaining(['price', 'margin']))
    expect(productColumns(GRAINS.production)).not.toContain('price')
    expect(productColumns(GRAINS.production)).not.toContain('margin')
  })
})

describe('the family and the type in words', () => {
  it('"Our range" without a customer, "Made for ⟨customer⟩" with one; the API family wins', () => {
    expect(familyWords(row({ brand: null, family: undefined }))).toEqual({ key: 'family.ourRange' })
    expect(familyWords(row({ brand: { id: BRANDS[0]!.id, code: 'BR-DEMO', name: 'Brand Alpha' }, family: undefined }))).toEqual({ key: 'family.madeFor', params: { customer: 'Brand Alpha' } })
    expect(familyWords(row({ brand: null, family: 'OUR_RANGE' }))).toEqual({ key: 'family.ourRange' })
  })
  it('the type profile\'s name when set (S4 settle 1), else the kind\'s word', () => {
    expect(typeWords(row({ typeName: 'Hoodie', productType: 'OTHER' }))).toEqual({ text: 'Hoodie' })
    expect(typeWords(row({ typeName: null, productType: 'GLOVES' }))).toEqual({ key: 'productType.GLOVES' })
    expect(typeWords(row({ typeName: '  ', productType: 'SUIT' }))).toEqual({ key: 'productType.SUIT' })
  })
  it('sizes, protection, the agreed range and where the margin comes from', () => {
    expect(sizesWords(row({ sizes: ['S', 'M', 'L', 'XL'], baseSize: null }))).toEqual({ text: 'S–XL' })
    // owb-pd-lm1 (A1): one line with the base, as the prototype ("S–XXL, base L"). owr-s4-11 (look SP-1): a one-size scale's only code
    // says "One size", as the design; any other single size stays its code.
    expect(sizesWords(row({ sizes: ['S', 'M', 'L', 'XL'], baseSize: 'L' }))).toEqual({ key: 'list.sizesBase', params: { range: 'S–XL', base: 'L' } })
    expect(sizesWords(row({ sizes: ['ONE'], baseSize: 'ONE' }))).toEqual({ key: 'list.oneSize' })
    expect(sizesWords(row({ sizes: ['52'], baseSize: '52' }))).toEqual({ text: '52' })
    expect(sizesWords(row({ sizes: [], mtmAllowed: true }))).toEqual({ key: 'list.mtm' })
    expect(protectionWords(row({ ppeCategory: 'NOT_PPE' }))).toBeNull()
    // Nobody said yet: neither "no class" nor nothing, whatever the row keeps.
    for (const ppeCategory of ['NOT_PPE', 'CATEGORY_II'] as const) expect(protectionWords(row({ ppeCategory, ppeClass: null, protectionSaid: false }))).toEqual({ key: 'list.protection.notSaid' })
    expect(protectionWords(row({ ppeCategory: 'CATEGORY_II', ppeClass: 'AA' }))).toEqual({ key: 'list.protection.ce', params: { class: 'AA' } })
    expect(protectionWords(row({ ppeCategory: 'CATEGORY_II', ppeClass: null }))).toEqual({ key: 'list.protection.noClass' })
    // A "no" without a reason about what can protect waits for a look: said in its cell, and asked in the same window, not as "ordered before".
    const no = row({ ppeCategory: 'NOT_PPE', protectionSaid: true, unsureNo: true })
    expect([protectionWords(no), waitsForWord(protectionWords(no)!)]).toEqual([{ key: 'list.protection.unsureNo' }, true])
    expect(askedOf(no)).toMatchObject({ began: false, saidNo: true })
    expect(askedOf(row({ ppeCategory: 'NOT_PPE', protectionSaid: false }))).toMatchObject({ began: true })
    expect([no, { ...no, status: 'ARCHIVED' as const }, row({ ppeCategory: 'NOT_PPE' }), row({ protectionSaid: false })].map(waitsForAnswer)).toEqual([true, false, false, true])
    expect(agreedText({ low: '120', high: '120', currency: 'EUR' }, 'en')).toBe(sums('€ 120'))
    expect(agreedText({ low: '120', high: '180', currency: 'EUR' }, 'en')).toBe(sums('€ 120 – € 180'))
    expect(agreedText(null, 'en')).toBeNull()
    expect(marginHintKey(row({ marginPct: asMoney('margin', '35'), marginFrom: asMoney('margin', 'KEPT' as const) }))).toBe('list.margin.fromKept')
    expect(marginHintKey(row({ marginPct: asMoney('margin', '35'), marginFrom: asMoney('margin', 'KIND' as const) }))).toBe('list.margin.fromKind')
    // owr-s4-6 (owr-s4-5 step 2, C11): the rough standard of its kind has its own word (it was read as "from the kept cost").
    expect(marginHintKey(row({ marginPct: asMoney('margin', '35'), marginFrom: asMoney('margin', 'ROUGH' as const) }))).toBe('list.margin.fromRough')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].products!['list.margin.fromRough'], locale).toBeTruthy()
    expect(marginHintKey(row({ marginPct: asMoney('margin', null) }))).toBeNull()
  })
  it('"n things before release" only for a draft the gate checked', () => {
    const gate = { state: 'ready' as const, byStyle: { [ROWS[0]!.id]: { styleId: ROWS[0]!.id, code: 'X', revision: { id: 'r3', revision: 3, status: 'DRAFT' as const }, checked: true, completenessPct: '80', blockers: 2, warnings: 1, first: null, open: 3 } } }
    expect(thingsBefore(row({ draftRevision: 3 }), gate)).toBe(2)
    expect(thingsBefore(row({ draftRevision: null }), gate)).toBeNull()
    expect(thingsBefore(row({ draftRevision: 3 }), undefined)).toBeNull()
  })
  // owr-s4-14b (look SP-1 c / C4; design prod.js:35 prodGaps read by :52, :64, :84): ONE count — the list, the band and the Overview read
  // the same function on the same gate summary, so KS-01 can never say 3 here and 2 on its band.
  it('ONE count of things before release: the gate\'s blockers of the newest draft; a warning is never one', () => {
    const summary = { checked: true, revision: { id: 'r3', revision: 3, status: 'DRAFT' as const }, blockers: 3 }
    expect(thingsBeforeRelease(summary)).toBe(3)
    expect(thingsBeforeRelease({ ...summary, blockers: 0 })).toBe(0)
    expect(thingsBeforeRelease({ ...summary, checked: false })).toBeNull()
    expect(thingsBeforeRelease({ ...summary, revision: { id: 'r2', revision: 2, status: 'RELEASED' as const } })).toBeNull()
    expect(thingsBeforeRelease(null)).toBeNull()
    const gate = { state: 'ready' as const, byStyle: { [ROWS[0]!.id]: { styleId: ROWS[0]!.id, code: 'X', revision: summary.revision, checked: true, completenessPct: '70', blockers: 3, warnings: 4, first: null, open: 5 } } }
    expect(thingsBefore(row({ draftRevision: 3 }), gate)).toBe(thingsBeforeRelease(gate.byStyle[ROWS[0]!.id]))
    // The band and the Overview call the same function (never bom.issues, never the open items).
    for (const file of ['../record/view/StyleRecordView.tsx', '../record/view/OverviewTab.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8')
      expect(source, file).toContain('thingsBeforeRelease(')
      expect(source, file).not.toMatch(/thingsBefore', \{ count: bom\.issues\.length/)
    }
  })
})

describe('the phone cards at 375 px', () => {
  const looks: LooksState = { status: 'ready', at: '2026-11-28T08:00:00.000Z', byStyle: {} }
  it('the card list is drawn under 720 px, so a 375 px phone gets cards, never the grid', () => {
    expect(PHONE_LIST_QUERY).toBe('(max-width: 719px)')
    expect(375).toBeLessThan(720)
  })
  it('a card holds no money without its grain', () => {
    const card = productCardOf(row(), { grains: GRAINS.production, looks, locale: 'en' })
    expect(card.price).toBeNull()
    expect(card.margin).toBeNull()
    expect(JSON.stringify(card)).not.toContain('€')
  })
  it('a card shows the agreed price with the price grain and the margin with the margin grain', () => {
    const card = productCardOf(row({ agreedRange: asMoney('price', { low: '250', high: '315', count: 2, currency: 'EUR' as const }), marginPct: asMoney('margin', '31'), marginFrom: asMoney('margin', 'KEPT' as const) }), { grains: GRAINS.owner, looks, locale: 'en' })
    expect(card.price).toBe(sums('€ 250 – € 315'))
    expect(card.margin).toEqual({ pct: '31', hint: 'list.margin.fromKept' })
    expect(card.picture).toBeNull()
    expect(card.family).toEqual({ key: 'family.ourRange' })
  })
  it('the main picture comes from the looks read (the API path through this app)', () => {
    const withPicture: LooksState = { status: 'ready', at: '2026-11-28T08:00:00.000Z', byStyle: { [ROWS[0]!.id]: { styleId: ROWS[0]!.id, picture: { id: 'p1', kind: 'PHOTO', caption: null, look: { url: '/files/f1/look' } }, pictures: 1, colourways: [] } as never } }
    expect(productCardOf(row(), { grains: GRAINS.production, looks: withPicture, locale: 'en' }).picture).toBe('/api/files/f1/look')
  })
})

// ---- owb-pd5 step 5.0 (pd4s s.1) + owb-pd-lm1 (A1): the type chips — "Our range" / "Made for a customer" send `family=`, a type `productType` ----
describe('the chip rows of the card (prototype prodList)', () => {
  const none = { view: 'open' as const, q: '', type: '', ppe: '', brand: '', family: '' as const, f: '' }
  const [GLOVES, HOODIE, SEED, OTHER] = ['1', '2', 'a', 'b'].map((n) => `0190f0e2-6666-7000-8000-00000000000${n}`) as [string, string, string, string]
  it('the status chips are the saved views, in the prototype order', () => {
    expect([...CHIP_VIEWS]).toEqual(['open', 'orders', 'drafts', 'waiting', 'active', 'archived'])
  })
  it('ONE type choice at a time: a family clears the type, a type clears the family and the customer', () => {
    expect(rowsQuery(withTypeChoice(none, 'family:OUR_RANGE')).f).toBe('family:OUR_RANGE')
    expect(rowsQuery(withTypeChoice(none, 'family:FOR_CUSTOMER')).f).toBe('family:FOR_CUSTOMER')
    expect(withTypeChoice({ ...none, family: 'OUR_RANGE' }, 'type:JACKET')).toMatchObject({ type: 'JACKET', family: '', brand: '' })
    expect(withTypeChoice({ ...none, type: 'JACKET', brand: 'p1' }, 'all')).toMatchObject({ type: '', family: '', brand: '' })
    expect(rowsQuery(withTypeChoice(none, 'family:NOPE')).f).toBeUndefined()
  })
  it('the pressed chip reads back; a customer from the address presses "Made for a customer"', () => {
    expect(typeChoiceOf(none)).toBe('all')
    expect(typeChoiceOf({ ...none, type: GLOVES })).toBe(`type:${GLOVES}`)
    expect(typeChoiceOf({ ...none, family: 'OUR_RANGE' })).toBe('family:OUR_RANGE')
    expect(typeChoiceOf({ ...none, brand: SEED })).toBe('family:FOR_CUSTOMER')
    expect(rowsQuery({ ...none, brand: SEED }).f).toBe(`customer:${SEED}`)
  })
  it('N33: older links show in the bar; several values at once; a chip takes the place of what the bar asked, its number counts under the rest', () => {
    const old = filtersOf(new URLSearchParams(`view=waiting&type=${GLOVES}&brand=${SEED}&ppe=CATEGORY_II&q=race`))
    expect(STYLE_BAR.term(old)).toBe(`type:${GLOVES};ppe:CATEGORY_II;customer:${SEED};status:READY`)
    expect(STYLE_BAR.counts(old)).toBe(`type:${GLOVES};ppe:CATEGORY_II;customer:${SEED}`)
    // Two types and a season: no chip of the type row is pressed, the address keeps all of it and reads it back.
    const picked = { ...old, ...STYLE_BAR.change(old, `type:${GLOVES},${HOODIE};season:FW27;status:ACTIVE`) }
    expect(picked).toMatchObject({ view: 'active', type: null, brand: null, ppe: null, f: `type:${GLOVES},${HOODIE};season:FW27` })
    expect(typeChoiceOf(picked)).toBe('')
    expect(filtersOf(new URLSearchParams(searchOf(picked).slice(1)))).toMatchObject({ view: 'active', q: 'race', f: picked.f })
    // A chip of the row: its choice alone, the season stays. A status chip: the bar's status goes.
    expect(withTypeChoice(picked, `type:${HOODIE}`)).toMatchObject({ type: HOODIE, f: 'season:FW27' })
    expect(STYLE_BAR.view({ ...none, view: 'all', f: 'status:DRAFT,ACTIVE;season:FW27' }, 'archived')).toEqual({ view: 'archived', f: 'season:FW27' })
    // A status asked looks in every product; two customers are "Made for a customer".
    expect(rowsQuery({ ...none, f: 'status:ARCHIVED' })).toEqual({ status: 'ALL', q: '', f: 'status:ARCHIVED' })
    expect(rowsQuery(none)).toEqual({ status: 'OPEN', q: '', f: undefined })
    expect(typeChoiceOf({ ...none, f: `customer:${SEED},${OTHER}` })).toBe('family:FOR_CUSTOMER')
  })
  it('the status chip and the revision in words', () => {
    // owb-pd-wf2 (W10, pin moved): Active is the design's green — the grid's emerald tone on the success pill.
    expect(STATUS_LOOK.ACTIVE).toEqual({ tone: 'success', icon: 'checks', emerald: true })
    expect(STATUS_LOOK.DRAFT).toEqual({ tone: 'neutral', icon: 'file' })
    // owr-s4-14b (look SP-1 a; prototype prod.js:15 PROD_ST.ready): a draft with nothing open is ONE violet chip with a check.
    expect(READY_LOOK).toEqual({ tone: 'neutral', icon: 'check', violet: true })
    expect(revisionWords({ releasedRevision: 1, draftRevision: 2 })).toEqual([
      { key: 'list.rev.released', params: { revision: 1 } },
      { key: 'list.rev.draft', params: { revision: 2 } },
    ])
    expect(revisionWords({ releasedRevision: null, draftRevision: null })).toEqual([])
  })
})

describe('A new product: the code from the name (owb-pd-lm1, A2)', () => {
  it('capital letters and digits, words joined by "-", at most 24, accents dropped', () => {
    expect(codeFromName('Race suit 2027, blue')).toBe('RACE-SUIT-2027-BLUE')
    expect(codeFromName('Giacca città')).toBe('GIACCA-CITTA')
    expect(codeFromName('A very long product name for the winter season')).toBe('A-VERY-LONG-PRODUCT-NAME')
    expect(codeFromName('  ')).toBe('')
  })
})

// ---- owb-pd-wf1 (walk W6–W9, O11; prototype prod.js prodList and productModal) ----
const html = (id: string, locale: 'en' | 'it' = 'en') => {
  const model = designScreen.cases.find((item) => item.id === id)!.model
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(StylesListView, { model })))
}

describe('the Products list as the design (owb-pd-wf1)', () => {
  it('W6: the chip says "Ready for release" (Italian "Pronti per il rilascio")', () => {
    expect(html('owner')).toContain('Ready for release')
    expect(html('owner')).not.toContain('Waiting for release')
    expect(html('owner', 'it')).toContain('Pronti per il rilascio')
  })
  it('W7: no search, no List · Gallery, no count line above the table; the grid sits in the card without a frame of its own', () => {
    for (const id of ['owner', 'phone']) {
      const page = html(id)
      expect(page, id).not.toContain('type="search"')
      expect(page, id).not.toContain('Gallery')
      expect(page, id).not.toContain('8 products')
    }
    expect(html('owner')).toContain('fw-list-incard')
  })
  it('W7: no column has the grid\'s ⋮ menu', () => {
    const view = readFileSync(new URL('./view/StylesListView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('const NO_MENU = { suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }')
    expect(view).toContain('.map((column) => ({ ...DEFS[column], ...NO_MENU }))')
  })
  it('W9: the count and the sentence stand on the title\'s line, the ⓘ at its end', () => {
    const head = /<div class="fw-stlc-head">([\s\S]*?)<\/div>\s*<div class="fw-stl-chips"/.exec(html('owner'))?.[1] ?? ''
    expect(head).toContain('Products')
    expect(head).toContain('A product is a design that can be ordered again.')
    expect(head).toContain('fw-sec-n')
  })
  // owr-s4-14b (look SP-1 a, b, d, e; design prod.js:15, :37, :51-52, :57)
  it('SP-1: a draft with nothing open is ONE violet "Ready for release" chip, never Draft + a line; the phone card has no completeness line', () => {
    const view = readFileSync(new URL('./view/StylesListView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("<StatusPill status={data.status} ready={ready} label={ready ? t('list.readyToRelease') : t(`status.${data.status}`)} />")
    expect(view).not.toContain("things === 0 ? <span className=\"fw-st-row-sub\">{t('list.readyToRelease')}")
    expect(view).not.toContain('ReleaseCell')
    const cards = readFileSync(new URL('./view/StyleCards.tsx', import.meta.url), 'utf8')
    expect(cards).toContain('ready={ready}')
    expect(cards).not.toContain('release?.(row)')
    const pill = readFileSync(new URL('./view/status-pill.css', import.meta.url), 'utf8')
    expect(pill).toContain('.nds-pill.fw-pd-st.is-violet')
    expect(pill).toContain('var(--nds-grid-tone-violet-bg)')
  })
  it('SP-1: no word is cut — Product, Type, Status and Sizes wrap and the row grows; every row at least 56 px', () => {
    const view = readFileSync(new URL('./view/StylesListView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('const WRAP = { wrapText: true, autoHeight: true }')
    for (const column of ['product', 'type', 'status', 'sizes']) expect(view, column).toMatch(new RegExp(`${column}: \\{ colId: '${column}'[^\\n]*\\.\\.\\.WRAP \\}`))
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-stl \.fw-st-row-sub \{[^}]*white-space: normal;/)
    expect(css).toMatch(/\.fw-stl \.ag-cell-wrap-text \.fw-st-cell \{[^}]*min-height: 56px;/)
  })
  // owr-s4-15b (look SP-1 phone; design prod.js:51-52 two lines in the Type and the Status cell)
  it('SP-1 phone: the type and the family are two lines, the Draft chip and "n things before release" too — never glued', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-stc-kv dd > \.fw-st-row-sub \{[^}]*display: block;[^}]*white-space: normal;/)
    const cards = readFileSync(new URL('./view/StyleCards.tsx', import.meta.url), 'utf8')
    expect(cards).toContain('<span className="fw-st-row-sub">{say(card.family)}</span>')
    expect(cards).toContain("<span className=\"fw-st-row-sub\">{t('list.things', { count: open })}</span>")
  })
  it('the ticked rows still bring their actions above the table (the frame\'s bar comes back only then)', () => {
    expect(html('selected')).toContain('2 selected')
  })
})

describe('A new product as the design (owb-pd-wf1, O11)', () => {
  it('makes the code from the name, and the next try when it is taken, never past 24 characters', () => {
    expect(codeTry('GIACCA-ADVENTURE-DEMO', 1)).toBe('GIACCA-ADVENTURE-DEMO')
    expect(codeTry('GIACCA-ADVENTURE-DEMO', 2)).toBe('GIACCA-ADVENTURE-DEMO-2')
    expect(codeTry('A-VERY-LONG-PRODUCT-NAME', 9)).toBe('A-VERY-LONG-PRODUCT-NA-9')
    expect(codeTry('ABCDEFGHIJKLMNOPQRSTUV-X', 3)).toBe('ABCDEFGHIJKLMNOPQRSTUV-3')
    for (let n = 1; n <= CODE_TRIES; n++) expect(isStyleCode(codeTry(codeFromName('A very long product name for the winter season'), n)), String(n)).toBe(true)
    expect(isStyleCode(codeFromName('Giacca città'))).toBe(true)
    expect(isStyleCode(codeFromName('  ¿? '))).toBe(false)
  })
})

// ---- owr-s4-f1 (finish row 1; prototype prod.js:55 + :157, core.js:201): the type chips are the factory's own product types ----
describe('owr-s4-f1 the type chips are the factory\'s own product types (data), not a fixed list of kinds', () => {
  const pressed = (page: string, name: string) => new RegExp(`aria-pressed="true"[^>]*>(?:<[^>]+>)*\\s*${name}\\s*<`).test(page)
  it('the list draws one chip per type, by its name; the pressed one is the type in the filter', () => {
    const page = html('owner')
    for (const name of ['Race suit', 'Gloves', 'Hoodie', 'T-shirt', 'Molded part']) expect(page, name).toMatch(new RegExp(`>\\s*${name}\\s*<`))
    expect(pressed(html('filtered'), 'Gloves')).toBe(true)
    expect(pressed(html('owner'), 'Gloves')).toBe(false)
  })
  it('"A new product" offers the same kinds; the API\'s own words for one only while the factory has none', () => {
    const own = [{ id: '00000000-0000-4000-8000-000000000003', name: 'Gloves', productType: 'GLOVES' as const }]
    expect(kindsOffered(own, (kind) => kind)).toEqual(own)
    expect(kindsOffered(null, (kind) => kind)).toEqual([])
    const words = kindsOffered([], (kind) => `word:${kind}`)
    expect(words.map((kind) => kind.name)).toContain('word:JACKET')
    expect(words.some(isOwnKind)).toBe(false)
    expect(own.every(isOwnKind)).toBe(true)
  })
  it('"New from orders": its own number and rows, and each row fills itself; empty: one sentence and what comes here', () => {
    expect(viewQuery('orders')).toEqual({ status: 'DRAFT', fromOrders: true })
    expect(rowsQuery(filtersOf(new URLSearchParams('view=orders')))).toMatchObject({ status: 'ALL', fromOrders: true })
    expect(html('orders')).toContain('New from orders')
    expect(html('orders-none')).toContain('No product of an order waits.')
    expect(html('orders-none', 'it')).toContain('Nessun prodotto di un ordine aspetta.')
  })
  it('the address names a type by its id; a kind word is no type any more', () => {
    expect(isTypeId('00000000-0000-4000-8000-000000000003')).toBe(true)
    expect(isTypeId('JACKET')).toBe(false)
    expect(isTypeId('')).toBe(false)
  })
})

describe('the shop’s products, from the Products page', () => {
  const { model } = designScreen.cases.find((each) => each.model.rows.items !== null)!
  const NONE = { open: 0, orders: 0, drafts: 0, waiting: 0, active: 0, archived: 0 }
  const draw = (over: object, onShop?: () => void) =>
    renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['products', 'list-filters', 'lists', 'ds-words']) }, createElement(StylesListView, { model: { ...model, filters: { ...model.filters, view: 'open', q: '', f: '' }, ...over }, actions: onShop ? { onShop } : {} } as never)))
  const bare = { rows: { items: [], more: false, count: 0, problem: null }, tiles: NONE }

  it('an empty page has the door in its middle, a page with products behind the ⋯, and who may not import has none', () => {
    expect(draw(bare, () => undefined)).toContain('Bring in your shop’s products…')
    expect(draw(bare)).not.toContain('Bring in your shop')
    expect(draw({ tiles: { ...NONE, open: 3 } }, () => undefined)).toContain('aria-label="More"')
    expect(draw({ tiles: { ...NONE, open: 3 } })).not.toContain('aria-label="More"')
  })

  it('it takes the rights that the import asks: to make products, to run an import, to upload its file', () => {
    const all = ['product.styles.manage', 'imports.run', 'files.upload']
    expect(mayBringShop(all)).toBe(true)
    for (const left of all) expect(mayBringShop(all.filter((right) => right !== left)), left).toBe(false)
  })

  it('afterwards riding clothing is asked about first, then protectors and boots, then what no name tells, then what is harmless: no protector stands ticked among mugs', () => {
    const row = (name: string, productType: ProductRow['productType'] = 'OTHER', more: Partial<ProductRow> = {}) => askedOf({ id: name, code: name, name, productType, ppeCategory: 'CATEGORY_II', ...more } as ProductRow)
    const all = [row('Tazza Moto'), row('Protettore spalla livello 2'), row('Giacca Race', 'JACKET'), row('Race Pro 2', 'OTHER', { alsoCalled: 'boots' }), row('Adesivi logo'), row('Tech-Air 5'), row('Stivali Tour')]
    const windows: string[][] = []
    for (let left = all; left.length > 0; ) {
      const together = askedFirst(left)
      windows.push(together.map((one) => one.name))
      left = left.filter((one) => !together.includes(one))
    }
    expect(windows).toEqual([['Giacca Race'], ['Protettore spalla livello 2', 'Race Pro 2 (boots)', 'Stivali Tour'], ['Tech-Air 5'], ['Tazza Moto', 'Adesivi logo']])
    expect(askedFirst([])).toEqual([])
  })

  it('hundreds of changes in a moment are one redraw', () => {
    const page = readFileSync(new URL('./StylesPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('hearing.current ??= setTimeout(')
    expect(page).not.toMatch(/startsWith\('style\.'\)\) setUpdates/)
  })
})
