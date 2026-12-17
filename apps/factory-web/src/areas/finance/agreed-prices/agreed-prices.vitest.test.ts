import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { NS } from '../../../lib/agreed-grid/model'
import { EMPTY_SHEET, OFFICE_READ, SEED_SHEET } from '../../../lib/agreed-grid/fixtures'
import { ALSO_NEEDS, DECLARED_PAGES, OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { runOfficeAct, type OfficeAgreedRead } from './api'
import { FinancePageHead } from './FinancePageHead'
import { CustomerChips } from '../../../lib/agreed-grid/view/CustomerChips'
import { PricesShut } from '../../../lib/agreed-grid/view/PricesShut'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { AGREED_EVENT, PRICES_BY_CUSTOMER_PATH, headYear, keepAdded, officeDoorOf, pressedCustomer, shownSheets, wholeSheet, withCustomer, withKept, withSheet } from './model'
import { AGREED_PRICE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'

/**
 * owr-s4-3 step 3.2 — Finance › Agreed prices: who opens it (the price right = pricelists.view AND the price grain; Sam of Sales holds the
 * first without the second, Dina the designer neither: the shut page, and NO read), the chips' cards, each act through its office route,
 * the page's words. Look rows A1–A7, A12–A13.
 */

const en = createTranslator('en', catalogueFor('en', NS, 'office'))
const it_ = createTranslator('it', catalogueFor('it', NS, 'office'))

/** A client that records each call and answers what the test gives it. */
function recording(answer: unknown): { api: ApiClient; calls: Array<{ method: string; path: string; body: unknown; query: unknown }> } {
  const calls: Array<{ method: string; path: string; body: unknown; query: unknown }> = []
  const request = async (method: string, path: string, options?: { body?: unknown; query?: unknown }) => {
    calls.push({ method, path, body: options?.body, query: options?.query })
    return answer
  }
  const api = {
    request,
    get: (path: string, options?: { body?: unknown; query?: unknown }) => request('GET', path, options),
    post: (path: string, options?: { body?: unknown; query?: unknown }) => request('POST', path, options),
  } as unknown as ApiClient
  return { api, calls }
}

const OTTO = ['pricelists.view', 'pricelists.manage', 'money.price', 'money.cost']
const SAM = ['pricelists.view', 'orders.view', 'orders.manage']
const DINA = ['product.styles.view', 'sales.samples.view']
const READER = ['pricelists.view', 'money.price']

describe('owr-s4-3 3.2 — who opens Finance › Agreed prices', () => {
  it('Otto (price right + pricelists.manage) opens it and types; a reader with the grain reads only', () => {
    expect(officeDoorOf(OTTO)).toEqual({ open: true, may: { price: true, yes: false, ask: false } })
    expect(officeDoorOf(READER)).toEqual({ open: true, may: { price: false, yes: false, ask: false } })
  })

  it('Sam (pricelists.view without the price grain) and Dina get the shut page (A7)', () => {
    expect(officeDoorOf(SAM).open).toBe(false)
    expect(officeDoorOf(DINA).open).toBe(false)
    expect(officeDoorOf(['pricelists.manage', 'money.price']).open).toBe(false)
  })

  it('the shut page makes no read: the door decides before the part that reads is mounted', () => {
    const source = readFileSync(new URL('./AgreedPricesPage.tsx', import.meta.url), 'utf8')
    const door = source.slice(source.indexOf('function Door()'), source.indexOf('function Open('))
    expect(door).toContain('if (!door.open)')
    expect(door).toContain('<PricesShut door="office" />')
    expect(door.indexOf('<PricesShut')).toBeLessThan(door.indexOf('<Open '))
    expect(door).not.toContain('readAgreed(')
    expect(source.slice(source.indexOf('function Open('))).toContain('readAgreed(api')
  })

  it('the nav row’s money gate (BASE owr-b-2): pricelists.view AND the price grain; the address is built (flipped at owr-s4-2’s land)', () => {
    expect(ALSO_NEEDS['finance-agreed-prices']).toContain('money.price')
    // owr-s4-2's land flipped it (moved pin: it was declared until then).
    expect(OFFICE_PAGES.has('/finance/agreed-prices')).toBe(true)
    expect(DECLARED_PAGES.has('/finance/agreed-prices')).toBe(false)
  })
})

describe('owr-s4-3 3.2 — the cards on screen', () => {
  const read = OFFICE_READ as OfficeAgreedRead

  it('the cards are the read’s (A1); N33: products picked keep their own rows of a card, its counts and its choices', () => {
    expect(shownSheets(read, '', {}).map((sheet) => sheet.party.name)).toEqual(['Seed Racing', 'Apex Moto Club', 'Volta Riders', 'Northline'])
    const id = '0190f0e2-6666-7000-8000-0000000000aa'
    const own = { ...SEED_SHEET, rows: [{ ...SEED_SHEET.rows[0]!, styleId: id }, ...SEED_SHEET.rows.slice(1)] }
    const [card] = shownSheets({ ...read, sheets: [own] }, `product:${id}`, {})
    expect(card!.rows).toEqual([own.rows[0]])
    expect(card!.counts.agreed).toBe(own.rows[0]!.cells.filter((cell) => cell.state === 'AGREED').length)
    expect(wholeSheet({ ...read, sheets: [own] }, card!)).toBe(own)
    // a row just added stays in sight under the filter
    const answered = { ...own, rows: [...own.rows, { ...own.rows[1]!, styleId: 'st-new' }] }
    expect(shownSheets({ ...read, sheets: [own] }, `product:${id}`, keepAdded({}, own, answered))[0]!.rows.map((row) => row.styleId)).toEqual([id, 'st-new'])
  })

  it('a write’s answer replaces only its customer’s sheet, and only that year’s', () => {
    const changed = { ...EMPTY_SHEET, counts: { agreed: 1, offers: 0, asks: 0 } }
    const after = withSheet(read, changed)
    expect(after.sheets[1]).toBe(changed)
    expect(after.sheets[0]).toBe(read.sheets[0])
    expect(withSheet(read, { ...changed, year: changed.year - 1 }).sheets).toEqual(read.sheets)
  })
})

describe('owr-s4-3 3.2 — each act through its office route (server A Shape)', () => {
  const ref = { styleId: 'st-suit', materialValueId: 'mv-kangaroo' }

  it('a price: PUT /pricing/agreed/cells with the cell and its version', async () => {
    const { api, calls } = recording({ sheet: SEED_SHEET })
    const answer = await runOfficeAct(api, SEED_SHEET, { kind: 'price', ref, stepId: 'c1-s1', price: '500.00', version: 1 })
    expect(answer.count).toBe(1)
    expect(calls).toEqual([{ method: 'PUT', path: '/pricing/agreed/cells', body: { partyId: 'party-c1', year: 2027, ref, stepId: 'c1-s1', price: '500.00', version: 1 }, query: undefined }])
  })

  it('the steps: a new one, its end, taken out (DELETE with its version)', async () => {
    const { api, calls } = recording({ sheet: SEED_SHEET })
    await runOfficeAct(api, SEED_SHEET, { kind: 'stepAdd' })
    await runOfficeAct(api, SEED_SHEET, { kind: 'stepUpTo', stepId: 'c1-s1', upTo: 40, version: 1 })
    await runOfficeAct(api, SEED_SHEET, { kind: 'stepOut', stepId: 'c1-s2', version: 3 })
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['POST', '/pricing/agreed/steps'],
      ['PUT', '/pricing/agreed/steps/c1-s1'],
      ['DELETE', '/pricing/agreed/steps/c1-s2'],
    ])
    expect(calls[0]!.body).toEqual({ partyId: 'party-c1', year: 2027 })
    // owr-s4-29 (F1): a step names the sheet it was read on (a step of a year never started is not stored yet)
    expect(calls[1]!.body).toEqual({ upTo: 40, version: 1, partyId: 'party-c1', year: 2027 })
    expect(calls[2]!.query).toEqual({ version: 3, partyId: 'party-c1', year: 2027 })
  })

  it('a new row, the percent (its count = changed), the asked prices agreed (its count = agreed)', async () => {
    const row = recording({ sheet: SEED_SHEET })
    await runOfficeAct(row.api, SEED_SHEET, { kind: 'rowAdd', ref })
    expect(row.calls[0]).toMatchObject({ method: 'POST', path: '/pricing/agreed/rows', body: { partyId: 'party-c1', year: 2027, ref } })
    const pct = recording({ changed: 6, sheet: SEED_SHEET })
    expect((await runOfficeAct(pct.api, SEED_SHEET, { kind: 'percent', refs: [ref], pct: '5' })).count).toBe(6)
    expect(pct.calls[0]).toMatchObject({ method: 'POST', path: '/pricing/agreed/percent', body: { partyId: 'party-c1', year: 2027, refs: [ref], pct: '5' } })
    const accept = recording({ agreed: 1, sheet: SEED_SHEET })
    expect((await runOfficeAct(accept.api, SEED_SHEET, { kind: 'accept', askIds: ['ask-1'], bulk: false })).count).toBe(1)
    expect(accept.calls[0]).toMatchObject({ method: 'POST', path: '/pricing/agreed/asks/accept', body: { partyId: 'party-c1', askIds: ['ask-1'] } })
  })

  it('the office never says yes for the customer, nor asks itself a price', async () => {
    const { api, calls } = recording({ sheet: SEED_SHEET })
    await expect(runOfficeAct(api, SEED_SHEET, { kind: 'yes', cells: [], scope: 'all' })).rejects.toThrow()
    await expect(runOfficeAct(api, SEED_SHEET, { kind: 'ask', cells: [], wish: null, bulk: true })).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('owr-s4-3 3.2 — the page’s words and its live hint', () => {
  it('the title carries the read’s year; the note and its ghost button are the office’s (A1)', () => {
    expect(en('page.title', { year: 2027 })).toBe('Agreed prices 2027')
    expect(it_('page.title', { year: 2027 })).toBe('Prezzi concordati 2027')
    expect(en('note.title')).toBe('One price for a product in a material, for each quantity step.')
    expect(en('note.body.office')).toBe('An order line takes the price of its quantity by itself. You can still type another price on one line.')
    expect(en('note.prices.office')).toBe('Prices by customer')
    expect(PRICES_BY_CUSTOMER_PATH).toBe('/finance/prices-by-customer')
    expect(en('foot.lock.office')).toBe('You type the prices and the steps. A new price waits for the customer’s yes. Confirmed orders keep their price.')
  })

  it('the page order: the filter bar, the customer buttons, then the note, then one card per customer; reads again on agreed_price.changed', () => {
    const source = readFileSync(new URL('./AgreedPricesPage.tsx', import.meta.url), 'utf8')
    const open = source.slice(source.indexOf('function Open('))
    expect(open.indexOf('<ListFilterBar')).toBeLessThan(open.indexOf('<BarCustomers filter={bar} />'))
    expect(open.indexOf('<BarCustomers')).toBeLessThan(open.indexOf('<AgreedNote'))
    expect(open.indexOf('<AgreedNote')).toBeLessThan(open.indexOf('<AgreedGrid'))
    expect(AGREED_EVENT).toBe('agreed_price.changed')
    expect(open).toContain('change.type === AGREED_EVENT && later()')
  })
})

describe('N33 — the customer buttons are a fast way into the bar’s Customer field', () => {
  const [one, two] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
  const pressed = (term: string) => pressedCustomer({ spec: AGREED_PRICE_FILTERS, term })

  it('one press puts that one customer in the field, in place of those it held; "All customers" empties it; the other fields stay', () => {
    expect(withCustomer('', one)).toBe(`customer:${one}`)
    expect(withCustomer(`customer:${one},${two};year:2027`, two)).toBe(`customer:${two};year:2027`)
    expect(withCustomer(`customer:${one};year:2027`, null)).toBe('year:2027')
    expect(withCustomer(`customer:${one}`, null)).toBe('')
  })

  it('a button is pressed only while the field holds exactly that customer; with several none is, not even "All customers"', () => {
    expect(pressed('year:2027')).toBeNull()
    expect(pressed(`customer:${one};year:2027`)).toBe(one)
    expect(pressed(`customer:${one},${two}`)).toBe('')
    const chips = (term: string) => render(createElement(CustomerChips, { customers: [{ id: one, name: 'Seed Racing' }, { id: two, name: 'Volta Riders' }], chosen: pressed(term), onChoose: () => undefined }))
    const count = (html: string) => html.split('aria-pressed="true"').length - 1
    expect(count(chips(''))).toBe(1)
    expect(count(chips(`customer:${one}`))).toBe(1)
    expect(count(chips(`customer:${one},${two}`))).toBe(0)
  })

  it('the buttons keep no choice of their own: what is pressed and what a press writes is the bar’s term', () => {
    const source = readFileSync(new URL('./BarCustomers.tsx', import.meta.url), 'utf8')
    expect(source).toContain('chosen={pressedCustomer(filter)} onChoose={(id) => filter.onTerm(withCustomer(filter.term, id))}')
    expect(source.split('useState').length - 1).toBe(2) // the import and the customers read
  })
})

describe('owr-s4-10 — the page head (A7)', () => {
  it('the shut page and the first read title the page with the day’s year (never a bare "Agreed prices")', () => {
    const source = readFileSync(new URL('./AgreedPricesPage.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('titleNoYear')
    expect(source).toContain("<FinancePageHead title={t('page.title', { year: new Date().getFullYear() })} />")
    // gh-s4 (glitch hunt AP-7): the read's head names the year its cards show (headYear), not today's.
    expect(source).toContain("<FinancePageHead title={t('page.title', { year: value ? headYear(value, sheets) : new Date().getFullYear() })} />")
  })

  it('a shell with no band row (Dina: no Finance page) still shows the title, on top of the page', () => {
    const html = render(createElement(FinancePageHead, { title: 'Agreed prices 2026' }))
    expect(html).toContain('fw-agr-band')
    expect(textOf(html)).toContain('Agreed prices 2026')
  })

  it('owr-s4-13 (look S4 K7, lead 14): the title stands alone in the band row — no area word "Finance" beside it (A1, A7, P8), as the design', () => {
    const source = readFileSync(new URL('./FinancePageHead.tsx', import.meta.url), 'utf8')
    expect(source).toContain('createPortal(<DetailHeader dense title={title} status={slot.status} />, slot.element)')
    expect(source).not.toContain('meta=')
    expect(source).not.toContain('nav.finance.area')
    expect(source).not.toContain("useT('shell')")
    expect(textOf(render(createElement(FinancePageHead, { title: 'Agreed prices 2026' })))).toBe('Agreed prices 2026')
  })
})

describe('owr-s4-14a — Dina’s head is the page’s band row (look S4 A7, P13)', () => {
  const css = readFileSync(new URL('../../../lib/agreed-grid/agreed-grid.css', import.meta.url), 'utf8')
  const shell = readFileSync(new URL('../../../shell/office/office-shell.css', import.meta.url), 'utf8')

  it('with no band row in the shell, the head is drawn with the shell’s band row parts (the DS band around the same dense head) — never a box of its own', () => {
    const html = render(createElement(FinancePageHead, { title: 'Agreed prices 2026' }))
    expect(html).toMatch(/^<div class="nds-workspace-subheader fw-agr-band"><div class="nds-workspace-subheader-main"><div class="nds-detailhdr[^"]*dense/)
    expect(textOf(html)).toBe('Agreed prices 2026')
  })

  it('it runs from the rail’s edge to the right edge right under the top bar: it steps out of the page’s gutter (the shell’s own padding) and stays on top', () => {
    expect(css).toMatch(/\.fw-agr-band \{\n\s+position: sticky;\n\s+top: 0;\n\s+z-index: var\(--nds-z-sticky\);\n\s+min-width: 0;\n\s+margin: calc\(-1 \* var\(--nds-space-24\)\) calc\(-1 \* var\(--nds-space-30\)\) var\(--nds-space-24\);/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{\n\s+\.fw-agr-band \{\n\s+margin: calc\(-1 \* var\(--nds-space-12\)\) calc\(-1 \* var\(--nds-space-16\)\) var\(--nds-space-12\);/)
    // the gutter it steps out of: the shell's page padding (desktop 24 / 30, under 720 px 12 / 16) — the two stay in step
    expect(shell).toMatch(/\.fw-office-main \{\n\s+flex: 1 0 auto;\n\s+padding: var\(--nds-space-24\) var\(--nds-space-30\) /)
    expect(shell).toMatch(/@media \(max-width: 719px\) \{[\s\S]*\.fw-office-main \{\n\s+padding: var\(--nds-space-12\) var\(--nds-space-16\) /)
  })
})

describe('owr-s4-15a — the shut Finance pages wear the design’s flat card (look S4 K12, A7 / P13: Sam, Dina)', () => {
  const css = readFileSync(new URL('../../../lib/agreed-grid/agreed-grid.css', import.meta.url), 'utf8')

  it('Agreed prices and Prices by customer draw the ONE shut card (office words) — flat as the design’s lockPage, never the DS card’s deep shadow', () => {
    for (const page of ['./AgreedPricesPage.tsx', '../prices-by-customer/PricesByCustomerPage.tsx']) {
      expect(readFileSync(new URL(page, import.meta.url), 'utf8'), page).toContain('<PricesShut door="office" />')
    }
    const html = render(createElement(PricesShut, { door: 'office' }))
    expect(html).toMatch(/^<div class="fw-agr-shut">/)
    expect(textOf(html)).toBe('You may not open the prices. Only a person who may see prices opens this page. Ask your admin if you need it.')
    const card = css.slice(css.indexOf('.fw-agr-shut {'), css.indexOf('}', css.indexOf('.fw-agr-shut {')))
    expect(card).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.05), 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.04);')
    expect(card).not.toContain('--nds-shadow-card')
    expect(css).toMatch(/\.fw-agr-shut \.nds-empty \{[^}]*text-align: start;/)
  })
})

// gh-s4 (glitch hunt AP-3, AP-7): a row "Add this product" made vanished at the next read of its customer (never stored until a price is
// typed); the head said today's year while the cards showed and saved another.
describe('gh-s4 — the office page keeps a just-added row and names the cards\' year', () => {
  const added = { ...SEED_SHEET.rows[0]!, styleId: 'st-new', materialValueId: 'mv-new', product: { code: 'NEW-1', name: 'New suit (made up)', picture: null }, linesUsing: 0, cells: SEED_SHEET.steps.map((step) => ({ stepId: step.id, priceId: null, price: null, state: null, ask: null, version: null })) }
  const answered = { ...SEED_SHEET, rows: [...SEED_SHEET.rows, added] }

  it('AP-3: keeps the added row under every read until the sheet holds it, its cells empty for the steps as they are', () => {
    const kept = keepAdded({}, SEED_SHEET, answered)
    const reread = withKept(SEED_SHEET, kept)
    expect(reread.rows).toHaveLength(SEED_SHEET.rows.length + 1)
    expect(reread.rows.at(-1)).toMatchObject({ styleId: 'st-new', materialValueId: 'mv-new' })
    expect(reread.rows.at(-1)!.cells.every((cell) => cell.price === null && cell.ask === null)).toBe(true)
    // A price landed: the sheet holds the row, it is not put back twice.
    const priced = { ...answered, rows: [...SEED_SHEET.rows, { ...added, cells: added.cells.map((cell, index) => (index === 0 ? { ...cell, price: '500.00', state: 'OFFER' as const, version: 1 } : cell)) }] }
    expect(withKept(priced, kept).rows).toHaveLength(SEED_SHEET.rows.length + 1)
    // Another customer or year: untouched.
    expect(withKept({ ...SEED_SHEET, year: 2026 }, kept)).toEqual({ ...SEED_SHEET, year: 2026 })
  })

  it('AP-7: the head names the year the cards show; mixed years fall back to the read\'s', () => {
    const read = OFFICE_READ as unknown as OfficeAgreedRead
    expect(headYear({ ...read, year: 2028 }, [SEED_SHEET])).toBe(2027)
    expect(headYear({ ...read, year: 2028 }, [SEED_SHEET, { ...SEED_SHEET, year: 2026 }])).toBe(2028)
  })
})
