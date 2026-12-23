import { PROTECTIVE_TYPES, sheetFactsOf, sheetPicturesOf as sheetPictureRule, typeWordOf, type SheetFacts, type SheetPart } from '@nexus/factory-domain/product/sheet/paper'
import { PPE_CATEGORIES, PRODUCT_TYPES, type PpeCategory, type ProductType } from '@nexus/factory-domain/product/styles/rules'
import { PORTAL_ASK_MAX } from '@nexus/factory-domain/product/changes/portal-asks'
import type { Locale } from '../../../../lib/i18n/locales'
import { SHEET_LABEL, sheetFootOf, sheetRowsOf, type SheetValue, type SheetWords } from '../../../../lib/product-sheet/sheet-words'
import type { StyleDetail } from '../api'
import { isPpe, pictureSrc, styleName } from '../model'
// owr-s4-20c (look round 4 SP-5 / W67 b): an order's ONE name in the customer's sheets — its subject, else its PO (S2's rule, read only).
import { rowTitleOf } from '../../orders/sheet/model'
// owr-s2-fl3 (plan row 8): a draft row opens the draft (New order's own address).
import { newOrderHref } from '../../neworder/model'
import type { PortalChangeAsks, PortalOrderRow, PortalProductSizes, PortalTechPackRow } from './api'
import type { RoundRead } from '../../samples/api'

/**
 * owb-pd4 step 4.5 (design § 5q "Customer", § 5r "Customer"; gap G9; prototype prod.js prodTabs / prodBody / prodSizesTab, door
 * portal) — the customer's product page, pure: one head (the picture, the sizes, the
 * colours, Your price — only with the price grain —, "Order again") and small tabs under it: Orders · Sizes & measurements · Tech pack ·
 * Samples · Ask for a change. Built only from the
 * customer's own reads: the catalogue's style read (its own designs and the range priced for it — another customer's product
 * answers 404) and its own orders. Never a cost, a revision, a route or the factory's product code.
 */

export type ProductTab = 'orders' | 'sizes' | 'papers' | 'samples' | 'change'
/** The tabs a reader gets, in this order: the orders and the samples only for who reads them. */
export const productTabsFor = (may: { readonly orders: boolean; readonly samples: boolean }): ProductTab[] => [...(may.orders ? (['orders'] as const) : []), 'sizes', 'papers', ...(may.samples ? (['samples'] as const) : []), 'change']
/** The tab an address asks for, when this reader has it; else the first one (an older address says "overview"). */
export const productTabOf = (value: string | null | undefined, tabs: readonly ProductTab[]): ProductTab => tabs.find((tab) => tab === value) ?? tabs[0]!

/** `/p/<party>/catalogue/<styleId>`, with `?tab=` for one of its tabs. */
export const productHref = (prefix: string, styleId: string, tab: ProductTab | null = null): string => `${prefix}/catalogue/${encodeURIComponent(styleId)}${tab ? `?tab=${tab}` : ''}`

/** A sample round of this product, for its Samples tab. */
export interface ProductRound {
  readonly id: string
  readonly kind: string
  readonly roundNo: number
  readonly status: RoundRead['status']
  readonly day: string | null
  /** Where it is decided or looked at. */
  readonly href: string
}
export const roundsOf = (rounds: readonly RoundRead[], styleId: string, prefix: string): ProductRound[] =>
  rounds
    .filter((round) => round.style.id === styleId)
    .map((round) => ({ id: round.id, kind: round.kind, roundNo: round.roundNo, status: round.status, day: round.dueDate, href: `${prefix}/samples?style=${encodeURIComponent(styleId)}${round.waitingRequestId ? `&decide=${encodeURIComponent(round.waitingRequestId)}` : ''}` }))

export interface PortalProductPage {
  name: string
  /** Their own design (private label) or the factory's range priced for them. */
  family: 'OWN' | 'RANGE'
  type: string
  ppe: StyleDetail['style']['ppe']
  /** owr-s4-14b (item 10; design prod.js:14 PROTECTIVE, :81): a protective kind (suit, jacket, gloves) or a style made as PPE — the facts'
   *  Protection row and the sheet's PROTECTION only for these, as the customer's sheet PDF (factory-domain product/sheet isProtective). */
  protective: boolean
  /** owr-s4-14b: `list` = the sizes in the range's order (the Sizes card's chips, design prod.js:76 portal `.szb`). */
  sizes: { range: string; list: string[]; base: string | null }
  /** owr-s4-14b (item 10; design prod.js:81 "Materials"): the material names of the Sizes read (as the sheet PDF prints them); null: that read
   *  is not there (the row is not drawn — never a "Not chosen yet" the page does not know). */
  materials: string[] | null
  /** Its colours by name; the customer chooses one on the order. */
  colours: readonly string[]
  /** The leathers it is offered in; empty: none to choose, or an older answer. */
  leathers: readonly string[]
  /** The last order with it ("Order again" copies its lines); null: none, or not this reader's to read. */
  last: { readonly orderId: string; readonly href: string; readonly number: string | null; readonly day: string; readonly pieces: number } | null
  /** Your price — only for a person with the price grain; null otherwise (never a 0). owr-s4-14b (item 10; design prod.js:82): no table per
   *  colour any more (the design draws one sentence and the "Agreed prices" button; that page shows the agreed price of each). */
  price: { currency: string; agreed: { low: string; high: string } | null } | null
  /** Your orders with it; null: not read (no orders right). owr-s4-14b (item 10; design prod.js:80 `<b>${num(o)}</b> · ${o.subject}` +
   *  `<small>${lifeWords(o)}</small>`): the order's own number, its subject when the read names one, its life words. owr-s4-19 (SP-5 /
   *  W67; `orderPic(o, 28)`): the ORDER's own picture as the read sends it (its small address, its count of styles; null: none) — never
   *  the product's picture; `kind` says which of the customer's records it is (an order, or a Draft/Sent order). owr-s2-fl3 (plan row 8;
   *  design prod.js:34 `prodOrders` lists drafts): DRAFT — a draft keeper's Draft order: "Draft" in place of a number (D7), it opens the draft. */
  orders: Array<{ id: string; kind: 'ORDER' | 'REQUEST' | 'DRAFT'; href: string; number: string; subject: string | null; state: string; picture: OrderRowPicture | null }> | null
  /**
   * owr-s4-15b (look round 3 SP-5 / W67: the card said "in 4 orders", the page "5 orders of yours" — it counted the cancelled one; design
   * prod.js:36 `prodOrders` leaves a gone order out, :148 the card and :85 the page count the SAME list): THE count of the customer's orders
   * with it — the catalogue's own count (the card's, `style.orders`: its orders, a cancelled one left out), else the rows kept; null: not read.
   */
  orderCount: number | null
  // ---- owb-pd5 (step 5.0; pd4s s.3): the product's own Sizes read (its newest released revision) ----
  /** The main picture's address; null: none, or the read not answered. */
  picture: string | null
  /** The size table, how to measure and the protectors; null: the read failed or is not there yet (the page says so). */
  measures: PortalMeasures | null
  /** owr-s4-f4 (PRODUCTS row 5; design prod.js:211 "Your measurement sheets"): the customer's own made-to-measure lines of this product,
   *  each "here" or "waits", opening its order's Files tab; none for a product in sizes or a person who does not read the orders. */
  sheets: Array<{ orderId: string; number: string | null; piece: number; state: 'FILE' | 'TYPED' | 'MISSING'; href: string }>
  // ---- owb-pd-lm18 (look match A9, prototype prodBody portal "Design"): the sheet page ----
  /**
   * owr-s4-20c (look round 4 SP-5 / W67 d: the page's sheet ≠ the PDF its "Download the sheet" gives — another name, TYPE "Jacket" against
   * "Seed touring jacket", Front only, "This sheet never shows a price."; design prod.js:142-143 ONE paper): THE customer's sheet PDF — its
   * facts (the Sizes read's `sheet`, the PDF's own read), its rows by the ONE facts function (factory-domain sheetFactsOf, door portal) in
   * the page's words (lib/product-sheet sheet-words, as the office's sheet), the two slots Front and Back (null: "No picture") and its foot
   * "<company> · no price on this page". Without the Sizes read the Material row is not drawn (never a "Not chosen yet" the page does not know).
   * The page keeps the PDF's name and its type word only, never the facts object (the customer's page model holds no `code` key at all).
   */
  sheet: { name: string; type: SheetPart; rows: Array<{ label: string; value: SheetValue }>; pictures: Array<{ src: string | null; side: 'FRONT' | 'BACK' }>; foot: SheetWords }
}

type SheetSlots = PortalProductPage['sheet']['pictures']

/**
 * The sheet's two pictures, Front then Back (src null: an empty tile) — from the product's own read only (another customer's product answers
 * 404 before any picture). owr-s4-20c: the files the PDF prints (`files`, the Sizes read's `sheet.front` / `.back`) at the addresses this
 * page holds for them (the design pictures of the catalogue read, else the Sizes read's main picture); without them (an older answer) the
 * domain's ONE picture rule (sheetPicturesOf: the FRONT view, else the first; the BACK view, else the next of no view) over the design
 * pictures, and the main picture as the front when there is none.
 */
export function sheetPicturesOf(detail: StyleDetail, main: string | null, files: { front: string | null; back: string | null; mainFileId?: string | null } | null = null): SheetSlots {
  const pictures = (detail.style.pictures ?? []).flatMap((picture) => {
    const src = pictureSrc(picture.url)
    return src ? [{ id: picture.fileId, view: picture.side, isMain: false, src }] : []
  })
  if (files) {
    const mainFileId = files.mainFileId ?? null
    const at = (fileId: string | null): string | null => (fileId === null ? null : (pictures.find((picture) => picture.id === fileId)?.src ?? (mainFileId === fileId ? main : null)))
    return [
      { src: at(files.front), side: 'FRONT' },
      { src: at(files.back), side: 'BACK' },
    ]
  }
  const { front, back } = sheetPictureRule(pictures)
  return [
    { src: front?.src ?? main, side: 'FRONT' },
    { src: back?.src ?? null, side: 'BACK' },
  ]
}

/**
 * owr-s4-20c: the customer's sheet's facts — the PDF's own (the Sizes read's `sheet`), else (an older answer, or no Sizes read) the same
 * facts from the page's own reads; never the code or a revision (the portal paper prints neither).
 */
export function portalSheetFactsOf(detail: StyleDetail, sizes: PortalProductSizes | null, locale: Locale): SheetFacts {
  const sheet = sizes?.sheet
  if (sheet) return { name: sheet.name, code: '', productType: sheet.productType, typeName: sheet.typeName, customerName: sheet.yours ? 'yours' : null, sizes: [...sheet.sizes], madeToMeasure: sheet.madeToMeasure, materials: [...sheet.materials], ppeCategory: sheet.ppeCategory, ppeStandard: sheet.ppeStandard, ppeClass: sheet.ppeClass, released: null, draft: null, companyName: sheet.companyName }
  const style = detail.style
  const productType: ProductType = (PRODUCT_TYPES as readonly string[]).includes(style.productType) ? (style.productType as ProductType) : 'OTHER'
  const ppeCategory: PpeCategory | null = (PPE_CATEGORIES as readonly string[]).includes(style.ppe.category) ? (style.ppe.category as PpeCategory) : null
  return {
    name: styleName(style, locale),
    code: '',
    productType,
    typeName: null,
    customerName: style.ownLabel ? 'yours' : null,
    sizes: [...style.sizes],
    madeToMeasure: sizes?.mode === 'MADE_TO_MEASURE',
    materials: [...(sizes?.materials ?? [])],
    ppeCategory,
    ppeStandard: style.ppe.standard,
    ppeClass: style.ppe.class,
    released: null,
    draft: null,
    companyName: null,
  }
}

/** owr-s4-20c: the page's sheet = the customer's PDF (see `PortalProductPage.sheet`). */
export function portalSheetOf(detail: StyleDetail, sizes: PortalProductSizes | null, locale: Locale): PortalProductPage['sheet'] {
  const facts = portalSheetFactsOf(detail, sizes, locale)
  const rows = sheetRowsOf(sheetFactsOf(facts, 'portal')).filter((row) => sizes !== null || row.label !== SHEET_LABEL.material)
  const files = sizes?.sheet ? { front: sizes.sheet.front, back: sizes.sheet.back, mainFileId: sizes.picture?.fileId ?? null } : null
  return { name: facts.name, type: typeWordOf(facts), rows, pictures: sheetPicturesOf(detail, pictureOf(sizes), files), foot: sheetFootOf(facts.companyName) }
}

/** owr-s4-19: an order row's picture — the small preview's address (null: none yet, or walled) and the order's count of styles ("+N"). */
export interface OrderRowPicture {
  small: { url: string; expiresAt: string } | null
  styleCount: number
}

export interface PortalMeasures {
  mode: 'SIZES' | 'MADE_TO_MEASURE'
  sizes: string[]
  base: string | null
  /** One row per point: its values in mm, in the sizes' order (null: no value for that size). */
  rows: Array<{ code: string; name: string; values: Array<number | null> }>
  howTo: Array<{ code: string; name: string; text: string }>
  protectors: Array<{ zone: string; level: 'LEVEL_2' | 'LEVEL_1' | 'NONE' }>
}

/** The Sizes read as the page draws it: the table in the sizes' order, only the points that say how to measure, the protectors. */
export function measuresOf(read: PortalProductSizes): PortalMeasures {
  return {
    mode: read.mode,
    sizes: read.sizes,
    base: read.baseSize,
    rows: read.points.map((point) => ({ code: point.code, name: point.name, values: read.sizes.map((size) => point.values[size] ?? null) })),
    howTo: read.points.flatMap((point) => (point.howTo?.trim() ? [{ code: point.code, name: point.name, text: point.howTo.trim() }] : [])),
    protectors: read.protectors,
  }
}

/** The picture's address through this app (the API's own path); null: none, or an address this app does not show. */
export function pictureOf(read: PortalProductSizes | null): string | null {
  return read?.picture ? pictureSrc(read.picture.url) : null
}

/**
 * The order's own words in the customer's language (design prod.js:80 `portalNo(o)` · `o.subject`): its number ("Your order 12") and its
 * subject beside it; no number → its PO, else the request's subject alone (then no second part: never a dangling "·").
 */
function orderWords(row: PortalOrderRow, locale: Locale): { number: string; subject: string | null } {
  // owr-s2-fl3 (D7: no number before its Send): a draft says "Draft" — the read's own words for it (the Sheet's and Home's word) — and
  // beside it its ONE name of the customer's sheets (its subject, else its PO; none: no " · " part).
  if (row.kind === 'DRAFT') return { number: row.words[locale], subject: rowTitleOf(row) }
  const number = row.yourNumber?.words[locale] ?? null
  const subject = row.subject?.trim() || null
  // owr-s4-20c (look round 4 SP-5 / W67 b: order 10 showed no " · " although the Orders list names it "S5-LOOK restricted floor test" — its
  // PO; the read sends it, as `customerRef`): beside the number, the order's ONE name of the customer's sheets — its subject, else its PO
  // (S2's rowTitleOf, the Orders list's "Subject · product" column). None: no " · " part.
  if (number) return { number, subject: rowTitleOf(row) }
  return { number: row.customerRef ?? subject ?? '—', subject: row.customerRef && subject ? subject : null }
}

/** owr-s4-14b (item 10; design prod.js:76): the Sizes card's answer — made to measure, "50 to 54. The base size is 52.", one size, none. */
export type SizesAnswer = { kind: 'mtm' } | { kind: 'range'; first: string; last: string; base: string | null } | { kind: 'one'; size: string; base: string | null } | { kind: 'none' }
export function sizesAnswerOf(page: Pick<PortalProductPage, 'sizes' | 'measures'>): SizesAnswer {
  if (page.measures?.mode === 'MADE_TO_MEASURE') return { kind: 'mtm' }
  const list = page.sizes.list
  if (list.length === 0) return { kind: 'none' }
  const base = page.sizes.base && list.includes(page.sizes.base) ? page.sizes.base : null
  return list.length === 1 ? { kind: 'one', size: list[0]!, base } : { kind: 'range', first: list[0]!, last: list[list.length - 1]!, base }
}

/**
 * owr-s4-14b (item 10; design prod.js:81 `['Materials', p.leathers.length ? leathers.join(' · ') : PROTECTIVE ? 'Not chosen yet' : 'Fabric']`,
 * :142 the sheet's MATERIAL): the names joined " · ", else "Not chosen yet" (a protective product), else "Fabric"; null: the Sizes read is
 * not there (no row).
 */
export function materialOf(page: Pick<PortalProductPage, 'materials' | 'protective'>): { text: string } | { key: 'notChosen' | 'fabric' } | null {
  if (page.materials === null) return null
  if (page.materials.length > 0) return { text: page.materials.join(' · ') }
  return { key: page.protective ? 'notChosen' : 'fabric' }
}

/** owr-s4-14b (item 10; design prod.js:82 acts `sbtn('go', 'portal|pricelist', 'Agreed prices', 'tag')`): the portal's Agreed prices page —
 *  only for a person who sees prices and reads the orders (the page's own door: portal.salesOrders.view + the price grain); else none. */
export const agreedPricesHref = (prefix: string, facts: { readonly seesPrices: boolean; readonly readsOrders: boolean }): string | null =>
  facts.seesPrices && facts.readsOrders ? `${prefix}/agreed-prices` : null

/** "What must change?" is at most 200 characters (design prod.js:137 `maxlength="200"`, :181 `.slice(0, 200)`; the API's PORTAL_ASK_MAX). */
export const CHANGE_MAX = PORTAL_ASK_MAX

/**
 * owr-s4-34 (full list row 12; the Owner's 3A; prototype prod.js:133-138 `prodChanges`, door portal): the section "Ask the factory for a
 * change" — the customer's own asks (the words, "You" and when, Open / Done / Closed: prod.js:136) and, only when this person may ask now,
 * "What must change?" → "Ask for the change" (prod.js:137 `may ? … : ''`: no field at all otherwise, as the design). Replaces owr-s4-14b's
 * "a New order with the words carried in" (S2's yes 2026-12-02): an ask is a real product change request now.
 */
export interface ChangeAsksCard {
  readonly state: 'loading' | 'ready' | 'error'
  readonly rows: readonly { readonly id: string; readonly words: string; readonly state: PortalChangeAsks['asks'][number]['state']; readonly at: string }[]
  /** The field and its button are drawn (the read says this person may ask now). */
  readonly mayAsk: boolean
  readonly sending: boolean
  /** A send that failed, in words (a key of portal-product); null: none. */
  readonly failed: string | null
}

export function changeAsksCardOf(read: { readonly status: 'loading' | 'ready' | 'error' | 'none'; readonly value?: PortalChangeAsks }, sending: boolean, failed: string | null): ChangeAsksCard {
  if (read.status === 'ready' && read.value) return { state: 'ready', rows: read.value.asks, mayAsk: read.value.may.ask, sending, failed }
  return { state: read.status === 'error' ? 'error' : 'loading', rows: [], mayAsk: false, sending, failed }
}

/** The tone of an ask's state (prod.js:136 `t-yellow` open, `t-emerald` done; closed: the factory said no, neutral). */
export const ASK_STATE_TONE = Object.freeze({ OPEN: 'warning', DONE: 'success', CLOSED: 'neutral' } as const)

/** owr-s4-15b (SP-5 / W67; design prod.js:36): the customer's rows with the product, a cancelled order left out (as the card's count). */
export const keptOrders = <R extends { status?: string | null }>(rows: readonly R[]): R[] => rows.filter((row) => row.status !== 'CANCELLED')

/** THE count (see `orderCount`): the catalogue's count of the card when the read sends it, else the rows kept. */
export const orderCountOf = (catalogue: number | undefined, kept: readonly unknown[]): number => catalogue ?? kept.length

export function portalProductOf(detail: StyleDetail, orders: readonly PortalOrderRow[] | null, prefix: string, locale: Locale, sizes: PortalProductSizes | null = null): PortalProductPage {
  const style = detail.style
  return {
    name: styleName(style, locale),
    family: style.ownLabel ? 'OWN' : 'RANGE',
    type: style.productType,
    ppe: style.ppe,
    protective: (PROTECTIVE_TYPES as readonly string[]).includes(style.productType) || isPpe(style.ppe.category),
    sizes: { range: style.range, list: [...style.sizes], base: style.baseSize },
    materials: sizes ? (sizes.materials ?? null) : null,
    colours: style.colours.map((colour) => colour.name),
    leathers: style.leathers ?? [],
    last: style.last ? { orderId: style.last.orderId, href: `${prefix}/orders/${encodeURIComponent(style.last.orderId)}`, number: style.last.yourNumber?.words[locale] ?? null, day: style.last.day, pieces: style.last.pieces } : null,
    // owr-s4-33 (plan row 13, 4A): the customer's AGREED prices only (design prod.js:82 "Your price"); none agreed: "No agreed price yet."
    price: detail.seesPrices ? { currency: detail.currency, agreed: style.agreed ?? null } : null,
    orders:
      orders === null
        ? null
        : keptOrders(orders).map((row) => ({
            id: row.id,
            kind: row.kind,
            // owr-s2-fl3: a draft opens the draft (New order with `draft=`, as the Orders page and the catalogue open one).
            href: row.kind === 'ORDER' ? `${prefix}/orders/${encodeURIComponent(row.id)}` : row.kind === 'DRAFT' ? newOrderHref(prefix, { draft: row.id }) : `${prefix}/orders/requests/${encodeURIComponent(row.id)}`,
            ...orderWords(row, locale),
            state: row.words[locale],
            picture: row.picture ? { small: row.picture.small ? { url: row.picture.small.url, expiresAt: row.picture.small.expiresAt } : null, styleCount: row.picture.styleCount } : null,
          })),
    orderCount: orders === null ? null : orderCountOf(style.orders, keptOrders(orders)),
    picture: pictureOf(sizes),
    measures: sizes ? measuresOf(sizes) : null,
    sheets: (sizes?.sheets ?? []).map((row) => ({ ...row, href: `${prefix}/orders/${encodeURIComponent(row.orderId)}?tab=files` })), // owr-s4-f4
    sheet: portalSheetOf(detail, sizes, locale),
  }
}

/** owr-s4-11 (look SP-P9, prototype prodBand `prodPic(p, 36)`): the band's picture — the sheet's front, else the main picture; null: none. */
export const bandPictureOf = (page: Pick<PortalProductPage, 'picture' | 'sheet'>): string | null => page.sheet.pictures.find((picture) => picture.side !== 'BACK')?.src ?? page.picture

/** What the page shows for a read that failed: another customer's product, or one gone, is "not in your catalogue" — never its data. */
export const readStateOf = (error: { kind?: string } | null): 'missing' | 'error' => (error?.kind === 'not_found' || error?.kind === 'forbidden' ? 'missing' : 'error')

// ---- owr-s4-7 (round 38 techPortalCard, row TP-15): the card "Tech pack" on the customer's OWN design ------------------------------

/** The card's state: the read on its way, its answer, or failed (one line with Try again). */
export interface TechPackCard {
  read: 'loading' | 'ready' | 'error'
  /** Newest first. */
  packs: PortalTechPackRow[]
  /** The one being downloaded (its button waits). */
  busyId: string | null
  /** The last download failed (a quiet line says so). */
  failed: boolean
  /** The person may download (portal.samples.view, the right of the brand copies); false: the button is held with why. */
  mayDownload: boolean
}

/**
 * The card stands on the customer's OWN design only: the factory's range gets none, and a read that answers 404 (or 403) gets none —
 * nothing of another customer's design is ever said. `null`: no card.
 */
export function techPackCardOf(page: Pick<PortalProductPage, 'family'> | null, read: { status: 'loading' } | { status: 'ready'; packs: readonly PortalTechPackRow[] } | { status: 'error' } | { status: 'none' }, busyId: string | null, failed: boolean, mayDownload: boolean): TechPackCard | null {
  if (!page || page.family !== 'OWN' || read.status === 'none') return null
  return { read: read.status, packs: read.status === 'ready' ? newestPacksFirst(read.packs) : [], busyId, failed, mayDownload }
}

/** A failed read in the card's terms: another customer's design, or one gone, is no card at all; anything else says it failed. */
export const techPackReadOf = (error: { kind?: string } | null): 'none' | 'error' => (error?.kind === 'not_found' || error?.kind === 'forbidden' ? 'none' : 'error')

/** Newest first (the prototype reverses the PDFs: the last made stands first). */
export const newestPacksFirst = (packs: readonly PortalTechPackRow[]): PortalTechPackRow[] =>
  [...packs].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.label.localeCompare(a.label, undefined, { numeric: true }))

/** The answer: "The newest one is version {v}. Work from the newest one." (the newest's label) / "No tech pack yet. …" (none). */
export function techPackAnswerOf(packs: readonly PortalTechPackRow[]): { kind: 'newest'; version: string } | { kind: 'none' } {
  const newest = newestPacksFirst(packs)[0]
  return newest ? { kind: 'newest', version: newest.label } : { kind: 'none' }
}

/** The language of a PDF in the page's words (a key), or the code itself for one the page does not know. */
export const techPackLanguageOf = (language: string): { key: string } | { text: string } => (language === 'en' || language === 'it' ? { key: `overview.techPack.language.${language}` } : { text: language.toUpperCase() })

/** The file name a download is saved under (prototype techPdfName): "<Name>-tech-pack-<label>-customer-<lang>.pdf"; never a factory code. */
export function techPackFileName(name: string, pack: Pick<PortalTechPackRow, 'label' | 'language'>): string {
  const base = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product'
  return `${base}-tech-pack-${pack.label}-customer-${pack.language}.pdf`
}
