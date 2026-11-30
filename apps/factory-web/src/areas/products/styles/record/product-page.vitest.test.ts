import { describe, expect, it } from 'vitest'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { DEMO_ROUTE, DEMO_STYLE_ORDERS, demoStyle, recordModel, REVISIONS, StyleDesign } from '../demo/fixtures'
import { demoProtectors } from './protectors/fixtures'
import { protectorsHeld } from './protectors/protectors-model'
import { demoSpec } from './spec/fixtures'
import { cellProblemOf, specHeld } from './spec/spec-model'
import { abilitiesOf, bandPrimaryOf, grainsOf, mayEditDraftParts, mayEditFacts, startRevisionHeld, STYLE_TABS, tabsFor } from '../model'
import { productSheetOf } from '../sheet/sheet-model'
import { readFileSync } from 'node:fs'
import { howItIsMadeOf, howToOf, isSheet, overviewSectionsFor, ridersOf, routeSummaryOf, sheetFileName, sizesAnswerOf, whereUsedOf } from './product-model'

/**
 * owb-pd4 — the product page's rules, written per step (not run: Owner rule, checks at the end).
 * Step 4.2: the tabs per person (design § 5q "Who", prodTabs), the band's ONE main button by right (prodBand), the designer's draft
 * rule (S4 settle 6) and the Product sheet (never a price).
 */

// The rights of the factory-domain templates that touch a product (auth/roles/templates.ts; owb-b-f1d: Sales reads the product's
// Compliance tab with product.compliance.view, never the Compliance area's compliance.certificates.view).
const OWNER = ['product.styles.view', 'product.styles.manage', 'product.bom.view', 'product.bom.manage', 'product.bom.release', 'product.routing.view', 'product.routing.manage', 'costing.view', 'compliance.certificates.view', 'product.drafts.edit', 'money.cost', 'money.price', 'money.margin']
const DESIGNER = ['product.styles.view', 'product.bom.view', 'product.drafts.edit', 'files.read', 'files.upload', 'threads.read']
const SALES = ['product.styles.view', 'costing.view', 'product.compliance.view', 'pricelists.view', 'money.price', 'money.margin']
const PRODUCTION_MANAGER = ['product.styles.view', 'product.styles.manage', 'product.bom.view', 'product.bom.manage', 'product.bom.release', 'product.routing.view', 'product.routing.manage', 'compliance.certificates.view']
const tabsOf = (permissions: string[]) => tabsFor(abilitiesOf(permissions), grainsOf(permissions))

describe('step 4.2 — the tabs per person', () => {
  it('the Owner: all nine, the tab `routing` among them (named "Route")', () => {
    expect(tabsOf(OWNER)).toEqual([...STYLE_TABS])
  })
  it('the designer: Overview, Sizes, Materials, Tech pack, Compliance, Patterns, Versions — no Route, no Cost', () => {
    expect(tabsOf(DESIGNER)).toEqual(['overview', 'sizes', 'bom', 'techpack', 'compliance', 'patterns', 'versions'])
  })
  it('sales: Overview, Sizes, Compliance (its own tab, owb-b-f1d), Versions — no Cost although it reads the costing (no cost grain)', () => {
    expect(tabsOf(SALES)).toEqual(['overview', 'sizes', 'compliance', 'versions'])
    // owb-b-f1d (the Owner's "Narrow it"): the tab reads with product.compliance.view; the Compliance area's links stay shut.
    expect(abilitiesOf(SALES)).toMatchObject({ complianceTab: true, complianceView: false })
    expect(abilitiesOf(DESIGNER)).toMatchObject({ complianceTab: false, complianceView: false })
    expect(abilitiesOf(PRODUCTION_MANAGER)).toMatchObject({ complianceTab: true, complianceView: true })
  })
  it('the production manager: everything but Cost (no money)', () => {
    expect(tabsOf(PRODUCTION_MANAGER)).toEqual(['overview', 'sizes', 'bom', 'routing', 'techpack', 'compliance', 'patterns', 'versions'])
  })
  it('no product read: only the Overview frame (its page says no access)', () => {
    expect(tabsOf([])).toEqual(['overview'])
  })
})

describe('step 4.2 — the band\'s ONE main button by right', () => {
  const style = demoStyle()
  const draft = style.revisions.find((revision) => revision.status === 'DRAFT')!
  const released = style.revisions.find((revision) => revision.status === 'RELEASED')!
  const noDraft = { ...style, revisions: style.revisions.filter((revision) => revision.status !== 'DRAFT') }
  it('Release revision n for product.bom.release on the draft; nothing for the designer there', () => {
    expect(bandPrimaryOf(style, draft, abilitiesOf(OWNER))).toBe('release')
    expect(bandPrimaryOf(style, draft, abilitiesOf(DESIGNER))).toBeNull()
    expect(bandPrimaryOf(style, draft, abilitiesOf(SALES))).toBeNull()
  })
  it('Start revision n without a draft: product.styles.manage, product.bom.manage or the designer\'s product.drafts.edit; never sales', () => {
    expect(bandPrimaryOf(noDraft, released, abilitiesOf(OWNER))).toBe('start')
    expect(bandPrimaryOf(noDraft, released, abilitiesOf(DESIGNER))).toBe('start')
    expect(bandPrimaryOf(noDraft, released, abilitiesOf(SALES))).toBeNull()
    expect(startRevisionHeld(noDraft, abilitiesOf(DESIGNER))).toBeNull()
  })
  it('viewing the released revision while a draft is open: no main button (the draft is where the work happens)', () => {
    expect(bandPrimaryOf(style, released, abilitiesOf(OWNER))).toBeNull()
  })
  it('Take it back on an archived product, for product.styles.manage only', () => {
    const archived = { ...style, status: 'ARCHIVED' as const }
    expect(bandPrimaryOf(archived, released, abilitiesOf(OWNER))).toBe('takeBack')
    expect(bandPrimaryOf(archived, released, abilitiesOf(DESIGNER))).toBeNull()
  })
})

describe('step 4.2 — the designer edits only while the revision is a DRAFT (S4 settle 6)', () => {
  const style = demoStyle()
  const noDraft = { ...style, revisions: style.revisions.filter((revision) => revision.status !== 'DRAFT') }
  it('style facts: while the newest revision is a draft; never on an archived product', () => {
    expect(mayEditFacts(style, abilitiesOf(DESIGNER))).toBe(true)
    expect(mayEditFacts(noDraft, abilitiesOf(DESIGNER))).toBe(false)
    expect(mayEditFacts({ ...style, status: 'ARCHIVED' }, abilitiesOf(OWNER))).toBe(false)
    expect(mayEditFacts(noDraft, abilitiesOf(OWNER))).toBe(true)
    expect(mayEditFacts(style, abilitiesOf(SALES))).toBe(false)
  })
  it('the draft parts (size table, how to measure, protectors): the BOM right or the designer\'s', () => {
    expect(mayEditDraftParts(abilitiesOf(DESIGNER))).toBe(true)
    expect(mayEditDraftParts(abilitiesOf(SALES))).toBe(false)
    expect(abilitiesOf(DESIGNER).draftsEdit).toBe(true)
    expect(abilitiesOf(DESIGNER).release).toBe(false)
    expect(abilitiesOf(DESIGNER).manage).toBe(false)
  })
})

describe('step 4.2 — the Product sheet', () => {
  // owr-s4-6 (C4; prototype prod.js:180): the press downloads the API's PDF at once, named as the API names it; the print view stays
  // for an old link. Moved from "opens the print view in a new tab" (the band's and Design's links are buttons now).
  it('downloads the PDF at once as "<Name>-product-sheet.pdf" — the band and Overview › Design alike; the print view stays for an old link', () => {
    expect(sheetFileName('Race suit No. 8')).toBe('Race-suit-No-8-product-sheet.pdf')
    expect(isSheet(new URLSearchParams('sheet=1&print=1'))).toBe(true)
    expect(isSheet(new URLSearchParams('tab=overview'))).toBe(false)
    const band = readFileSync(new URL('./view/StyleRecordView.tsx', import.meta.url), 'utf8')
    const overview = readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')
    for (const source of [band, overview]) {
      expect(source).toContain('onClick={() => actions?.onSheet?.()}')
      expect(source).not.toContain('sheetHref')
      expect(source).not.toContain('target="_blank"')
    }
    const container = readFileSync(new URL('./StyleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('productSheetPdf(api, style.id, revisionId)')
    expect(container).toContain("toast(t('notice.sheetDownloaded', { name }), 'success')")
    expect(container).toContain("toast(t('notice.sheetFailed'), 'danger')")
    const api = readFileSync(new URL('../api.ts', import.meta.url), 'utf8')
    expect(api).toContain('`/product/styles/${enc(styleId)}/sheet.pdf`')
  })
  it('the sheet model has no price, cost or margin key, whoever opens it', () => {
    const sheet = productSheetOf({ style: demoStyle(), gallery: null, material: 'Cowhide', locale: 'en' })
    const keys: string[] = []
    const walk = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(walk)
      else if (value && typeof value === 'object')
        for (const [key, inner] of Object.entries(value)) {
          keys.push(key)
          walk(inner)
        }
    }
    walk(sheet)
    expect(keys.filter((key) => /price|cost|margin|amount|total/i.test(key))).toEqual([])
    expect(JSON.stringify(sheet)).not.toMatch(/€|EUR/)
    expect(sheet.code).toBe('DEMO-JKT-01')
    // owb-pd-lm2 (A7, prodSheetSvg): the six facts in the prototype's order; no size table, no protectors on the page.
    expect(sheet.facts.map((fact) => fact.label)).toEqual(['sheet.type', 'sheet.family', 'sheet.sizes', 'sheet.material', 'sheet.protection', 'sheet.revisionLabel'])
    expect(sheet.facts.find((fact) => fact.label === 'sheet.material')?.value).toEqual({ text: 'Cowhide' })
    expect(productSheetOf({ style: demoStyle(), gallery: null, material: null, locale: 'en' }).facts.map((fact) => fact.label)).not.toContain('sheet.material')
    expect(Object.keys(sheet).sort()).toEqual(['code', 'facts', 'name', 'pictures'])
  })
})

describe('step 4.3 — the Overview in the section kit, per person', () => {
  it('the sections in the prototype\'s order; Agreed prices for every reader (the amount with the price grain only); Where it is used only with an orders read', () => {
    expect(overviewSectionsFor(abilitiesOf(OWNER), { orders: true })).toEqual(['design', 'facts', 'sizes', 'release', 'prices', 'made', 'used', 'variants'])
    expect(overviewSectionsFor(abilitiesOf(DESIGNER), { orders: true })).toContain('prices')
    expect(overviewSectionsFor(abilitiesOf(OWNER), { orders: false })).not.toContain('used')
    expect(overviewSectionsFor(abilitiesOf([]), { orders: true })).toEqual([])
    // "Variants and markets" is ONE closed section, the last one (S4 settle 12).
    expect(overviewSectionsFor(abilitiesOf(OWNER), { orders: true }).at(-1)).toBe('variants')
  })
  it('How it is made has no minutes: department chips in the route\'s order, from the summary only', () => {
    const route = howItIsMadeOf(DEMO_ROUTE)
    expect(route.map((dept) => dept.no)).toEqual([1, 2, 4, 5, 6])
    expect(route.map((dept) => dept.shortName)).toEqual(['Pattern', 'Cutting', 'Stitching', 'Quality', 'Packing'])
    expect(JSON.stringify(route)).not.toMatch(/minute/i)
    expect(howItIsMadeOf(null)).toEqual([])
    expect(routeSummaryOf({ routeSummary: [] })).toBeNull()
    // An answer without a summary (an older API): the field left out.
    expect(routeSummaryOf({} as NonNullable<Parameters<typeof routeSummaryOf>[0]>)).toBeNull()
    const html = textOf(renderView(StyleDesign, recordModel('sales'), 'en'))
    expect(html).toContain('How it is made')
    expect(html).toContain('Stitching')
    expect(html).not.toMatch(/\d+(?:[.,]\d+)? ?min\b/)
  })
  it('Where it is used: one row per open order with its pieces; empty — one plain line', () => {
    const rows = whereUsedOf(DEMO_STYLE_ORDERS.lines)
    expect(rows.map((row) => row.orderNumber)).toEqual(['SO-2026-0158', 'SO-2026-0152', 'SO-2026-0141'])
    expect(rows.find((row) => row.orderNumber === 'SO-2026-0141')?.pieces).toBe(30)
    expect(whereUsedOf([])).toEqual([])
    const empty = textOf(renderView(StyleDesign, recordModel('owner', { orders: { status: 'ready', value: { lines: [], totals: { openOrders: 0, openPieces: 0 } } } }), 'en'))
    expect(empty).toContain('No open order uses it yet.')
    const designer = textOf(renderView(StyleDesign, recordModel('designer'), 'en'))
    expect(designer).not.toContain('Where it is used')
    // owb-pd-lm2 (A4): the price card is there for every reader; without the price grain it says so, with no amount.
    expect(designer).toContain('Prices are not in your role.')
  })
  it('the Overview never shows money without its grain: no agreed price for the production manager or the designer', () => {
    for (const role of ['production', 'designer'] as const) expect(renderView(StyleDesign, recordModel(role), 'en'), role).not.toContain('€')
  })
})

describe('step 4.4 — the Sizes tab', () => {
  it('a frozen (released) revision shows no field to type in — for the manager and for the designer alike', () => {
    const released = demoSpec({ revision: 'released' })
    expect(specHeld(released, { manage: true })).toBe('spec.held.frozen')
    expect(specHeld(released, { manage: mayEditDraftParts(abilitiesOf(DESIGNER)) })).toBe('spec.held.frozen')
    expect(specHeld(demoSpec(), { manage: mayEditDraftParts(abilitiesOf(DESIGNER)) })).toBeNull()
    expect(specHeld(demoSpec(), { manage: mayEditDraftParts(abilitiesOf(SALES)) })).toBe('spec.held.noManage')
    expect(protectorsHeld(demoProtectors({ revision: REVISIONS.find((revision) => revision.status !== 'DRAFT') }), true)).toBe('protectors.held.frozen')
  })
  it('a size value of 0 mm or less is refused with words; a positive one passes', () => {
    expect(cellProblemOf('0')).toBe('spec.problem.nominal')
    expect(cellProblemOf('-4')).toBe('spec.problem.nominal')
    expect(cellProblemOf('520')).toBeNull()
    expect(cellProblemOf(null)).toBeNull()
  })
  it('the riders\' sheets come from the orders read: one row per made-to-measure line, the missing ones first', () => {
    const rows = ridersOf(DEMO_STYLE_ORDERS.lines)
    expect(rows.map((row) => [row.orderNumber, row.state])).toEqual([
      ['SO-2026-0158', 'MISSING'],
      ['SO-2026-0152', 'FILE'],
    ])
    expect(ridersOf(DEMO_STYLE_ORDERS.lines.filter((line) => line.measurement === null))).toEqual([])
  })
  it('how to measure: one sentence per point in the spec\'s order, the archived points left out', () => {
    const rows = howToOf(demoSpec().points, 'en')
    expect(rows.length).toBe(demoSpec().points.filter((point) => point.status !== 'ARCHIVED').length)
    expect(rows.every((row) => typeof row.name === 'string' && row.name.length > 0)).toBe(true)
  })
  it('the Sizes answer: the range and its base, made to measure, or none yet', () => {
    expect(sizesAnswerOf({ sizes: ['S', 'M', 'L', 'XL', 'XXL'], baseSize: 'L', mtmAllowed: false })).toEqual({ key: 'sizes.answer.range', params: { from: 'S', to: 'XXL', base: 'L' } })
    expect(sizesAnswerOf({ sizes: [], baseSize: null, mtmAllowed: true })).toEqual({ key: 'sizes.answer.mtm' })
    expect(sizesAnswerOf({ sizes: [], baseSize: null, mtmAllowed: false })).toEqual({ key: 'sizes.answer.none' })
  })
  // owb-pd-lm3 (look match A5): How it is sized · Sizes · Base size are chips — held (disabled, with why) for who reads only.
  it('sales reads the tab and presses nothing: the size chips are held; the owner\'s are not', () => {
    const sizesPart = (html: string) => {
      const from = html.indexOf('id="pd-sizes-range"')
      const next = html.indexOf('<section', from + 1)
      return html.slice(from, next < 0 ? undefined : next)
    }
    const html = renderView(StyleDesign, recordModel('sales', { tab: 'sizes' }), 'en')
    expect(textOf(html)).toContain('How it is sized')
    expect(sizesPart(html)).toContain('disabled=""')
    expect(html).not.toContain('role="switch"')
    const owner = renderView(StyleDesign, recordModel('owner', { tab: 'sizes' }), 'en')
    expect(textOf(owner)).toContain('How it is sized')
    expect(sizesPart(owner)).not.toContain('disabled=""')
  })
})

// owb-b-wf1 (walk fix, WALK.md "Known not done yet" 11-29): a reader of the product WITHOUT the Compliance tab's right (the designer: no
// compliance.certificates.view, no product.compliance.view) opens the tab and reads WHY — never "Reading compliance…" forever. The page
// starts the tab's read only with `complianceTab` (StyleRecord.tsx), so the part stays 'idle' for this reader; the view must not wait on it.
// The read is never widened: the designer's Compliance stays shut here (owr- D11 gives the designer the right later, in owr-b-2).
describe('walk fix wf1 — the Compliance tab without its right says why, it never spins', () => {
  it('the designer: the tab shows, its body is the held words, no spinner and no busy card', () => {
    const can = abilitiesOf(DESIGNER)
    expect(can.complianceTab).toBe(false)
    expect(tabsFor(can, grainsOf(DESIGNER))).toContain('compliance')
    const html = renderView(StyleDesign, recordModel('designer', { tab: 'compliance', compliance: { status: 'idle' } }), 'en')
    const text = textOf(html)
    expect(text).toContain('Your role does not read the certificates yet.')
    expect(text).not.toContain('Reading compliance')
    expect(html).not.toContain('aria-busy="true"')
  })
  it('Sales (product.compliance.view) still gets the tab body: it waits for its read, then draws it', () => {
    const loading = textOf(renderView(StyleDesign, recordModel('sales', { tab: 'compliance', compliance: { status: 'loading' } }), 'en'))
    expect(loading).toContain('Reading compliance')
    expect(loading).not.toContain('Your role does not read the certificates yet.')
    // owr-s4-8 (G4, the pin moved to the design's face): the face (answer line, Protection class, Label) draws at once from the product;
    // only today's parts in the closed "More" wait for the tab's read.
    expect(loading).toContain('CE class A. The label goes on each piece.')
    expect(loading).toContain('Protection class')
  })
})
