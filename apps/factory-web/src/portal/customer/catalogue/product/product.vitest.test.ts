import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { sheetFactsOf, sheetFileName, sheetPaper, typeWordOf, type SheetFacts } from '@nexus/factory-domain/product/sheet/paper'
import { sheetRowsOf } from '../../../../lib/product-sheet/sheet-words'
import type { ApiClient } from '../../../../lib/api/client'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BRAND_ALPHA, BRAND_BETA } from '../../../../lib/testing/two-brands'
import { catalogueRead, styleDetail } from '../../neworder/design-data'
import { agreedPriceText } from '../model'
import { ProductGroups } from '../view/ProductGroups'
import { StyleCardView } from '../view/StyleCards'
import { fetchOrdersWith, fetchTechPacks, type PortalOrderRow, type PortalProductSizes, type PortalTechPackRow } from './api'
import { agreedPricesHref, bandPictureOf, changeAsksCardOf, keptOrders, materialOf, measuresOf, newestPacksFirst, orderCountOf, pictureOf, portalProductOf, portalSheetFactsOf, productHref, productTabOf, readStateOf, sheetPicturesOf, sizesAnswerOf, techPackAnswerOf, techPackCardOf, techPackFileName, techPackReadOf } from './product-model'
import { ProductPageView, type ProductPageModel } from './view/ProductPageView'

/**
 * owb-pd4 step 4.5 (gap G9; design § 5q "Customer": "its own designs + the range priced for it. A price only for a person who sees
 * prices. Never a cost, a code, a revision, or a design of another customer") — the customer's product page, its walls (written, not
 * run: Owner rule, checks at the end).
 */

/**
 * owb-pd-f1d: the page of customer B is drawn under B's own address (`/p/<B's code>`): the design data's PREFIX is Brand Alpha's, so a
 * test of B's page built with it carried A's code in every link (the test was wrong, not the wall).
 */
const PREFIX = `/p/${BRAND_BETA.code}`
/** owr-s4-34: the asks card when there is none yet and this person may ask (the field drawn). */
const MAY_ASK = { state: 'ready' as const, rows: [], mayAsk: true, sending: false, failed: null }

/** Customer B's own order with the product (made up: Brand Beta). */
const betaOrder: PortalOrderRow = {
  kind: 'ORDER',
  id: BRAND_BETA.ids.order,
  customerRef: BRAND_BETA.customerRef,
  subject: null,
  yourNumber: { seq: 12, words: { it: 'Il vostro ordine 12', en: 'Your order 12' } },
  words: { it: 'In produzione', en: 'In production' },
}

const keysOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(keysOf)
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
  return []
}

describe('the wall: customer B\'s page never holds customer A\'s product', () => {
  it('the page is built from B\'s own reads only: nothing of Brand Alpha reaches it', () => {
    const page = portalProductOf(styleDetail(), [betaOrder], PREFIX, 'en')
    const text = JSON.stringify(page)
    for (const alpha of [BRAND_ALPHA.tradeName, BRAND_ALPHA.legalName, BRAND_ALPHA.code, BRAND_ALPHA.customerRef, BRAND_ALPHA.ids.order, BRAND_ALPHA.numbers.order]) expect(text, alpha).not.toContain(alpha)
    // owr-s4-14b (item 10; design prod.js:80): the row's number, its subject (none on an order row here), its life words — no day, no pieces.
    // owr-s4-19 (moved): + its kind and the order's own picture (none in this read: null, never the product's).
    // owr-s4-20c (moved; look round 4 SP-5 / W67 b): no subject → its PO, the Orders list's ONE name of the row (S2's rowTitleOf) — B's own.
    expect(page.orders?.[0]).toEqual({ id: BRAND_BETA.ids.order, kind: 'ORDER', href: `${PREFIX}/orders/${BRAND_BETA.ids.order}`, number: 'Your order 12', subject: BRAND_BETA.customerRef, state: 'In production', picture: null })
  })
  it('A\'s product read by B answers 404 (or 403): the page says "not in your catalogue" and holds no data of it', () => {
    expect(readStateOf({ kind: 'not_found' })).toBe('missing')
    expect(readStateOf({ kind: 'forbidden' })).toBe('missing')
    expect(readStateOf({ kind: 'unavailable' })).toBe('error')
    expect(readStateOf(null)).toBe('error')
  })
})

describe('no cost, no route, no revision, no product code; a price only with the grain', () => {
  it('the page model has no cost, margin, route or revision key, nor the factory\'s code', () => {
    const detail = styleDetail()
    const page = portalProductOf(detail, [betaOrder], PREFIX, 'en')
    expect(keysOf(page).filter((key) => /cost|margin|route|revision|^code$|amount|total/i.test(key))).toEqual([])
    expect(JSON.stringify(page)).not.toContain(`"${detail.style.code}"`)
  })
  it('without the price grain the page holds no price at all (never a 0)', () => {
    const page = portalProductOf(styleDetail(false), null, PREFIX, 'en')
    expect(page.price).toBeNull()
    expect(page.orders).toBeNull()
  })
  // Pin moved (owr-s4-33, plan row 13, the Owner's 4A): the AGREED prices as the read sends them, never the price list's "from".
  it('with the price grain: the agreed prices as the read sends them — owr-s4-14b (item 10, design prod.js:82): no price per colour any more', () => {
    const detail = styleDetail(true)
    const page = portalProductOf(detail, [], PREFIX, 'en')
    expect(page.price).toEqual({ currency: detail.currency, agreed: detail.style.agreed ?? null })
    expect(JSON.stringify(page)).not.toContain('priceFrom')
    expect(page.orders).toEqual([])
  })
  it('the orders read keeps no amount, even when the API sends one to a person with the price grain', async () => {
    const raw = { items: [{ ...betaOrder, netAmount: 123400, currency: 'EUR', status: 'IN_PRODUCTION', promiseDate: null }], count: 1, asOf: '2026-11-28T08:00:00.000Z' }
    const api = { get: (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => Promise.resolve(options.schema.parse(raw)) } as unknown as ApiClient
    const answer = await fetchOrdersWith(api, 'DEMO-JKT-01')
    expect(keysOf(answer).filter((key) => /amount|price|currency/i.test(key))).toEqual([])
  })
})

describe('the two tabs and the address', () => {
  it('Overview by default, Sizes by `?tab=sizes`; the address keeps the product id', () => {
    expect(productTabOf(null)).toBe('overview')
    expect(productTabOf('sizes')).toBe('sizes')
    expect(productTabOf('cost')).toBe('overview')
    expect(productHref('/p/BETA', 's 1')).toBe('/p/BETA/catalogue/s%201')
    expect(productHref('/p/BETA', 's1', 'sizes')).toBe('/p/BETA/catalogue/s1?tab=sizes')
  })
})

// ---- owb-pd5 step 5.0 (pd4s s.3): the portal Sizes tab from GET /portal/catalogue/:styleId/sizes ----
describe('step 5.0 — the portal Sizes model comes from the product\'s own Sizes read', () => {
  const read: PortalProductSizes = {
    picture: { fileId: 'f1', url: '/files/f1/look' },
    mode: 'SIZES',
    sizes: ['S', 'M', 'L'],
    baseSize: 'M',
    points: [
      { code: 'CHEST', name: 'Chest', howTo: 'Around the widest part, under the arms.', values: { S: 1040, M: 1080, L: null } },
      { code: 'SLEEVE', name: 'Sleeve length', howTo: null, values: { S: 640, M: 650 } },
    ],
    protectors: [{ zone: 'SHOULDER', level: 'LEVEL_2' }],
  }
  it('the size table in the sizes\' order (a missing value stays null, never 0); how to measure only where words exist', () => {
    const measures = measuresOf(read)
    expect(measures.rows).toEqual([
      { code: 'CHEST', name: 'Chest', values: [1040, 1080, null] },
      { code: 'SLEEVE', name: 'Sleeve length', values: [640, 650, null] },
    ])
    expect(measures.howTo).toEqual([{ code: 'CHEST', name: 'Chest', text: 'Around the widest part, under the arms.' }])
    expect(measures.protectors).toEqual([{ zone: 'SHOULDER', level: 'LEVEL_2' }])
    expect(pictureOf(read)).toBe('/api/files/f1/look')
    expect(pictureOf(null)).toBeNull()
  })
  it('the page with its Sizes holds no cost, route or revision key; without the read it says plainly it is not there', () => {
    const page = portalProductOf(styleDetail(), [betaOrder], PREFIX, 'en', read)
    expect(keysOf(page).filter((key) => /cost|margin|route|revision|amount|total/i.test(key))).toEqual([])
    expect(page.measures?.base).toBe('M')
    expect(portalProductOf(styleDetail(), null, PREFIX, 'en', null).measures).toBeNull()
  })
})

// owb-pd-lm18 (look match A9, prototype prodBody portal "Design"): the sheet page's pictures — and the wall: customer B's page model holds
// only what B's own read sent (another customer's product answers 404 before any picture), never A's picture or count.
describe('the sheet page of the customer\'s product', () => {
  const pic = (fileId: string, side: 'FRONT' | 'BACK' | null, body: string) => ({ fileId, side, url: `data:image/png;base64,${body}`, smallUrl: null, expiresAt: '2026-11-28T23:00:00Z' })
  const detailOfB = () => {
    const base = styleDetail()
    return { ...base, style: { ...base.style, ownLabel: true, orders: 1, pictures: [pic('file-beta-back', 'BACK', 'Qk=='), pic('file-beta-front', 'FRONT', 'Qg==')] } }
  }
  it('front first, then back, from the product\'s own read', () => {
    expect(sheetPicturesOf(detailOfB(), null)).toEqual([
      { src: 'data:image/png;base64,Qg==', side: 'FRONT' },
      { src: 'data:image/png;base64,Qk==', side: 'BACK' },
    ])
  })
  it(`${BRAND_BETA.tradeName}'s page model never holds ${BRAND_ALPHA.tradeName}'s picture or count`, () => {
    const alphaOrders: PortalOrderRow[] = []
    const page = portalProductOf(detailOfB(), alphaOrders, '/p/beta', 'en', null)
    const text = JSON.stringify(page)
    expect(text).not.toContain('file-alpha')
    expect(text).not.toContain('QQ==')
    expect(page.sheet.pictures.map((picture) => picture.src)).toEqual(['data:image/png;base64,Qg==', 'data:image/png;base64,Qk=='])
    expect(page.orders).toEqual([])
  })
  // owr-s4-20c (moved; look round 4 SP-5 / W67 d, design prod.js:143 Front + Back, the PDF's empty tile): both slots always.
  it('no design picture in the read: the main picture of the Sizes read stands as the front; none at all → two empty slots', () => {
    const base = styleDetail()
    expect(sheetPicturesOf(base, 'data:image/png;base64,TQ==')).toEqual([
      { src: 'data:image/png;base64,TQ==', side: 'FRONT' },
      { src: null, side: 'BACK' },
    ])
    expect(sheetPicturesOf(base, null)).toEqual([
      { src: null, side: 'FRONT' },
      { src: null, side: 'BACK' },
    ])
  })
})

// ---- owr-s4-7 (round 38 techPortalCard, prototype techpack.js :157 + :170-175; row TP-15): the card "Tech pack" on the customer's OWN design.
// Written, not run (Owner rule: checks at the end).
describe('owr-s4-7 — the card "Tech pack" of the customer\'s own design', () => {
  const pack = (id: string, label: string, createdAt: string, superseded: boolean, language = 'en', parts: number | null = 9): PortalTechPackRow => ({ id, label, language, parts, createdAt, superseded })
  const PACKS = [pack('tp-a', '1.0', '2026-11-20T09:00:00.000Z', true), pack('tp-b', '1.3', '2026-11-29T15:00:00.000Z', false), pack('tp-c', '1.2', '2026-11-25T11:00:00.000Z', true, 'it', null)]
  const own = () => {
    const base = styleDetail()
    return { ...base, style: { ...base.style, ownLabel: true } }
  }
  const range = () => {
    const base = styleDetail()
    return { ...base, style: { ...base.style, ownLabel: false } }
  }
  const pageModel = (detail: ReturnType<typeof styleDetail>, card: ProductPageModel['techPacks']): ProductPageModel => ({
    state: 'ready',
    tab: 'overview',
    page: portalProductOf(detail, [betaOrder], PREFIX, 'en'),
    asks: MAY_ASK,
    tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` },
    agreedHref: `${PREFIX}/agreed-prices`,
    techPacks: card,
  })

  it('only the customer\'s OWN design gets a card; the factory\'s range, a 404 / 403 and no page get none', () => {
    const ownPage = portalProductOf(own(), null, PREFIX, 'en')
    const rangePage = portalProductOf(range(), null, PREFIX, 'en')
    expect(techPackCardOf(ownPage, { status: 'ready', packs: PACKS }, null, false, true)).not.toBeNull()
    expect(techPackCardOf(rangePage, { status: 'ready', packs: PACKS }, null, false, true)).toBeNull()
    expect(techPackCardOf(ownPage, { status: 'none' }, null, false, true)).toBeNull()
    expect(techPackCardOf(null, { status: 'ready', packs: PACKS }, null, false, true)).toBeNull()
    expect(techPackReadOf({ kind: 'not_found' })).toBe('none')
    expect(techPackReadOf({ kind: 'forbidden' })).toBe('none')
    expect(techPackReadOf({ kind: 'unavailable' })).toBe('error')
    expect(techPackReadOf(null)).toBe('error')
  })
  it('newest first; the answer names the newest one\'s version; none → "No tech pack yet."', () => {
    expect(newestPacksFirst(PACKS).map((entry) => entry.label)).toEqual(['1.3', '1.2', '1.0'])
    expect(techPackAnswerOf(PACKS)).toEqual({ kind: 'newest', version: '1.3' })
    expect(techPackAnswerOf([])).toEqual({ kind: 'none' })
  })
  it('a download is saved under the product\'s name, the label, the reader and the language — never a factory code', () => {
    expect(techPackFileName('Race suit No. 8', { label: '1.3', language: 'en' })).toBe('Race-suit-No-8-tech-pack-1.3-customer-en.pdf')
    expect(techPackFileName('', { label: '2.0', language: 'it' })).toBe('product-tech-pack-2.0-customer-it.pdf')
  })
  it('wall: the read keeps no person and no code, even if the API sent them', async () => {
    const raw = { packs: [{ ...PACKS[0]!, createdBy: 'Otto Owner', styleCode: 'DEMO-JKT-01', audience: 'BRAND' }] }
    const api = { get: (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => Promise.resolve(options.schema.parse(raw)) } as unknown as ApiClient
    const packs = await fetchTechPacks(api, 's1')
    expect(keysOf(packs).filter((key) => /createdBy|styleCode|audience|price|cost/i.test(key))).toEqual([])
  })
  it('on the page: after "Your orders with it", before "Ask for a change"; the newest version in the answer; rows newest first with Newest / Superseded and Download; no person, no code', () => {
    const detail = own()
    const card = techPackCardOf(portalProductOf(detail, null, PREFIX, 'en'), { status: 'ready', packs: PACKS }, null, false, true)
    const html = render(createElement(ProductPageView, { model: pageModel(detail, card) }), 'en')
    const text = textOf(html)
    expect(html.indexOf('id="pp-orders"')).toBeLessThan(html.indexOf('id="pp-techpack"'))
    expect(html.indexOf('id="pp-techpack"')).toBeLessThan(html.indexOf('id="pp-change"'))
    expect(text).toContain('The newest one is version 1.3')
    expect(text).toContain('Work from the newest one.')
    expect(text.indexOf('Tech pack 1.3')).toBeLessThan(text.indexOf('Tech pack 1.2'))
    expect(text.indexOf('Tech pack 1.2')).toBeLessThan(text.indexOf('Tech pack 1.0'))
    for (const words of ['Newest', 'Superseded', 'Download', 'English', 'Italian', '9 parts']) expect(text).toContain(words)
    expect(text).not.toContain(detail.style.code)
    expect(text).not.toContain('Otto')
    // owr-s4-17 (moved pin): the page has the design's "Your price" card since owr-s4-14b (prototype prod.js:82 `sec({ title:'Your price' })`,
    // "From € 410 for one piece") — the wall is the Tech pack card's: no price in it (its PDF never has one).
    const techPack = html.slice(html.indexOf('id="pp-techpack"'), html.indexOf('id="pp-change"'))
    expect(textOf(techPack)).toContain('Tech pack 1.3')
    expect(textOf(techPack)).not.toMatch(/€/)
  })
  it('none yet: "No tech pack yet. The factory makes it when the design is ready."; the range: no card at all', () => {
    const detail = own()
    const empty = techPackCardOf(portalProductOf(detail, null, PREFIX, 'en'), { status: 'ready', packs: [] }, null, false, true)
    expect(textOf(render(createElement(ProductPageView, { model: pageModel(detail, empty) }), 'en'))).toContain('No tech pack yet. The factory makes it when the design is ready.')
    const html = render(createElement(ProductPageView, { model: pageModel(range(), null) }), 'en')
    expect(html).not.toContain('id="pp-techpack"')
  })
  it('without the download right the button is held with why; a failed download says so in one quiet line', () => {
    const detail = own()
    const held = techPackCardOf(portalProductOf(detail, null, PREFIX, 'en'), { status: 'ready', packs: PACKS }, null, true, false)
    const html = render(createElement(ProductPageView, { model: pageModel(detail, held) }), 'en')
    expect(html).toContain('Downloads are not part of your access.')
    expect(textOf(html)).toContain('The PDF could not be downloaded. Try again.')
  })
  it('every word of the card in it and en', () => {
    const KEYS = ['title', 'info', 'newestBefore', 'version', 'newestAfter', 'none', 'row', 'language.en', 'language.it', 'parts_one', 'parts_other', 'newestTag', 'superseded', 'download', 'downloadOf', 'downloadHeld', 'busy', 'downloadFailed', 'failed', 'retry'].map((key) => `overview.techPack.${key}`)
    for (const locale of LOCALES) {
      const dictionary = CATALOGUE[locale]['portal-product'] ?? {}
      expect(KEYS.filter((key) => !(key in dictionary)), locale).toEqual([])
    }
  })
})

// ---- owr-s4-14b (item 10, look SP-5 / W67; prototype prod.js:61-87 prodBody portal, :133-138 prodChanges, :146-152 prodCatalogue). Written,
// not run (Owner rule: checks at the end). The old look's pins moved here: "Sizes 50–54." + "Base size 52", the price per colour, the head
// "Ask for a change" link, the tabs in the band.
describe('owr-s4-14b item 10 — the customer\'s product page as the design', () => {
  const sizesRead = (over: Partial<PortalProductSizes> = {}): PortalProductSizes => ({ picture: null, mode: 'SIZES', sizes: ['46', '48', '50'], baseSize: '50', points: [], protectors: [], materials: ['Kangaroo', 'Cowhide'], ...over })
  const model = (over: Partial<ProductPageModel> = {}, read: PortalProductSizes | null = sizesRead()): ProductPageModel => ({
    state: 'ready',
    tab: 'overview',
    page: portalProductOf(styleDetail(), [betaOrder, { ...betaOrder, id: 'req-1', kind: 'REQUEST', yourNumber: { seq: 14, words: { it: 'Il vostro ordine 14', en: 'Your order 14' } }, subject: 'Spring kit 2026', words: { it: 'Richiesta', en: 'Requested' } }], PREFIX, 'en', read),
    asks: MAY_ASK,
    tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` },
    agreedHref: `${PREFIX}/agreed-prices`,
    techPacks: null,
    ...over,
  })
  const html = (over: Partial<ProductPageModel> = {}, read: PortalProductSizes | null = sizesRead(), locale: 'it' | 'en' = 'en') => render(createElement(ProductPageView, { model: model(over, read) }), locale)

  // owr-s4-f4 (PRODUCTS rows 5 + 6; prototype prod.js:206-216, door portal): the Sizes card is a chip per size, the base one "50 · base" (no
  // colour × size table); made to measure: no chip, "n points come with each order. n sheets still wait.", no size table, and "Your
  // measurement sheets" — the customer's own lines, here / waits, each opening its order's Files.
  it('owr-s4-f4 — Sizes: chips with the base; made to measure: points, the customer\'s own sheets (here / waits → Files), no size table', () => {
    const sized = textOf(html({ tab: 'sizes' }))
    expect(sized).toContain('50 · base')
    expect(sized).not.toContain('Sizes and colours')
    const mtm = sizesRead({
      mode: 'MADE_TO_MEASURE',
      sizes: [],
      baseSize: null,
      points: [
        { code: 'CH', name: 'Chest', howTo: 'Around the chest.', values: {} },
        { code: 'WA', name: 'Waist', howTo: null, values: {} },
      ],
      sheets: [
        { orderId: 'o-7', number: 'Your order 7', piece: 2, state: 'MISSING' },
        { orderId: 'o-8', number: 'Your order 8', piece: 1, state: 'FILE' },
      ],
    })
    const page = html({ tab: 'sizes' }, mtm)
    const text = textOf(page)
    expect(text).toContain('Made to measure. 2 points come with each order. 1 sheet still waits.')
    expect(text).toContain('Your measurement sheets')
    expect(text).toContain('1 sheet is not here yet.')
    expect(text).toMatch(/Your order 7 · \S+ 2/)
    expect(text).toContain('Not here yet')
    expect(text).toContain('A file is here')
    expect(text).toContain('Waits')
    expect(text).toContain('Here')
    expect(page).toContain(`href="${PREFIX}/orders/o-7?tab=files"`)
    expect(text).not.toContain('Size table')
    expect(text).not.toContain('50 · base')
    // A product in sizes has no sheets card.
    expect(sized).not.toContain('Your measurement sheets')
  })

  // owr-s4-f4b (the lead 12-05; walk F4a): a design the factory works on reads its Sizes too (the API answers the customer's own design
  // through the catalogue's own wall), then stops: no tech pack, asks or orders for it (owr-s4-f8).
  it('owr-s4-f4b — the page reads the Sizes before it stops for a design the factory works on', () => {
    const container = readFileSync(new URL('./ProductPage.tsx', import.meta.url), 'utf8')
    const sizesAt = container.indexOf('fetchProductSizes(api, styleId, signal)')
    const stopAt = container.indexOf('if (next.style.worksOnIt) return')
    expect(sizesAt).toBeGreaterThan(0)
    expect(stopAt).toBeGreaterThan(sizesAt)
  })

  it('the tabs stand ON the page, under the band (prod.js:112 recTabs), each a link; the band holds none', () => {
    const page = html()
    expect(page).toMatch(/class="fw-pt fw-pprod"><div class="nds-tabs-scroller"/)
    expect(page).toContain(`href="${PREFIX}/catalogue/s1?tab=sizes"`)
    expect(textOf(page)).toContain('Sizes & measurements')
    const container = readFileSync(new URL('./ProductPage.tsx', import.meta.url), 'utf8')
    expect(container).toContain('tabs: null,')
    expect(container).not.toContain('PRODUCT_TABS.map')
  })

  it('Product facts: Name, Type (the kind\'s word, no season), Family, Materials (the sheet\'s names), Protection "CE class AA"; no description line', () => {
    const text = textOf(html())
    const detail = styleDetail()
    expect(text).toContain('Materials Kangaroo · Cowhide')
    expect(text).toContain('Protection CE class AA')
    expect(text).not.toContain('Jacket · FW27')
    expect(text).not.toContain(detail.style.description!)
    expect(html()).toContain('class="nds-kv fw-pprod-kv') // the design's 170 px columns (catalogue.css)
    // the Sizes read not there yet: no Materials row (never a "Not chosen yet" the page does not know)
    expect(textOf(html({}, null))).not.toContain('Materials')
  })

  it('Materials: the names, else "Not chosen yet" for a protective product, else "Fabric"; null without the read', () => {
    expect(materialOf({ materials: ['Kangaroo'], protective: true })).toEqual({ text: 'Kangaroo' })
    expect(materialOf({ materials: [], protective: true })).toEqual({ key: 'notChosen' })
    expect(materialOf({ materials: [], protective: false })).toEqual({ key: 'fabric' })
    expect(materialOf({ materials: null, protective: true })).toBeNull()
  })

  it('Sizes: "<b>46 to 56.</b> The base size is 50." with a chip per size; made to measure: "<b>Made to measure.</b> Each piece is cut …"', () => {
    const page = html()
    expect(page).toContain('<b>46 to 56.</b> The base size is 50.')
    expect(page.match(/class="fw-pprod-size"/g)?.length).toBe(styleDetail().style.sizes.length)
    expect(textOf(page)).not.toContain('Sizes 46–56.')
    expect(textOf(page)).not.toContain('Base size 50')
    expect(html({}, sizesRead({ mode: 'MADE_TO_MEASURE', sizes: [] }))).toContain('<b>Made to measure.</b> Each piece is cut to the rider’s measurements.')
    expect(sizesAnswerOf({ sizes: { range: '', list: [], base: null }, measures: null })).toEqual({ kind: 'none' })
    expect(sizesAnswerOf({ sizes: { range: 'M', list: ['M'], base: 'M' }, measures: null })).toEqual({ kind: 'one', size: 'M', base: 'M' })
    expect(html({}, sizesRead(), 'it')).toContain('<b>Da 46 a 56.</b> La taglia base è 50.')
  })

  it('Your price: one sentence and "Agreed prices" (the portal\'s page) — no table per colour; no button for whom may not open it', () => {
    const page = html()
    expect(page).toContain(`href="${PREFIX}/agreed-prices"`)
    expect(textOf(page)).toContain('Agreed prices')
    expect(page).not.toContain('For one piece</')
    expect(html({ agreedHref: null })).not.toContain('/agreed-prices')
    expect(agreedPricesHref(PREFIX, { seesPrices: true, readsOrders: true })).toBe(`${PREFIX}/agreed-prices`)
    expect(agreedPricesHref(PREFIX, { seesPrices: false, readsOrders: true })).toBeNull()
    expect(agreedPricesHref(PREFIX, { seesPrices: true, readsOrders: false })).toBeNull()
  })

  it('Your orders with it: a picture, "Your order 14 · Spring kit 2026", the life words; no lead sentence, no day, no pieces', () => {
    const page = html()
    const text = textOf(page)
    expect(text).toContain('Your order 14 · Spring kit 2026 Requested')
    // owr-s4-20c (moved; look round 4 SP-5 / W67 b): no subject → the order's PO beside its number (S2's rowTitleOf, the Orders list's ONE
    // name of a row); a row with neither has no " · " (the owr-s4-19 describe's order 13).
    expect(text).toContain(`Your order 12 · ${BRAND_BETA.customerRef} In production`)
    // owr-s4-19 (moved): each row draws the ONE picture part (no picture in this read: its calm placeholder), no `.fw-pprod-rowpic` stand-in.
    expect(page.match(/class="fw-rpic fw-rpic-log/g)?.length).toBe(2)
    expect(page).not.toContain('fw-pprod-rowpic')
    expect(text).not.toMatch(/orders and requests name it|\d+ pieces/)
  })

  // Pin moved (owr-s4-34, full list row 12): "Ask for the change" sends a product change request now (no New order, no `change=`).
  it('Ask the factory for a change: "No change is asked." + "What must change?" (200) → "Ask for the change" — no head button', () => {
    const page = html()
    const text = textOf(page)
    expect(text).toContain('No change is asked.')
    expect(text).toContain('What must change?')
    expect(page).toContain('placeholder="For example: a wider collar"')
    expect(page).toContain('maxLength="200"') // owr-s4-17 (moved pin): React 19 writes the prop's own name (prototype prod.js:137 maxlength 200)
    expect(text).toContain('Ask for the change')
    expect(text).not.toContain('Ask for a change')
    expect(page).not.toContain(`href="${PREFIX}/orders/new?styles=s1"`)
    const container = readFileSync(new URL('./ProductPage.tsx', import.meta.url), 'utf8')
    expect(container).toContain('onAskChange={changeAsks.ask}')
    expect(container).not.toContain('change=')
  })

  it('the sheet on the page has the PDF\'s rows: Material and "CE class AA · EN 17092" (factory-domain product/sheet)', () => {
    const text = textOf(html())
    expect(text).toContain('Material Kangaroo · Cowhide')
    expect(text).toContain('CE class AA · EN 17092')
    expect(text).toContain('46 · 48 · 50 · 52 · 54 · 56')
  })

  it(`wall: ${BRAND_BETA.tradeName}'s page holds only the materials of its own Sizes read — nothing of ${BRAND_ALPHA.tradeName}`, () => {
    const page = portalProductOf(styleDetail(), [betaOrder], PREFIX, 'en', sizesRead({ materials: ['Kangaroo'] }))
    expect(page.materials).toEqual(['Kangaroo'])
    const text = JSON.stringify(page)
    for (const alpha of [BRAND_ALPHA.tradeName, BRAND_ALPHA.code, BRAND_ALPHA.customerRef]) expect(text, alpha).not.toContain(alpha)
    expect(keysOf(page).filter((key) => /cost|margin|price.*each|byColour/i.test(key))).toEqual([])
  })

  it('every new word in en and it; the old look\'s words are gone', () => {
    const NEW = ['overview.facts.materials', 'overview.facts.notChosen', 'overview.facts.fabric', 'overview.facts.ceClass', 'overview.facts.noClass', 'overview.sizes.answerRange', 'overview.sizes.answerOne', 'overview.sizes.base', 'overview.sizes.mtm', 'overview.sizes.mtmHow', 'overview.sizes.none', 'overview.price.agreed', 'overview.change.none', 'overview.change.field', 'overview.change.placeholder', 'overview.change.fieldLabel', 'overview.change.send', 'overview.change.first', 'list.inOrders_one', 'list.inOrders_other']
    // owr-s4-20c (moved): the page's own sheet words went — the sheet says the office's ONE sheet words (lib/product-sheet sheet-words)
    const GONE = ['overview.sizes.range', 'overview.price.colour', 'overview.price.each', 'overview.price.ask', 'overview.orders.answer_one', 'overview.orders.pieces_one', 'overview.change.answer', 'overview.change.ask', 'overview.change.how', 'sheet.material', 'sheet.ceClass', 'sheet.ceClassStandard', 'sheet.notChosen', 'sheet.fabric', 'sheet.note', 'sheet.noPicture', 'sheet.type', 'sheet.family', 'sheet.sizes', 'sheet.protection', 'sheet.front', 'sheet.back', 'sheet.mtm', 'sheet.noSizes']
    const flat = (value: unknown, at = ''): Record<string, unknown> =>
      value && typeof value === 'object' ? Object.assign({}, ...Object.entries(value).map(([key, inner]) => flat(inner, at ? `${at}.${key}` : key))) : { [at]: value }
    for (const locale of LOCALES) {
      const words = flat(CATALOGUE[locale]['portal-product'] ?? {})
      expect(NEW.filter((key) => !(key in words) && !(key in (CATALOGUE[locale]['portal-product'] ?? {}))), locale).toEqual([])
      expect(GONE.filter((key) => key in words || key in (CATALOGUE[locale]['portal-product'] ?? {})), locale).toEqual([])
    }
  })
})

describe('owr-s4-14b item 10 — the list card as the design (prod.js:148-149)', () => {
  const card = readFileSync(new URL('../view/ProductGroups.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../catalogue.css', import.meta.url), 'utf8')
  it('"Jacket · sizes 50–54 · in 2 orders" (this customer\'s own count), the name a blue link, "Order it again…" 44 px', () => {
    expect(card).toContain("style.orders ? t('list.inOrders', { count: style.orders }) : null")
    expect(card).toContain('<Button className="fw-pcat-order"')
    expect(css).toContain('.fw-pcat-pcard-text .fw-pcat-name { color: var(--nds-text-link); }')
    expect(css).toMatch(/\.fw-pcat-pcard-foot \.nds-btn\.fw-pcat-order \{ height: auto; min-height: 44px;/)
  })
})

// ---- owr-s4-18 (A12; Owner 2026-11-30 "remove every Print the design does not draw"; prototype prod.js:86 sbtn('prodSheet', …, 'Download the
// sheet'), :180 prodSheet → saveBlob(…, '<Name>-product-sheet.pdf') + toast "Downloaded: <name>"). Moved from "opens the printable sheet
// in a new tab" (`sheetHref` → /catalogue/<id>/sheet, Print or save as PDF): the button downloads the customer's sheet PDF at once, as the
// office's does. Written, not run (Owner rule: checks at the end).
describe('owr-s4-18 — "Download the sheet" downloads the PDF at once', () => {
  const view = readFileSync(new URL('./view/ProductPageView.tsx', import.meta.url), 'utf8')
  const container = readFileSync(new URL('./ProductPage.tsx', import.meta.url), 'utf8')
  const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
  const draw = (onSheet?: () => void) =>
    render(
      createElement(ProductPageView, {
        model: {
          state: 'ready',
          tab: 'overview',
          page: portalProductOf(styleDetail(), [betaOrder], PREFIX, 'en'),
          asks: MAY_ASK,
          tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` },
          agreedHref: null,
          techPacks: null,
        },
        ...(onSheet ? { onSheet } : {}),
      }),
      'en',
    )

  it('a button, never a link to a printable page or a new tab; the model carries no sheet address', () => {
    const html = draw(() => undefined)
    expect(textOf(html)).toContain('Download the sheet')
    expect(html).not.toContain('/sheet"')
    expect(html).not.toContain('target="_blank"')
    expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Download the sheet/s)
    expect(view).not.toContain('sheetHref')
    expect(view).toContain('onClick={() => onSheet?.()}')
    expect(container).not.toContain('sheetHref')
    expect(container).not.toContain('/sheet`')
  })

  it('fetch + blob: GET /portal/catalogue/:styleId/sheet.pdf, saved under the API\'s file name, "Downloaded: <name>"; a failure says so', () => {
    expect(api).toContain('api.bytes(`/portal/catalogue/${encodeURIComponent(styleId)}/sheet.pdf`)')
    expect(container).toContain('portalSheetPdf(api, styleId)')
    // owr-s4-20c (moved): the name the PDF's paper carries (the sheet's own facts, as the API names the file)
    expect(container).toContain('const name = sheetFileName(page?.sheet.name ?? detail.style.name)')
    expect(container).toContain("saveBytes(name, bytes, 'application/pdf')")
    expect(container).toContain("toast(tp('design.downloaded', { name }), 'success')")
    expect(container).toContain("toast(tp('design.downloadFailed'), 'danger')")
    expect(container).toContain('onSheet={downloadSheet}')
  })

  it('the file name is the office\'s and the API\'s ONE rule (factory-domain sheetFileName): letters and digits, the rest one "-"', () => {
    expect(sheetFileName('Race suit No. 8')).toBe('Race-suit-No-8-product-sheet.pdf')
    expect(sheetFileName('   ')).toBe('product-sheet.pdf')
  })

  it('the toast words in en and it, the same as the office\'s', () => {
    const flat = (value: unknown, at = ''): Record<string, unknown> =>
      value && typeof value === 'object' ? Object.assign({}, ...Object.entries(value).map(([key, inner]) => flat(inner, at ? `${at}.${key}` : key))) : { [at]: value }
    for (const locale of LOCALES) {
      const words = { ...flat(CATALOGUE[locale]['portal-product'] ?? {}), ...(CATALOGUE[locale]['portal-product'] ?? {}) }
      const office = { ...flat(CATALOGUE[locale]['products'] ?? {}), ...(CATALOGUE[locale]['products'] ?? {}) }
      expect(words['design.downloaded'], locale).toBe(office['notice.sheetDownloaded'])
      expect(words['design.downloadFailed'], locale).toBe(office['notice.sheetFailed'])
    }
  })
})

// ---- owr-s4-19 (look SP-5 / W67 round 2 + 3: "Your orders with it" rows without picture and subject; prototype prod.js:80 `linkrow`:
// `${orderPic(o, 28)}<b>${portalNo(o)}</b> · ${o.subject}<small>${lifeWords(o)}</small>`). S2's owr-s2-23 sends an ORDER row's subject and,
// with `pictures=true`, each row's own picture. Written, not run (Owner rule: checks at the end).
describe('owr-s4-19 — "Your orders with it": the order\'s own picture and "Your order n · <subject>"', () => {
  const ORDER_PIC = 'data:image/png;base64,T1JERVI='
  const PRODUCT_PIC = 'data:image/png;base64,UFJPRFVDVA=='
  /** Brand Beta's order 11, typed by the customer (its subject), with a picture of two styles. */
  const order11: PortalOrderRow = { ...betaOrder, id: 'beta-order-11', yourNumber: { seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } }, subject: 'Race suits 2027', picture: { small: { url: ORDER_PIC, expiresAt: '2026-11-30T18:00:00.000Z' }, styleCount: 2 } }
  /** Brand Beta's order 12, made in the office: no subject, a picture whose preview is not made yet. */
  const order12: PortalOrderRow = { ...betaOrder, picture: { small: null, styleCount: 1 } }
  const sizesWithPicture: PortalProductSizes = { picture: { fileId: 'beta-main', url: PRODUCT_PIC }, mode: 'SIZES', sizes: ['46', '48'], baseSize: '46', points: [], protectors: [], materials: [] }
  const draw = (rows: PortalOrderRow[], locale: 'it' | 'en' = 'en') =>
    render(
      createElement(ProductPageView, {
        model: { state: 'ready', tab: 'overview', page: portalProductOf(styleDetail(), rows, PREFIX, locale, sizesWithPicture), asks: MAY_ASK, tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` }, agreedHref: null, techPacks: null },
      }),
      locale,
    )
  const rowsOf = (html: string) => {
    const from = html.indexOf('class="fw-pprod-rows"')
    return html.slice(from, html.indexOf('</ul>', from))
  }

  it('the read asks each row\'s picture (pictures=true) and keeps only its small address and count — never a file id', async () => {
    const calls: Array<{ path: string; query: unknown }> = []
    const raw = { items: [{ ...betaOrder, picture: { small: { url: ORDER_PIC, expiresAt: '2026-11-30T18:00:00.000Z', fileId: 'file-beta-9' }, styleCount: 2, fileId: 'file-beta-9', styleId: 'style-beta-9' } }], count: 1 }
    const api = {
      get: (path: string, options: { query: unknown; schema: { parse: (value: unknown) => unknown } }) => {
        calls.push({ path, query: options.query })
        return Promise.resolve(options.schema.parse(raw))
      },
    } as unknown as ApiClient
    const answer = await fetchOrdersWith(api, 'DEMO-JKT-01')
    // owr-s2-fl3 (moved): + drafts=true — a draft keeper's Draft orders with the product (the API leaves them out for anyone else).
    expect(calls).toEqual([{ path: '/portal/sales-orders', query: { chip: 'ALL', q: 'DEMO-JKT-01', limit: 6, pictures: 'true', drafts: 'true' } }])
    expect(answer.items[0]!.picture).toEqual({ small: { url: ORDER_PIC, expiresAt: '2026-11-30T18:00:00.000Z' }, styleCount: 2 })
    expect(JSON.stringify(answer)).not.toMatch(/file-beta-9|style-beta-9/)
  })

  it('the model: each row its kind and the ORDER\'s own picture as read (none → null; an older answer without it → null)', () => {
    const page = portalProductOf(styleDetail(), [order11, order12, betaOrder], PREFIX, 'en', sizesWithPicture)
    // owr-s4-20c (moved; SP-5 / W67 b): an order without a subject says its PO beside its number (the Orders list's ONE name of the row)
    expect(page.orders?.map((row) => [row.kind, row.number, row.subject, row.picture])).toEqual([
      ['ORDER', 'Your order 11', 'Race suits 2027', { small: { url: ORDER_PIC, expiresAt: '2026-11-30T18:00:00.000Z' }, styleCount: 2 }],
      ['ORDER', 'Your order 12', BRAND_BETA.customerRef, { small: null, styleCount: 1 }],
      ['ORDER', 'Your order 12', BRAND_BETA.customerRef, null],
    ])
    // the product's picture is the band's and the sheet's, never a row's
    expect(JSON.stringify(page.orders)).not.toContain(PRODUCT_PIC)
  })

  // owr-s4-20c (moved; SP-5 / W67 b): the office order with no subject says its PO; one with neither has no " · ".
  it('drawn: "Your order 11 · Race suits 2027" with its own picture and "+1"; an office order says its PO, one with neither no " · "; it + en', () => {
    const order13: PortalOrderRow = { ...order12, id: 'beta-order-13', customerRef: null, yourNumber: { seq: 13, words: { it: 'Il vostro ordine 13', en: 'Your order 13' } } }
    for (const locale of ['it', 'en'] as const) {
      const html = draw([order11, order12, order13], locale)
      const rows = rowsOf(html)
      const text = textOf(rows)
      const number = (seq: number) => (locale === 'it' ? `Il vostro ordine ${seq}` : `Your order ${seq}`)
      expect(text, locale).toContain(`${number(11)} · Race suits 2027`)
      expect(text, locale).toContain(`${number(12)} · ${BRAND_BETA.customerRef}`)
      expect(text, locale).toContain(number(13))
      expect(text, locale).not.toContain(`${number(13)} ·`)
      expect(rows.match(/class="fw-rpic fw-rpic-log/g)?.length, locale).toBe(3)
      expect(rows.split(ORDER_PIC).length - 1, locale).toBe(1)
      expect(rows, locale).toContain('class="fw-rpic-more">+1<')
      // never the product's own picture as a stand-in (it stays on the band and the sheet)
      expect(rows, locale).not.toContain(PRODUCT_PIC)
      expect(rows, locale).not.toContain('fw-pprod-rowpic')
      // the part is not a button inside the row's link (no nested control): a picture with words
      expect(rows, locale).not.toContain('<button')
    }
    const view = readFileSync(new URL('./view/ProductPageView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("source={row.kind === 'ORDER' ? 'customerOrder' : 'customerRequest'}")
    expect(view).toContain('held={row.picture?.small ?? null}')
    expect(view).not.toContain('bandPictureOf')
    const css = readFileSync(new URL('../catalogue.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-pprod-row .fw-rpic-log { --fw-rpic-size: 28px; }')
    expect(css).not.toContain('.fw-pprod-rowpic')
  })

  it(`wall: ${BRAND_BETA.tradeName}'s rows hold only the pictures of its own read — nothing of ${BRAND_ALPHA.tradeName}`, () => {
    const page = portalProductOf(styleDetail(), [order11], `/p/${BRAND_BETA.code}`, 'en', null)
    const text = JSON.stringify(page)
    for (const alpha of [BRAND_ALPHA.tradeName, BRAND_ALPHA.code, BRAND_ALPHA.customerRef, BRAND_ALPHA.ids.order, BRAND_ALPHA.numbers.order]) expect(text, alpha).not.toContain(alpha)
    expect(page.orders?.[0]?.href).toBe(`/p/${BRAND_BETA.code}/orders/beta-order-11`)
  })
})

// owr-s4-15b (look round 3 SP-5 / W67: the card said "in 4 orders", the page "5 orders of yours" — it counted the cancelled one; design
// prod.js:36 `prodOrders` leaves a gone order out, :148 the card and :85 the page count the SAME list): ONE count.
describe('owr-s4-15b — the card and the page say ONE count of the customer\'s orders', () => {
  const cancelled: PortalOrderRow = { ...betaOrder, id: `${BRAND_BETA.ids.order}-x`, yourNumber: { seq: 9, words: { it: 'Il vostro ordine 9', en: 'Your order 9' } }, words: { it: 'Annullato', en: 'Cancelled' }, status: 'CANCELLED' }
  it('a cancelled order is left out of the rows and the count; the count is the card\'s own (the catalogue\'s `orders`) when it is sent', () => {
    expect(keptOrders([{ ...betaOrder, status: 'IN_PRODUCTION' }, cancelled]).map((row) => row.id)).toEqual([BRAND_BETA.ids.order])
    expect(orderCountOf(4, [betaOrder])).toBe(4)
    expect(orderCountOf(undefined, [betaOrder])).toBe(1)
    const page = portalProductOf(styleDetail(), [betaOrder, cancelled], PREFIX, 'en')
    expect(page.orders!.map((row) => row.number)).not.toContain('Your order 9')
    expect(page.orderCount).toBe(styleDetail().style.orders ?? 1)
    expect(portalProductOf(styleDetail(), null, PREFIX, 'en').orderCount).toBeNull()
  })
  it('the answer line and the card\'s count badge read THE count, never the rows\' length', () => {
    const view = readFileSync(new URL('./view/ProductPageView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("page.orderCount ? t('overview.answer.orders', { count: page.orderCount }) : ''")
    expect(view).toContain('count={page.orderCount || null}')
    expect(view).not.toContain("t('overview.answer.orders', { count: page.orders.length })")
    // owr-s2-fl3 (moved): a DRAFT row's status is null.
    expect(readFileSync(new URL('./api.ts', import.meta.url), 'utf8')).toContain('status: z.string().nullable().optional()')
  })
})

// ---- owr-s4-20c (look round 4 SP-5 / W67, Bianca on SEED-JKT-02; prototype prod.js:80 the `linkrow`, :142-143 ONE paper). Written, not run
// (Owner rule: checks at the end).
describe('owr-s4-20c — the customer\'s product page: the order rows\' words, and the sheet IS the PDF', () => {
  const FRONT_PIC = 'data:image/png;base64,RlJPTlQ='
  /** The PDF's own facts as the Sizes read sends them (api product/portal-sizes `sheet`): a product type name, the factory for the foot. */
  const pdfSheet = { name: 'Seed motorcycle jacket 2', productType: 'JACKET' as const, typeName: 'Seed touring jacket', yours: true, sizes: ['50', '52', '54'], madeToMeasure: false, materials: ['Seed cowhide 1.2 mm'], ppeCategory: 'CATEGORY_II' as const, ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA', companyName: 'Seed A', front: 'file-beta-front', back: null }
  const sizesWithSheet: PortalProductSizes = { picture: null, mode: 'SIZES', sizes: ['50', '52', '54'], baseSize: '52', points: [], protectors: [], materials: ['Seed cowhide 1.2 mm'], sheet: pdfSheet }
  const detail = () => {
    const base = styleDetail()
    return { ...base, style: { ...base.style, ownLabel: true, pictures: [{ fileId: 'file-beta-front', side: null, url: FRONT_PIC, smallUrl: null, expiresAt: '2026-11-30T23:00:00Z' }] } }
  }
  /** The SheetFacts the PDF paints (api product/sheet sheetRead, door portal): the code and the revisions are never printed for the customer. */
  const pdfFacts: SheetFacts = { ...pdfSheet, code: 'SEED-JKT-02', customerName: 'yours', released: 1, draft: null }
  const pageModel = (read: PortalProductSizes | null, locale: 'it' | 'en' = 'en'): ProductPageModel => ({
    state: 'ready',
    tab: 'overview',
    page: portalProductOf(detail(), [betaOrder], PREFIX, locale, read),
    asks: MAY_ASK,
    tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` },
    agreedHref: null,
    techPacks: null,
  })
  const sheetHtml = (html: string) => html.slice(html.indexOf('<article class="fw-pd-sheet"'), html.indexOf('</article>') + 10)

  it('(d) the page\'s rows are the PDF\'s rows — the ONE facts function on the PDF\'s own facts (name, TYPE, sizes, material, protection)', () => {
    const page = portalProductOf(detail(), [betaOrder], PREFIX, 'en', sizesWithSheet)
    const facts = portalSheetFactsOf(detail(), sizesWithSheet, 'en')
    expect(sheetFactsOf(facts, 'portal')).toEqual(sheetFactsOf(pdfFacts, 'portal'))
    expect(page.sheet.rows).toEqual(sheetRowsOf(sheetFactsOf(pdfFacts, 'portal')))
    expect(sheetPaper(facts, 'portal')).toEqual(sheetPaper(pdfFacts, 'portal'))
    // the page keeps the PDF's name and type word only — never the facts object (no `code` key on the customer's page model)
    expect(page.sheet.name).toBe(pdfFacts.name)
    expect(page.sheet.type).toEqual(typeWordOf(pdfFacts))
    expect('facts' in page.sheet).toBe(false)
    expect(page.sheet.rows.map((row) => row.label)).toEqual(['sheet.type', 'sheet.family', 'sheet.sizes', 'sheet.material', 'sheet.protection'])
    expect(page.sheet.rows[0]!.value).toEqual({ text: 'Seed touring jacket' })
    expect(page.sheet.foot).toEqual({ key: 'sheet.foot', params: { company: 'Seed A' } })
    // never the code or a revision on the customer's facts
    expect(facts.code).toBe('')
    expect(facts.released).toBeNull()
    expect(JSON.stringify(page.sheet)).not.toContain('SEED-JKT-02')
  })

  it('(d) both slots Front and Back: the PDF\'s Front at the address the page holds, an empty Back ("No picture"); the band takes the Front', () => {
    const page = portalProductOf(detail(), [betaOrder], PREFIX, 'en', sizesWithSheet)
    expect(page.sheet.pictures).toEqual([
      { src: FRONT_PIC, side: 'FRONT' },
      { src: null, side: 'BACK' },
    ])
    expect(bandPictureOf(page)).toBe(FRONT_PIC)
    // the PDF's file the page has no address for: an empty tile, never another picture
    expect(sheetPicturesOf(detail(), null, { front: 'file-not-here', back: null })).toEqual([
      { src: null, side: 'FRONT' },
      { src: null, side: 'BACK' },
    ])
    // the Sizes read's main picture stands for the PDF's file when it is that file
    expect(sheetPicturesOf(styleDetail(), 'data:image/png;base64,TUFJTg==', { front: 'file-main', back: null, mainFileId: 'file-main' })[0]).toEqual({ src: 'data:image/png;base64,TUFJTg==', side: 'FRONT' })
  })

  it('(d) drawn as the PDF: its name, TYPE "Seed touring jacket", "CE class AA · EN 17092", Front + Back with "No picture", the foot — it + en', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = render(createElement(ProductPageView, { model: pageModel(sizesWithSheet, locale) }), locale)
      const paper = textOf(sheetHtml(html))
      const ov = CATALOGUE[locale]['products-overview']!
      expect(paper, locale).toContain('Seed motorcycle jacket 2')
      expect(paper, locale).toContain('Seed touring jacket')
      expect(paper, locale).toContain('50 · 52 · 54')
      expect(paper, locale).toContain('Seed cowhide 1.2 mm')
      expect(paper, locale).toContain(`${String(ov['sheet.ceClass']).replace('{class}', 'AA')} · EN 17092`)
      expect(paper, locale).toContain(String(ov['sheet.front']))
      expect(paper, locale).toContain(String(ov['sheet.back']))
      expect(paper, locale).toContain(String(ov['sheet.noPicture']))
      expect(paper, locale).toContain(String(ov['sheet.foot']).replace('{company}', 'Seed A'))
      expect(paper, locale).toContain(String(CATALOGUE[locale]['portal-product']!['sheet.subtitle']))
      expect(paper, locale).not.toContain('SEED-JKT-02')
      expect(paper, locale).not.toMatch(/\bRev\b|Revisione|revision/i)
      expect(sheetHtml(html).match(/class="fw-pd-sheet-pic"/g)?.length, locale).toBe(2)
    }
    expect(textOf(render(createElement(ProductPageView, { model: pageModel(sizesWithSheet) }), 'en'))).not.toContain('This sheet never shows a price.')
    // Product facts say the same TYPE word (C4: one word in every place)
    expect(textOf(render(createElement(ProductPageView, { model: pageModel(sizesWithSheet) }), 'en'))).toContain('Type Seed touring jacket')
  })

  it('(d) no list of its own: the view says the model\'s rows (lib/product-sheet sheet-words, the office\'s sheet too); no Material row without the Sizes read', () => {
    const view = readFileSync(new URL('./view/ProductPageView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('facts: sheet.rows.map((row) => ({ label: say({ key: row.label }), value: say(row.value) })),')
    expect(view).toContain('note: say(sheet.foot),')
    for (const gone of ['const sheetFacts', "t('sheet.type')", "t('sheet.note')", "t('sheet.noPicture')", 'standardWord(']) expect(view, gone).not.toContain(gone)
    const office = readFileSync(new URL('../../../../areas/products/styles/sheet/sheet-model.ts', import.meta.url), 'utf8')
    expect(office).toContain('facts: sheetRowsOf(facts),')
    expect(office).toContain('foot: sheetFootOf(input.company),')
    // the Sizes read not there: the facts of the page's own reads, the Material row left out (never a "Not chosen yet" it does not know)
    const unread = portalProductOf(detail(), [betaOrder], PREFIX, 'en', null)
    expect(unread.sheet.rows.map((row) => row.label)).not.toContain('sheet.material')
    expect(unread.sheet.pictures).toHaveLength(2)
  })

  it(`(d) wall: ${BRAND_BETA.tradeName}'s sheet holds only its own read — nothing of ${BRAND_ALPHA.tradeName}`, () => {
    const text = JSON.stringify(portalProductOf(detail(), [betaOrder], PREFIX, 'en', sizesWithSheet).sheet)
    for (const alpha of [BRAND_ALPHA.tradeName, BRAND_ALPHA.legalName, BRAND_ALPHA.code, BRAND_ALPHA.customerRef, BRAND_ALPHA.ids.order]) expect(text, alpha).not.toContain(alpha)
    expect(text).not.toMatch(/€|price|cost|margin/i)
  })

  it('(a) the rows\' words: "Your order n" bold at 16 px with " · <subject>", the state at 13 px (prod.js:80, the portal\'s 16 px body)', () => {
    const css = readFileSync(new URL('../catalogue.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-pprod-rowtext { display: flex; flex-direction: column; gap: var(--nds-space-2); min-width: 0; font-size: 16px; overflow-wrap: anywhere; }')
    expect(css).toContain('.fw-pprod-rowsub { font-size: var(--nds-font-size-base); color: var(--nds-text-2); }')
    expect(css).not.toContain('.fw-pprod-rowtext { display: flex; flex-direction: column; gap: var(--nds-space-2); min-width: 0; font-size: var(--nds-font-size-sm); }')
    const view = readFileSync(new URL('./view/ProductPageView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<b>{row.number}</b>')
    expect(view).toContain("{row.subject ? ` · ${row.subject}` : ''}")
  })

  it('(b) the subject: the read sends the PO as `customerRef` (order 10\'s "Subject · product" is its PO) — the row says it as the Orders list does', () => {
    const model = readFileSync(new URL('./product-model.ts', import.meta.url), 'utf8')
    expect(model).toContain("import { rowTitleOf } from '../../orders/sheet/model'")
    expect(model).toContain('if (number) return { number, subject: rowTitleOf(row) }')
    const page = portalProductOf(detail(), [{ ...betaOrder, customerRef: 'PO look test', subject: null }], PREFIX, 'en', null)
    expect(page.orders?.[0]?.subject).toBe('PO look test')
    const typed = portalProductOf(detail(), [{ ...betaOrder, customerRef: 'PO look test', subject: 'Spring kit 2026' }], PREFIX, 'en', null)
    expect(typed.orders?.[0]?.subject).toBe('Spring kit 2026')
  })
})

// ---- owr-s4-33 (plan row 13, design/full-list-2026-12-02; the Owner's 4A of 2026-12-02: "a portal product with no agreed price shows NO
// price"; design prod.js:42 priceWord, :82 "Your price", :148 the card's green flag) ------------------------------------------------------
describe('owr-s4-33 — the customer\'s AGREED price as the design, and none when nothing is agreed', () => {
  const euro = (value: string) => `€ ${value}`
  it('ONE rule: one price, or the lowest – the highest; nothing agreed or no grain → no price at all', () => {
    expect(agreedPriceText({ low: '480.00', high: '520.00' }, 'EUR', euro)).toEqual({ text: '€ 480.00 – € 520.00', range: true })
    expect(agreedPriceText({ low: '265.00', high: '265' }, 'EUR', euro)).toEqual({ text: '€ 265.00', range: false })
    expect(agreedPriceText(null, 'EUR', euro)).toBeNull()
    expect(agreedPriceText(undefined, 'EUR', euro)).toBeNull()
    expect(agreedPriceText({ low: '480.00', high: '520.00' }, 'EUR', () => null)).toBeNull()
  })

  const read = catalogueRead()
  const groups = (seesPrices: boolean, locale: 'en' | 'it' = 'en') =>
    render(createElement(ProductGroups, { styles: seesPrices ? read.styles : catalogueRead({}, false).styles, pictures: {}, currency: read.currency, seesPrices, addHeld: null }), locale)
  it('the Products cards: a green flag with the agreed price or range; a product with nothing agreed has NO price; never "from"', () => {
    const html = groups(true)
    const pills = [...html.matchAll(/<span class="[^"]*nds-pill[^"]*success[^"]*"[^>]*>([^<]*)</g)].map((match) => match[1])
    expect(pills).toHaveLength(2)
    expect(pills[0]).toMatch(/480.*–.*520/)
    expect(pills[1]).toMatch(/265/)
    expect(pills[1]).not.toContain('–')
    expect(textOf(html)).not.toMatch(/\bfrom\b|48[.,]50/i)
    expect(textOf(groups(true, 'it'))).not.toMatch(/\bda €/i)
    // Without the price grain: no price at all.
    expect(groups(false)).not.toMatch(/€|480|265/)
  })
  it('the picker\'s cards (the same card part): the agreed price or none, never "from"', () => {
    const [own, range, gloves] = read.styles
    const card = (style: (typeof read.styles)[number]) => textOf(render(createElement(StyleCardView, { style, currency: read.currency, seesPrices: true }), 'en'))
    expect(card(own!)).toMatch(/480.*–.*520/)
    expect(card(range!)).toMatch(/265/)
    expect(card(gloves!)).not.toMatch(/€/)
    for (const style of read.styles) expect(card(style)).not.toMatch(/\bfrom\b/i)
  })
  const page = (detail: ReturnType<typeof styleDetail>, locale: 'en' | 'it' = 'en') =>
    render(
      createElement(ProductPageView, {
        model: { state: 'ready', tab: 'overview', page: portalProductOf(detail, [], PREFIX, locale), asks: MAY_ASK, tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` }, agreedHref: `${PREFIX}/agreed-prices`, techPacks: null },
      }),
      locale,
    )
  const withAgreed = (agreed: { low: string; high: string } | null) => {
    const detail = styleDetail(true)
    return { ...detail, style: { ...detail.style, agreed } }
  }
  it('Your price: the range in bold "for one piece, by quantity and material."; one price "for one piece."; none "No agreed price yet."', () => {
    const ranged = page(withAgreed({ low: '480.00', high: '520.00' }))
    expect(ranged).toMatch(/<b>[^<]*480[^<]*–[^<]*520[^<]*<\/b> for one piece, by quantity and material\./)
    expect(page(withAgreed({ low: '265.00', high: '265.00' }))).toMatch(/<b>[^<]*265[^<]*<\/b> for one piece\./)
    expect(textOf(page(withAgreed(null)))).toContain('No agreed price yet.')
    expect(textOf(page(withAgreed(null)))).not.toMatch(/€/)
    expect(page(withAgreed({ low: '480.00', high: '520.00' }), 'it')).toMatch(/<\/b> per un pezzo, secondo la quantità e il materiale\./)
    expect(textOf(page(withAgreed(null), 'it'))).toContain('Ancora nessun prezzo concordato.')
    // Without the grain: the role's words, no price.
    expect(textOf(page(styleDetail(false)))).toContain('Prices are not part of your access.')
  })
  it('the "from" words are gone in en and it; the new ones are there', () => {
    const flat = (value: unknown, at = ''): Record<string, unknown> =>
      value && typeof value === 'object' ? Object.assign({}, ...Object.entries(value).map(([key, inner]) => flat(inner, at ? `${at}.${key}` : key))) : { [at]: value }
    for (const locale of LOCALES) {
      const product = flat(CATALOGUE[locale]['portal-product'] ?? {})
      const ordering = flat(CATALOGUE[locale]['portal-ordering'] ?? {})
      expect(['overview.price.from', 'list.from'].filter((key) => key in product), locale).toEqual([])
      expect('card.from' in ordering, locale).toBe(false)
      expect(['overview.price.one', 'overview.price.range', 'overview.price.none'].filter((key) => !(key in product)), locale).toEqual([])
    }
  })
})

// ---- owr-s4-34 (full list row 12, design/full-list-2026-12-02; the Owner's 3A of 2026-12-02; prototype prod.js:133-138 `prodChanges`,
// door portal; :181 `prodChange`) -----------------------------------------------------------------------------------------------------
describe('owr-s4-34 — the customer\'s own change asks on the product page', () => {
  const ROWS = [
    { id: 'a2', words: 'Reflective piping on the back', state: 'OPEN' as const, at: '2026-12-02T09:15:00.000Z' },
    { id: 'a1', words: 'A wider collar', state: 'DONE' as const, at: '2026-11-28T14:05:00.000Z' },
    { id: 'a0', words: 'Gold zips', state: 'CLOSED' as const, at: '2026-11-20T08:00:00.000Z' },
  ]
  const view = (asks: ProductPageModel['asks'], locale: 'en' | 'it' = 'en') =>
    render(
      createElement(ProductPageView, {
        model: { state: 'ready', tab: 'overview', page: portalProductOf(styleDetail(), [], PREFIX, locale), asks, tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` }, agreedHref: null, techPacks: null },
      }),
      locale,
    )
  const section = (html: string) => html.slice(html.indexOf('id="pp-change"'))

  it('the card model: the read\'s rows and its "may"; loading, a failed read; the field only when the read says this person may ask', () => {
    const value = { asks: ROWS, may: { ask: true, held: null } }
    expect(changeAsksCardOf({ status: 'ready', value }, false, null)).toEqual({ state: 'ready', rows: ROWS, mayAsk: true, sending: false, failed: null })
    expect(changeAsksCardOf({ status: 'ready', value: { asks: ROWS, may: { ask: false, held: 'NOT_OWN' as const } } }, false, null).mayAsk).toBe(false)
    expect(changeAsksCardOf({ status: 'loading' }, false, null)).toMatchObject({ state: 'loading', rows: [], mayAsk: false })
    expect(changeAsksCardOf({ status: 'error' }, true, 'overview.change.failed')).toMatchObject({ state: 'error', mayAsk: false, sending: true, failed: 'overview.change.failed' })
    expect(changeAsksCardOf({ status: 'none' }, false, null).state).toBe('loading')
  })

  it('each ask: its words, "You · <day time>", Open / Done / Closed; the count; yellow while one is open; no "No change is asked."', () => {
    const html = section(view({ state: 'ready', rows: ROWS, mayAsk: true, sending: false, failed: null }))
    const text = textOf(html)
    expect(text).toContain('Reflective piping on the back You · 02/12 10:15 Open')
    expect(text).toContain('A wider collar You · 28/11 15:05 Done')
    expect(text).toContain('Gold zips You · 20/11 09:00 Closed')
    expect(text).not.toContain('No change is asked.')
    expect(html.match(/class="fw-pprod-askrow"/g)).toHaveLength(3)
    expect(html).toContain('fw-sec-tone-yellow')
    expect(section(view({ state: 'ready', rows: ROWS.slice(1), mayAsk: true, sending: false, failed: null }))).not.toContain('fw-sec-tone-yellow')
    // the field after the rows
    expect(html.indexOf('fw-pprod-ask"')).toBeGreaterThan(html.lastIndexOf('fw-pprod-askrow'))
    // Italian (voi)
    const it = textOf(section(view({ state: 'ready', rows: ROWS, mayAsk: true, sending: false, failed: null }, 'it')))
    expect(it).toContain('Voi · 02/12 10:15 Aperta')
    expect(it).toContain('Fatta')
    expect(it).toContain('Chiusa')
  })

  it('the design\'s `may ? field : \'\'`: no field when the read says no (not its own design, no right, a preview) — no held button', () => {
    const html = section(view({ state: 'ready', rows: [], mayAsk: false, sending: false, failed: null }))
    expect(textOf(html)).toContain('No change is asked.')
    expect(html).not.toContain('What must change?')
    expect(html).not.toContain('fw-pprod-ask"')
    expect(textOf(section(view({ state: 'ready', rows: ROWS.slice(1), mayAsk: false, sending: false, failed: null })))).toContain('A wider collar')
  })

  it('reading, a failed read, a send in progress (held, said), a failed send in words; never a 0 or a raw code', () => {
    expect(textOf(section(view({ state: 'loading', rows: [], mayAsk: false, sending: false, failed: null })))).toContain('Reading your asks…')
    expect(textOf(section(view({ state: 'error', rows: [], mayAsk: false, sending: false, failed: null })))).toContain('Your asks could not be read.')
    const sending = section(view({ state: 'ready', rows: [], mayAsk: true, sending: true, failed: null }))
    expect(sending).toContain('Sending the ask…')
    const failed = textOf(section(view({ state: 'ready', rows: [], mayAsk: true, sending: false, failed: 'overview.change.failed' })))
    expect(failed).toContain('The ask was not sent. Try again.')
    expect(failed).not.toMatch(/overview\.change|NOT_OWN|NO_RIGHT/)
  })

  it('the container: GET and POST the asks route (ONE Idempotency-Key per press), read again after a failed send; the words of the design', () => {
    const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    expect(api).toContain('const changeAsksPath = (styleId: string) => `/portal/catalogue/${encodeURIComponent(styleId)}/change-asks`')
    expect(api).toContain('api.post(changeAsksPath(styleId), { body: { words }, schema: changeAsksSchema, idempotencyKey: newIdempotencyKey() })')
    const hook = readFileSync(new URL('./use-change-asks.ts', import.meta.url), 'utf8')
    expect(hook).toContain("setFailed('overview.change.failed')")
    expect(hook).toContain('setTick((n) => n + 1)')
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['portal-product'] ?? {}
      for (const key of ['you', 'reading', 'readFailed', 'failed', 'sending', 'info', 'state.OPEN', 'state.DONE', 'state.CLOSED']) expect(words[`overview.change.${key}`], `${locale} ${key}`).toEqual(expect.any(String))
    }
    expect(CATALOGUE.en['portal-product']?.['overview.change.info']).toBe('Tell the factory what to change in this design. The factory answers in a new revision.')
  })
})

// owr-s2-fl3 (plan row 8, the Owner's yes 2026-12-02; design prod.js:34 `prodOrders` lists every order not gone, drafts too — :80 the row
// `<b>${portalNo(o)}</b> · ${o.subject}<small>${lifeWords(o)}</small>`): a draft keeper's Draft order with the product is a row — "Draft" in
// place of a number (D7: none before its Send), its subject, the life word "Draft"; it opens the draft. The count stays the card's (the
// API's ordersWith counts the same drafts for the same reader). Written, not run (Owner rule: checks at the end).
describe('owr-s2-fl3 — a draft keeper\'s Draft order with the product', () => {
  const draftRow: PortalOrderRow = { kind: 'DRAFT', id: 'beta-draft-1', customerRef: null, subject: 'Spring kit 2027', yourNumber: null, words: { it: 'Bozza', en: 'Draft' }, status: null, picture: null }

  it('the read takes a DRAFT row (status null) and keeps no amount', async () => {
    const raw = { items: [{ ...draftRow, number: null, netAmount: null, currency: 'EUR' }, betaOrder], count: 2 }
    const api = { get: (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => Promise.resolve(options.schema.parse(raw)) } as unknown as ApiClient
    const answer = await fetchOrdersWith(api, 'DEMO-JKT-01')
    expect(answer.items[0]).toMatchObject({ kind: 'DRAFT', status: null, yourNumber: null })
    expect(keysOf(answer).filter((key) => /amount|price|currency/i.test(key))).toEqual([])
  })

  it('the model: "Draft" and its subject, no number, the life word, it opens the draft; kept (never a cancelled order); the count is the card\'s', () => {
    const page = portalProductOf(styleDetail(), [draftRow, betaOrder], PREFIX, 'en')
    expect(page.orders?.[0]).toEqual({ id: 'beta-draft-1', kind: 'DRAFT', href: `${PREFIX}/orders/new?draft=beta-draft-1`, number: 'Draft', subject: 'Spring kit 2027', state: 'Draft', picture: null })
    expect(JSON.stringify(page.orders?.[0])).not.toMatch(/Your order/)
    expect(keptOrders([draftRow]).map((row) => row.id)).toEqual(['beta-draft-1'])
    expect(page.orderCount).toBe(orderCountOf(styleDetail().style.orders, keptOrders([draftRow, betaOrder])))
    // no subject: its PO; neither: "Draft" alone (no " · " part)
    expect(portalProductOf(styleDetail(), [{ ...draftRow, subject: null, customerRef: 'PO-77' }], PREFIX, 'it').orders?.[0]).toMatchObject({ number: 'Bozza', subject: 'PO-77', state: 'Bozza' })
    expect(portalProductOf(styleDetail(), [{ ...draftRow, subject: null }], PREFIX, 'en').orders?.[0]).toMatchObject({ number: 'Draft', subject: null })
  })

  it('drawn: "Draft · Spring kit 2027" with no number, linked to the draft; it + en', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = render(
        createElement(ProductPageView, {
          model: { state: 'ready', tab: 'overview', page: portalProductOf(styleDetail(), [draftRow, betaOrder], PREFIX, locale), asks: MAY_ASK, tabHrefs: { overview: `${PREFIX}/catalogue/s1`, sizes: `${PREFIX}/catalogue/s1?tab=sizes` }, agreedHref: null, techPacks: null },
        }),
        locale,
      )
      const from = html.indexOf('class="fw-pprod-rows"')
      const rows = html.slice(from, html.indexOf('</ul>', from))
      const word = locale === 'it' ? 'Bozza' : 'Draft'
      // the draft's row first (the read's order), then the order's
      const first = rows.slice(0, rows.indexOf('</li>'))
      expect(textOf(first), locale).toContain(`${word} · Spring kit 2027`)
      expect(first, locale).toContain(`href="${PREFIX}/orders/new?draft=beta-draft-1"`)
      expect(textOf(first), locale).not.toMatch(/Your order|Il vostro ordine/)
      expect(textOf(rows), locale).toContain(locale === 'it' ? 'Il vostro ordine 12' : 'Your order 12')
    }
  })
})
