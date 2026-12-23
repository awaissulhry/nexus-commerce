import { describe, expect, it } from 'vitest'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { DEMO_ROUTE, DEMO_STYLE_ORDERS, demoStyle, recordModel, REV, REVISIONS, StyleDesign } from '../demo/fixtures'
import { demoProtectors } from './protectors/fixtures'
import { protectorsHeld } from './protectors/protectors-model'
import { demoSpec } from './spec/fixtures'
import { cellProblemOf, specHeld } from './spec/spec-model'
import { abilitiesOf, bandPrimaryOf, grainsOf, mayEditDraftParts, mayEditFacts, mayEditSizes, startRevisionHeld, STYLE_TABS, tabsFor, STRIP_TABS, stripTabOf, placeOfTab, mayStartByHand } from '../model'
import { productSheetOf } from '../sheet/sheet-model'
import { existsSync, readFileSync } from 'node:fs'
import * as productModel from './product-model'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { ApiError } from '../../../../lib/api/errors'
import { LIMITED_RETRY_MAX_MS, LIMITED_RETRY_MS, readOnceMore } from '../problems'
import { LOCALES } from '../../../../lib/i18n/locales'
import { beforeReleaseRows, howItIsMadeOf, howToOf, materialWordsOf, overviewSectionsFor, ridersOf, routeSummaryOf, sheetFileName, sizesAnswerOf, summaryRowsOf, usedRowsOf } from './product-model'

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
  const stripOf = (permissions: string[]) => STRIP_TABS.filter((tab) => tabsOf(permissions).includes(tab))
  it('the Owner: all six, and every part of them', () => {
    expect(tabsOf(OWNER)).toEqual([...STYLE_TABS])
    expect(stripOf(OWNER)).toEqual(['overview', 'sizes', 'made', 'papers', 'cost', 'versions'])
  })
  it('the designer: five tabs, no Cost; of how it is made, not the route in full', () => {
    expect(stripOf(DESIGNER)).toEqual(['overview', 'sizes', 'made', 'papers', 'versions'])
    expect(tabsOf(DESIGNER)).toEqual(['overview', 'sizes', 'made', 'papers', 'bom', 'techpack', 'compliance', 'patterns', 'versions'])
  })
  it('a part stands under its tab; Papers opens on the certificates, or on the tech pack for who may not read them', () => {
    for (const part of ['bom', 'routing', 'patterns'] as const) expect(stripTabOf(part), part).toBe('made')
    for (const part of ['compliance', 'techpack'] as const) expect(stripTabOf(part), part).toBe('papers')
    for (const tab of STRIP_TABS) expect(stripTabOf(tab), tab).toBe(tab)
    expect(placeOfTab('papers', abilitiesOf(OWNER))).toBe('compliance')
    expect(placeOfTab('papers', abilitiesOf(SALES))).toBe('compliance')
    expect(placeOfTab('papers', abilitiesOf(DESIGNER))).toBe('techpack')
  })
  it('sales: Overview, Sizes, Compliance (its own tab, owb-b-f1d), Versions — no Cost although it reads the costing (no cost grain)', () => {
    expect(tabsOf(SALES)).toEqual(['overview', 'sizes', 'papers', 'compliance', 'versions'])
    // owb-b-f1d (the Owner's "Narrow it"): the tab reads with product.compliance.view; the Compliance area's links stay shut.
    expect(abilitiesOf(SALES)).toMatchObject({ complianceTab: true, complianceView: false })
    expect(abilitiesOf(DESIGNER)).toMatchObject({ complianceTab: false, complianceView: false })
    expect(abilitiesOf(PRODUCTION_MANAGER)).toMatchObject({ complianceTab: true, complianceView: true })
  })
  it('the production manager: everything but Cost (no money)', () => {
    expect(tabsOf(PRODUCTION_MANAGER)).toEqual(['overview', 'sizes', 'made', 'papers', 'bom', 'routing', 'techpack', 'compliance', 'patterns', 'versions'])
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
  it('Order it on a product in use, for who takes orders; nobody else has a main button there', () => {
    expect(bandPrimaryOf(noDraft, released, abilitiesOf([...SALES, 'orders.manage']))).toBe('order')
    expect(bandPrimaryOf(noDraft, released, abilitiesOf(DESIGNER))).toBeNull()
    expect(bandPrimaryOf(noDraft, released, abilitiesOf(SALES))).toBeNull()
    expect(bandPrimaryOf({ ...noDraft, revisions: [] }, null, abilitiesOf([...OWNER, 'orders.manage']))).toBeNull()
  })
  it('a version by hand is in the menu, while none is started: product.styles.manage, product.bom.manage or the designer\'s product.drafts.edit; never sales', () => {
    expect(mayStartByHand(noDraft, abilitiesOf(OWNER))).toBe(true)
    expect(mayStartByHand(noDraft, abilitiesOf(DESIGNER))).toBe(true)
    expect(mayStartByHand(noDraft, abilitiesOf(SALES))).toBe(false)
    expect(mayStartByHand(style, abilitiesOf(OWNER))).toBe(false)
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
  // owr-s4-f10 (finish walk W4; prototype prod.js:71-73): how it is sized needs a draft — a released revision freezes it, the owner too.
  it('how it is sized (made to measure, the range, the base size): only while the newest revision is a draft, for the owner too', () => {
    expect(mayEditSizes(style, abilitiesOf(OWNER))).toBe(true)
    expect(mayEditSizes(style, abilitiesOf(DESIGNER))).toBe(true)
    expect(mayEditSizes(noDraft, abilitiesOf(OWNER))).toBe(false)
    expect(mayEditSizes({ ...style, revisions: [] }, abilitiesOf(OWNER))).toBe(true)
    expect(mayEditSizes(style, abilitiesOf(SALES))).toBe(false)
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
  // owr-s4-6 (C4; prototype prod.js:180): the press downloads the API's PDF at once, named as the API names it. Moved from "opens the
  // print view in a new tab" (the band's and Design's links are buttons now). owr-s4-18 (A7): moved again — "the print view stays for an
  // old link" is gone: the design has no print view, the sheet is the PDF (pinned in the next test).
  it('downloads the PDF at once as "<Name>-product-sheet.pdf" — the band and Overview › Design alike', () => {
    expect(sheetFileName('Race suit No. 8')).toBe('Race-suit-No-8-product-sheet.pdf')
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
  // owr-s4-18 (A7; Owner 2026-11-30 "remove every Print the design does not draw"): the Product sheet's print view (`?sheet=1&print=1`,
  // kept "for an old link" by owr-s4-6) is gone — no address term, no page for paper; the Overview's Design draws the A4 page (SheetPage).
  it('no print view of the sheet: no `sheet=1` term, no ProductSheetView, the Overview still draws the page', () => {
    expect('isSheet' in productModel).toBe(false)
    const container = readFileSync(new URL('./StyleRecord.tsx', import.meta.url), 'utf8')
    for (const gone of ['isSheet', 'ProductSheetView', "get('sheet')", 'if (sheet)', '!sheet']) expect(container, gone).not.toContain(gone)
    expect(existsSync(new URL('../sheet/view/ProductSheetView.tsx', import.meta.url))).toBe(false)
    const page = readFileSync(new URL('../sheet/view/SheetPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('export function SheetPage(')
    expect(page).not.toContain('fw-pd-print')
    const overview = readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')
    expect(overview).toContain("from '../../sheet/view/SheetPage'")
    expect(overview).toContain('<SheetPage model={sheet} />')
    const css = readFileSync(new URL('../../../../lib/product-sheet/product-sheet.css', import.meta.url), 'utf8')
    expect(css).not.toContain('.fw-pd-print')
    expect(css).not.toContain('@media print')
  })
  it('the sheet model has no price, cost or margin key, whoever opens it', () => {
    const sheet = productSheetOf({ style: demoStyle(), gallery: null, materials: ['Cowhide'], company: 'Fabbrica Demo Uno', locale: 'en' })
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
    // owr-s4-14b (look SP-4; design prod.js:142, pin moved): the Material row is ALWAYS there, as on the PDF — none known: "Not chosen
    // yet" for a protective product (the demo jacket is PPE), "Fabric" for another.
    const none = productSheetOf({ style: demoStyle(), gallery: null, materials: null, company: null, locale: 'en' })
    expect(none.facts.map((fact) => fact.label)).toEqual(['sheet.type', 'sheet.family', 'sheet.sizes', 'sheet.material', 'sheet.protection', 'sheet.revisionLabel'])
    expect(none.facts.find((fact) => fact.label === 'sheet.material')?.value).toEqual({ key: 'sheet.noMaterial' })
    const hoodie = productSheetOf({ style: demoStyle({ ppe: { ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null } }), gallery: null, materials: null, company: null, locale: 'en' })
    expect(hoodie.facts.find((fact) => fact.label === 'sheet.material')?.value).toEqual(demoStyle().productType === 'JACKET' ? { key: 'sheet.noMaterial' } : { key: 'sheet.fabric' })
    // owr-s4-15b (look round 3 SP-4, moved): the PDF's foot words, and both picture slots always (an empty one: the PDF's "No picture").
    expect(Object.keys(sheet).sort()).toEqual(['code', 'facts', 'foot', 'name', 'pictures'])
    expect(sheet.foot).toEqual({ key: 'sheet.foot', params: { company: 'Fabbrica Demo Uno' } })
    expect(none.foot).toEqual({ key: 'sheet.noPrice' })
    expect(sheet.pictures.map((picture) => [picture.side, picture.src])).toEqual([
      ['front', null],
      ['back', null],
    ])
  })

  // owr-s4-15b (look round 3 SP-4: TYPE "Jacket" vs "Seed touring jacket", "EN 17092-3:2020" vs "EN 17092", an empty Back slot only in the
  // PDF, other foot words; design prod.js:142-143 ONE paper): the page says the domain's facts function's parts — the PDF's own rows.
  it('SP-4: the page\'s sheet = the PDF — the type name, "CE class AA · EN 17092", "One size", the foot, both slots', () => {
    const typed = productSheetOf({ style: { ...demoStyle(), typeName: 'Seed touring jacket', ppeClass: 'AA', ppeStandard: 'EN 17092-3:2020' }, gallery: null, materials: [], company: 'Fabbrica Demo Uno', locale: 'en' })
    expect(typed.facts.find((fact) => fact.label === 'sheet.type')?.value).toEqual({ text: 'Seed touring jacket' })
    expect(typed.facts.find((fact) => fact.label === 'sheet.protection')?.value).toEqual({ all: [{ key: 'sheet.ceClass', params: { class: 'AA' } }, { text: 'EN 17092' }] })
    const one = productSheetOf({ style: { ...demoStyle(), sizes: ['ONE'], baseSize: 'ONE' }, gallery: null, materials: [], company: null, locale: 'en' })
    expect(one.facts.find((fact) => fact.label === 'sheet.sizes')?.value).toEqual({ key: 'list.oneSize' })
    expect(textOf(renderView(StyleDesign, recordModel('owner', { tab: 'overview' }), 'en'))).not.toContain('This sheet never shows a price.')
    for (const locale of LOCALES) {
      expect(CATALOGUE[locale]['products-overview']!['sheet.foot'], locale).toContain('{company}')
      for (const key of ['sheet.noProtection', 'sheet.noRevision', 'sheet.factoryRange', 'sheet.yourDesign', 'sizes.answer.oneSize']) expect(CATALOGUE[locale]['products-overview']![key], `${locale} ${key}`).toBeTruthy()
    }
    const model = readFileSync(new URL('../sheet/sheet-model.ts', import.meta.url), 'utf8')
    expect(model).toContain("const facts = sheetFactsOf(sheetFactsInput(input), 'office')")
  })

  // owr-s4-15b (look round 3 C4, "same words for the same fact"): TYPE, the sizes and the main material read ONE rule in every place.
  it('C4: the Overview, the list, the sheet and the Tech pack cover say ONE type word, "One size" and ONE main material', () => {
    const overview = readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')
    expect(overview).toContain('say(sheetPartWords(typeWordOf({ productType: style.productType, typeName: style.typeName ?? null })))')
    expect(overview).not.toContain("value: tp(`productType.${style.productType}`)")
    expect(overview).toContain("t('sizes.baseMark', { size: sizeWord(size) })")
    expect(overview).toContain("materials: model.leathers?.status === 'ready' ? model.leathers.value.mainMaterial : null")
    const list = readFileSync(new URL('../list/list-model.ts', import.meta.url), 'utf8')
    expect(list).toContain("isOneSize(row.sizes[0]!) ? { key: 'list.oneSize' }")
    const cover = readFileSync(new URL('../techpack/view/Parts.tsx', import.meta.url), 'utf8')
    expect(cover).toContain("isOneSize(style.sizes[0]!) ? tp('list.oneSize')")
    expect(cover).toContain("copy.style.productTypeName?.trim() || tp(`productType.${copy.style.productType}`)")
    // design core.js:201 KIND_WORD.suit = 'Race suit' — the kind's English word as the PDF's (factory-domain sheet/paper TYPE_WORDS)
    expect(CATALOGUE.en['products']!['productType.SUIT']).toBe('Race suit')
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
  // owr-s5-f5a (pin moved; row 7; prod.js:34 `prodOrders`, :80, :85): EVERY order but a cancelled or withdrawn one (the read's `used`,
  // a Draft order too), the newest six, the badge and "And n more" the count; the rows the ONE order row (OrderLinkRows).
  it('Where it is used: one row per order (a draft too) with its pieces, the newest six, "And 1 more order."; empty — one plain line', () => {
    const rows = usedRowsOf(DEMO_STYLE_ORDERS.used, '/w/DEMO', true)
    expect(rows.map((row) => row.number)).toEqual([null, 'SO-2026-0158', 'SO-2026-0152', 'SO-2026-0141', 'SO-2026-0127', 'SO-2026-0119'])
    expect(rows.find((row) => row.number === 'SO-2026-0141')?.pieces).toBe(30)
    expect(rows[0]!.href).toBe(`/w/DEMO/sales/orders/new?draft=${DEMO_STYLE_ORDERS.used.orders[0]!.id}&tab=lines`)
    expect(rows[1]!.href).toBe(`/w/DEMO/sales/orders/${DEMO_STYLE_ORDERS.used.orders[1]!.id}?tab=lines`)
    expect(usedRowsOf(DEMO_STYLE_ORDERS.used, '/w/DEMO', false).every((row) => row.href === null)).toBe(true)
    expect(usedRowsOf(undefined, '/w/DEMO', true)).toEqual([])
    // owr-s4-f11 (walk W6; design prod.js:80 "number · subject" → the order's Lines): the subject (none: its customer); a draft "Draft".
    const html = renderView(StyleDesign, recordModel('owner'), 'en')
    const card = /<section id="pd-used"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
    expect(textOf(card)).toContain('Draft · Race suits 2027')
    expect(textOf(card)).toContain('SO-2026-0158 · Brand Beta')
    expect(textOf(card)).toContain('SO-2026-0127 · Brand Alpha')
    expect(textOf(card)).toContain('And 1 more order.')
    expect(card).toMatch(/href="[^"]*\/sales\/orders\/[^"?]+\?tab=lines"/)
    expect(card).toMatch(/href="[^"]*\/sales\/orders\/new\?draft=[^"&]+&amp;tab=lines"/)
    expect(textOf(html)).toContain('It is in 7 orders.')
    const empty = textOf(renderView(StyleDesign, recordModel('owner', { orders: { status: 'ready', value: { lines: [], totals: { openOrders: 0, openPieces: 0 }, used: { count: 0, orders: [] } } } }), 'en'))
    expect(empty).toContain('No order uses it yet.')
    expect(empty).not.toContain('open order')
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
    // owr-s4-15b (look round 3 C4; design prod.js:243 "One size"): a one-size scale's code is said as the design's words, never "ONE to ONE".
    expect(sizesAnswerOf({ sizes: ['ONE'], baseSize: 'ONE', mtmAllowed: false })).toEqual({ key: 'sizes.answer.oneSize' })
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

// ---- owr-s4-14b (look SP-3 / C2, C3, C4; design prod.js:63-64, :69, :76-77, :80-81, :84-85) ----
const summaryOf = (blockers: number) => ({ styleId: 's', code: 'DEMO-JKT-01', revision: { id: 'r3', revision: 3, status: 'DRAFT' as const }, checked: true, completenessPct: '70', blockers, warnings: 4, first: { code: 'BOM' as const, state: 'BLOCKED' as const, message: '', fix: 'bom' as const }, open: blockers + 1 })
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('owr-s4-14b — the band as the design', () => {
  it('SP-3: the band\'s buttons full size, each with its icon; Release solid while things are open (the check refuses in words)', () => {
    const band = source('./view/StyleRecordView.tsx')
    expect(band).toContain('<Check size={16} aria-hidden /> {t(\'action.release\'')
    expect(band).toContain('<ShoppingBag size={16} aria-hidden /> {t(\'action.order\'')
    expect(band).not.toMatch(/<Button size="sm" variant="primary"/)
    expect(band).not.toMatch(/<Button size="sm" onClick=\{\(\) => actions\?\.onSheet/)
    expect(band).toContain("held && held.key !== 'held.blockers'")
  })
  it('SP-3: the things chip bordered yellow, the name bold, a picture tile always; the count is the ONE count', () => {
    const band = source('./view/StyleRecordView.tsx')
    expect(band).toContain('className="fw-pd-things"')
    expect(band).toContain('<span className="fw-pd-bandpic is-empty" aria-hidden />')
    expect(band).toContain('thingsBeforeRelease(model.gateSummary')
    expect(band).not.toContain('bom.issues.length : 0')
    const css = source('./product.css')
    expect(css).toContain('.nds-tag.warning.fw-pd-things')
    expect(css).toContain('var(--nds-grid-tone-yellow-rule)')
    expect(css).toMatch(/\.fw-st-title \.fw-st-title-name \{ font-weight: inherit;/)
  })
  it('C3: open asks are a YELLOW count on Versions & changes with "A change is asked" — never the grey DS count; none, no mark', () => {
    const band = source('./view/StyleRecordView.tsx')
    expect(band).toContain('className="fw-pd-tabmark"')
    expect(band).not.toContain("count: item === 'versions' ? asked : undefined")
    expect(source('./product.css')).toMatch(/\.fw-pd-tabmark \{[^}]*background: var\(--nds-grid-tone-yellow-bg\)/)
  })
  // owr-s4-15b (look SP-3 phone; design prod.js:63-65): the band's two buttons wrap, never cut by the right edge at 390.
  it('SP-3 phone: Product sheet + the main button are ONE wrapping row; on a phone it takes the band width and the main button may take the next line', () => {
    const band = source('./view/StyleRecordView.tsx')
    expect(band).toContain('<span className="fw-pd-bandacts">')
    const css = source('./product.css')
    expect(css).toMatch(/\.fw-pd-bandacts \{[^}]*flex-wrap: wrap;[^}]*max-width: 100%;/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{\n {2}\.fw-rcf-primary:has\(> \.fw-pd-bandacts\) \{ flex: 1 1 100%; min-width: 0; \}/)
    expect(css).toContain('.fw-pd-bandacts > * { flex: 1 1 auto; justify-content: center; }')
    // owr-b-39 (S4's yes): the same lines at 653 px of the band's own room (the frame's `@container fw-band` twin) — the two blocks
    // say the same three lines, so the product band and the frame switch together.
    expect(css).toMatch(/@container fw-band \(max-width: 653px\) \{\n {2}\.fw-rcf-primary:has\(> \.fw-pd-bandacts\) \{ flex: 1 1 100%; min-width: 0; \}/)
    const block = (head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head))).split('\n').slice(1).join('\n')
    expect(block('@container fw-band (max-width: 653px) {')).toBe(block('@media (max-width: 719px) {'))
  })
})

describe('owr-s4-14b — the Overview as the design (C4)', () => {
  it('the answer line: a draft neutral slate, a ready draft violet "Ready for release.", never yellow or blue', () => {
    const asDraft = { status: 'ready' as const, value: demoStyle({ status: 'DRAFT' }) }
    const draft = renderView(StyleDesign, recordModel('owner', { style: asDraft, gateSummary: { status: 'ready', value: summaryOf(2) } }), 'en')
    expect(draft).toContain('fw-sec-ans fw-sec-tone-slate')
    expect(draft).not.toContain('fw-sec-ans fw-sec-tone-yellow')
    expect(draft).not.toContain('fw-sec-ans fw-sec-tone-blue')
    const ready = renderView(StyleDesign, recordModel('owner', { style: asDraft, gateSummary: { status: 'ready', value: summaryOf(0) } }), 'en')
    expect(ready).toContain('fw-sec-ans fw-sec-tone-violet')
    expect(textOf(ready)).toContain('Ready for release.')
  })
  it('Before release: the count badge, ONE sentence, the tile yellow; no completeness bar, no "Open the check"', () => {
    const html = renderView(StyleDesign, recordModel('owner', { gateSummary: { status: 'ready', value: summaryOf(2) } }), 'en')
    const card = /<section id="pd-release"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
    expect(card).toContain('fw-sec-tone-yellow')
    expect(textOf(card)).toContain('2 things before release.')
    expect(textOf(card)).not.toContain('Completeness')
    expect(textOf(card)).not.toContain('Open the check')
    const ready = renderView(StyleDesign, recordModel('owner', { gateSummary: { status: 'ready', value: summaryOf(0) } }), 'en')
    expect(textOf(/<section id="pd-release"[\s\S]*?<\/section>/.exec(ready)?.[0] ?? '')).toContain('Ready. The production manager or the owner can release it, or anyone given that right.')
  })
  it('Before release: one warning row per blocker of the gate (the rows = the count), each with its Show me', () => {
    const finding = (code: string, severity: 'BLOCKER' | 'WARNING') => ({ code, severity, message: '', cell: { lineId: null, column: null, size: null, colourwayId: null, alternateId: null, stepId: null, recordId: null, field: null } })
    const gate = {
      revision: { id: 'r3', styleId: 's', revision: 3, status: 'DRAFT', version: 1 },
      items: [
        { code: 'BOM', state: 'BLOCKED', scored: true, fix: 'bom', message: '', findings: [finding('NO_LINES', 'BLOCKER')] },
        { code: 'LABEL', state: 'WARNING', scored: true, fix: 'labels', message: '', findings: [finding('LABEL_MISSING', 'WARNING')] },
        { code: 'ROUTING', state: 'BLOCKED', scored: true, fix: 'routing', message: '', findings: [finding('NO_STEPS', 'BLOCKER')] },
      ],
      blockers: [finding('NO_LINES', 'BLOCKER'), finding('NO_STEPS', 'BLOCKER')],
      scope: { colourways: [], sizes: [] },
    } as never
    const rows = beforeReleaseRows(gate, { bom: null, routing: null }, { prefix: '/w/SCA', styleId: 's' })
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.href?.startsWith('/w/SCA/products/styles/s?tab='))).toBe(true)
  })
  it('Product facts: the design\'s grid with MATERIALS for every reader (Sam too); no "Read only" sentence', () => {
    for (const role of ['owner', 'sales'] as const) {
      const html = renderView(StyleDesign, recordModel(role, { leathers: { status: 'ready', value: { styleId: 's', version: 1, groupId: null, groupCode: null, own: true, mainItemId: null, leathers: [{ valueId: 'v1', itemId: null, code: 'KAN', name: 'Kangaroo', nameI18n: null, main: true }, { valueId: 'v2', itemId: null, code: 'COW', name: 'Cowhide', nameI18n: null, main: false }], mainMaterial: ['Kangaroo', 'Cowhide'], choices: [], mayChange: false, held: null } } }), 'en')
      const card = /<section id="pd-facts"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
      expect(card, role).toContain('fw-pd-kv')
      expect(textOf(card), role).toContain('Kangaroo · Cowhide')
      expect(textOf(card), role).not.toContain('Read only: your role reads this product.')
    }
    // owr-s4-15b (moved): the leathers read's `mainMaterial` — the server's ONE rule (leathers, else the main line, else the leather lines).
    expect(materialWordsOf({ mainMaterial: ['Mesh lining'] })).toBe('Mesh lining')
    expect(materialWordsOf({ mainMaterial: ['Kangaroo', 'Cowhide'] })).toBe('Kangaroo · Cowhide')
    expect(materialWordsOf({ mainMaterial: [] })).toBeNull()
    expect(materialWordsOf(null)).toBeNull()
  })
  it('Sizes: "Sizes (the base size is marked)" over round 34 px chips', () => {
    expect(textOf(renderView(StyleDesign, recordModel('owner'), 'en'))).toContain('Sizes (the base size is marked)')
    expect(source('./product.css')).toMatch(/\.fw-pd-ov \.fw-pd-size \{ height: 34px;[^}]*border-radius: 17px;/)
  })
  it('Where it is used: the state in small text (no chip), no lead sentence; her own orders only: "No order of yours …"', () => {
    const html = renderView(StyleDesign, recordModel('owner'), 'en')
    const card = /<section id="pd-used"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
    expect(card).not.toContain('fw-sheet-st')
    expect(textOf(card)).not.toMatch(/open orders?, \d+ pieces\./)
    // owr-s5-f5a (pin moved; row 7): every order of hers, not only the open ones.
    const own = textOf(renderView(StyleDesign, recordModel('owner', { can: { ...recordModel('owner').can, ordersAll: false }, orders: { status: 'ready', value: { lines: [], totals: { openOrders: 0, openPieces: 0 }, used: { count: 0, orders: [] } } } }), 'en'))
    expect(own).toContain('No order of yours uses it yet.')
  })
})

// ---- owr-s4-20c (look round 4 SP-3; prototype prod.js:76-84, v2.css:854). Written, not run (Owner rule: checks at the end).
describe('owr-s4-20c — the Overview as the design: How it is sized 34 px, Product facts\' Change kept, Sam\'s Before release worded', () => {
  const cell = { lineId: null, column: null, size: null, colourwayId: null, alternateId: null, stepId: null, recordId: null, field: null }
  const finding = (code: string, over: Partial<typeof cell> = {}) => ({ code, severity: 'BLOCKER', message: '', cell: { ...cell, ...over } })
  /** SEED-KS-01's three things (look round 4): no material, no active colourway, nothing to release. */
  const gate = {
    revision: { id: REV.r3, styleId: 's', revision: 3, status: 'DRAFT', version: 7 },
    items: [
      { code: 'BOM', state: 'BLOCKED', scored: true, fix: 'bom', message: '', findings: [finding('NO_LINES'), finding('NO_ACTIVE_COLOURWAY')] },
      { code: 'SCOPE', state: 'BLOCKED', scored: false, fix: 'release', message: '', findings: [finding('SCOPE_EMPTY')] },
    ],
    blockers: [finding('NO_LINES'), finding('NO_ACTIVE_COLOURWAY'), finding('SCOPE_EMPTY')],
    scope: { colourways: [], sizes: [] },
  } as never
  const things = [
    { item: 'BOM' as const, code: 'NO_LINES' as const, size: null, field: null, named: false },
    { item: 'BOM' as const, code: 'NO_ACTIVE_COLOURWAY' as const, size: null, field: null, named: false },
    { item: 'SCOPE' as const, code: 'SCOPE_EMPTY' as const, size: null, field: null, named: false },
  ]
  const summary = { styleId: 's', code: 'DEMO-JKT-01', revision: { id: REV.r3, revision: 3, status: 'DRAFT' as const }, checked: true, completenessPct: '40', blockers: 3, warnings: 0, first: { code: 'BOM' as const, state: 'BLOCKED' as const, message: '', fix: 'bom' as const }, open: 2, things }
  const card = (html: string) => /<section id="pd-release"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
  const rowsOf = (html: string) => [...card(html).matchAll(/<span class="fw-pd-req-text">([\s\S]*?)<\/span>/g)].map((match) => textOf(match[1]!))

  it('(c) Sam (no BOM: no gate in detail) reads the SAME worded rows as Otto — one per thing, never "And n more things."', () => {
    for (const locale of LOCALES) {
      const otto = renderView(StyleDesign, recordModel('owner', { gateSummary: { status: 'ready', value: summary }, gateDetail: { status: 'ready', value: gate } }), locale)
      const sam = renderView(StyleDesign, recordModel('sales', { gateSummary: { status: 'ready', value: summary } }), locale)
      expect(rowsOf(otto), locale).toHaveLength(3)
      expect(rowsOf(sam), locale).toEqual(rowsOf(otto))
      expect(textOf(card(sam)), locale).not.toMatch(/And 2 more|E ancora 2/)
      // no "Show me" for Sam: its tabs are not his
      expect(card(sam), locale).not.toContain('?tab=bom')
    }
  })

  it('(c) a thing that names a BOM line, a routing step or a colourway: its item\'s name (those words need the BOM read)', () => {
    const rows = summaryRowsOf([...things.slice(0, 1), { item: 'BOM', code: 'QTY_MISSING' as never, size: '52', field: null, named: true }])
    expect(rows[1]).toEqual({ item: 'BOM' })
    expect(rows[0]).toEqual({ words: beforeReleaseRows(gate, { bom: null, routing: null }, { prefix: '/w/SCA', styleId: 's' })[0]!.words })
    const overview = source('./view/OverviewTab.tsx')
    expect(overview).toContain("{'words' in row ? say(row.words) : td(gateItemKey(row.item))}")
    expect(overview.indexOf('summary?.things && summary.things.length > 0')).toBeLessThan(overview.indexOf('else if (summary?.first)'))
  })

  it('(a) "How it is sized" chips are the design\'s 34 px pills (44 a phone) — on Overview and the Sizes tab, with Sizes and Base size', () => {
    expect(source('./view/SizedChips.tsx')).toContain('<span className="fw-pd-chips fw-pd-mchips" role="group" aria-labelledby="fw-pd-sized">')
    const sizes = source('./view/SizesTab.tsx')
    expect(sizes).toContain('<span className="fw-pd-chips fw-pd-mchips" role="group" aria-labelledby="fw-pd-sizes-l">')
    expect(sizes).toContain('<span className="fw-pd-chips fw-pd-mchips" role="group" aria-labelledby="fw-pd-base-l">')
    const css = source('./product.css')
    expect(css).toContain('.fw-pd-mchips .nds-fchip { height: 34px; padding: 0 13px; border-radius: 17px; font-size: var(--nds-font-size-sm-plus); font-weight: var(--nds-font-weight-semibold); }')
    expect(css).toMatch(/@media \(max-width: 719px\) \{\n {2}\.fw-pd-mchips \.nds-fchip \{ height: 44px; border-radius: 22px; \}/)
  })

  it('sizes that are ticked and not applied are not thrown away by the press beside them: it waits and says why', () => {
    const chipOf = (html: string) => html.slice(html.lastIndexOf('<button', html.indexOf('Made to measure', html.indexOf('fw-pd-sized'))), html.indexOf('Made to measure', html.indexOf('fw-pd-sized')))
    const style = demoStyle()
    const open = renderView(StyleDesign, recordModel('owner', { tab: 'sizes' }), 'en')
    expect(chipOf(open)).not.toContain('Apply the ticked sizes first')
    const ticked = renderView(StyleDesign, recordModel('owner', { tab: 'sizes', rangeDraft: { sizeScaleId: style.sizeScale.id, sizes: style.sizes.slice(0, 1), baseSize: null } }), 'en')
    expect(chipOf(ticked)).toContain('Apply the ticked sizes first, or undo them.')
  })

  it('(b) Product facts\' "Change" is KEPT: it is the only way to change the code, name, season, customer, customs and description', () => {
    const overview = source('./view/OverviewTab.tsx')
    expect(overview).toContain("{t('overview.facts.change')}")
    expect(overview).toContain('<IdentityForm style={style} model={model} actions={actions} onDone={() => setEditing(false)} />')
    // no other door saves the identity's own fields (the band has no ⋯ line for it; SizedChips and Compliance save only made-to-measure / PPE)
    expect(source('./view/SizedChips.tsx')).toContain('onSaveIdentity?.({ mtmAllowed })')
    expect(source('./view/StyleRecordView.tsx')).not.toContain('onSaveIdentity')
  })
})

// owr-f1-b (owr-s4-20b open): a part read of the product page refused with 429 is asked ONE more time, quietly, after ~2 s (problems
// readOnceMore; owr-s4-29: the wait is the answer's Retry-After when it sends one) — only while the same revision is in view; a second
// refusal says why as before.
describe('owr-f1-b — StyleRecord loadParts: one quiet retry of a refused (429) part read', () => {
  const limited = () => new ApiError('rate_limited', 429, 'rate_limited', 'Too many requests.')
  const clock = () => {
    const waits: Array<{ run: () => void; ms: number }> = []
    return { waits, later: (run: () => void, ms: number) => void waits.push({ run, ms }) }
  }
  const reader = <T,>(answers: ReadonlyArray<T | Error>) => {
    let calls = 0
    const read = () => {
      const answer = answers[Math.min(calls, answers.length - 1)]!
      calls += 1
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
    }
    return { read, calls: () => calls }
  }
  const settled = async (promise: Promise<unknown>) => {
    const marker = Symbol('pending')
    return Promise.race([promise.then((value) => ({ value }), (error: unknown) => ({ error })), new Promise((resolve) => setTimeout(() => resolve(marker), 0))]).then((result) => (result === marker ? 'pending' : result))
  }

  it('a 429, then the answer: asked once more after 2 s, the part gets its answer', async () => {
    const { waits, later } = clock()
    const { read, calls } = reader([limited(), 'bom'])
    const answer = readOnceMore(read, () => true, later)
    await settled(answer)
    expect(calls()).toBe(1)
    expect(waits.map((wait) => wait.ms)).toEqual([LIMITED_RETRY_MS])
    expect(LIMITED_RETRY_MS).toBe(2000)
    waits[0]!.run()
    await expect(answer).resolves.toBe('bom')
    expect(calls()).toBe(2)
  })

  it('ONE retry only: a second 429 goes to the part as it is ("Too many requests"); any other error is never asked again', async () => {
    const twice = clock()
    const limitedTwice = reader([limited(), limited(), 'never'])
    const answer = readOnceMore(limitedTwice.read, () => true, twice.later)
    await settled(answer)
    twice.waits[0]!.run()
    await expect(answer).rejects.toMatchObject({ kind: 'rate_limited', status: 429 })
    expect(limitedTwice.calls()).toBe(2)
    expect(twice.waits).toHaveLength(1)
    const other = clock()
    const down = reader([new ApiError('unavailable', 503, 'not_ready', 'Busy.'), 'never'])
    await expect(readOnceMore(down.read, () => true, other.later)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(down.calls()).toBe(1)
    expect(other.waits).toEqual([])
  })

  it('another revision chosen during the wait: the old read is not asked again and never settles (the newer read owns the part)', async () => {
    const { waits, later } = clock()
    const { read, calls } = reader([limited(), 'old revision'])
    let inView = true
    const answer = readOnceMore(read, () => inView, later)
    await settled(answer)
    inView = false
    waits[0]!.run()
    expect(await settled(answer)).toBe('pending')
    expect(calls()).toBe(1)
  })

  // owr-s4-29 (F1): the web keeps the answer's Retry-After now — the quiet retry waits what the API asked, up to 10 s.
  it('owr-s4-29: the wait is the answer\'s Retry-After; a longer one than 10 s is not waited for quietly (the part says why at once)', async () => {
    const asked = (ms: number | null) => new ApiError('rate_limited', 429, 'rate_limited', 'Too many requests.', null, [], ms)
    const three = clock()
    const answer = readOnceMore(reader([asked(3000), 'bom']).read, () => true, three.later)
    await settled(answer)
    expect(three.waits.map((wait) => wait.ms)).toEqual([3000])
    three.waits[0]!.run()
    await expect(answer).resolves.toBe('bom')
    const edge = clock()
    await settled(readOnceMore(reader([asked(LIMITED_RETRY_MAX_MS), 'bom']).read, () => true, edge.later))
    expect(edge.waits.map((wait) => wait.ms)).toEqual([10_000])
    const long = clock()
    const longRead = reader([asked(45_000), 'never'])
    await expect(readOnceMore(longRead.read, () => true, long.later)).rejects.toMatchObject({ kind: 'rate_limited', retryAfterMs: 45_000 })
    expect(long.waits).toEqual([])
    expect(longRead.calls()).toBe(1)
    expect(LIMITED_RETRY_MAX_MS).toBe(10_000)
  })

  it('StyleRecord: every part read of loadParts goes through it, for the revision it was asked for', () => {
    const container = readFileSync(new URL('./StyleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain("import { readOnceMore, readProblem, writeProblem } from '../problems'")
    expect(container).toContain('partsOf.current = id')
    expect(container).toContain('const stillFor = (id: string | null) => () => partsOf.current === id')
    for (const read of ['getBom(api, styleId, id)', 'getRouting(api, styleId, id)', 'getCostSheet(api, styleId, id, pricedFor)', 'compareCost(api, styleId, released.id, id, pricedFor)', 'getCompliance(api, styleId, id)', 'getTypeChanges(api, styleId, id)']) {
      expect(container, read).toContain(`readOnceMore(() => ${read}, stillFor(id))`)
      expect(container.split(read)).toHaveLength(2)
    }
  })
})
