import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BRAND_ALPHA, BRAND_BETA } from '../../../../lib/testing/two-brands'
import { styleDetail } from '../../neworder/design-data'
import { fetchOrdersWith, fetchTechPacks, type PortalOrderRow, type PortalProductSizes, type PortalTechPackRow } from './api'
import { measuresOf, newestPacksFirst, pictureOf, portalProductOf, productHref, productTabOf, readStateOf, sheetPicturesOf, techPackAnswerOf, techPackCardOf, techPackFileName, techPackReadOf } from './product-model'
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

/** Customer B's own order with the product (made up: Brand Beta). */
const betaOrder: PortalOrderRow = {
  kind: 'ORDER',
  id: BRAND_BETA.ids.order,
  customerRef: BRAND_BETA.customerRef,
  subject: null,
  yourNumber: { seq: 12, words: { it: 'Il vostro ordine 12', en: 'Your order 12' } },
  orderedOn: '2026-11-02',
  words: { it: 'In produzione', en: 'In production' },
  pieces: { ordered: 24, shipped: 0, open: 24 },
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
    expect(page.orders?.[0]).toEqual({ id: BRAND_BETA.ids.order, href: `${PREFIX}/orders/${BRAND_BETA.ids.order}`, label: 'Your order 12', state: 'In production', pieces: 24, on: '2026-11-02' })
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
  it('with the price grain: the price per colour as the read sends it', () => {
    const detail = styleDetail(true)
    const page = portalProductOf(detail, [], PREFIX, 'en')
    expect(page.price?.byColour.length).toBe(detail.style.colourways.length)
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
  it('no design picture in the read: the main picture of the Sizes read stands as the front; none at all → none', () => {
    const base = styleDetail()
    expect(sheetPicturesOf(base, 'data:image/png;base64,TQ==')).toEqual([{ src: 'data:image/png;base64,TQ==', side: 'FRONT' }])
    expect(sheetPicturesOf(base, null)).toEqual([])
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
    askHref: `${PREFIX}/orders/new`,
    askHeld: null,
    sheetHref: `${PREFIX}/catalogue/s1/sheet`,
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
    expect(text).not.toMatch(/€/)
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
