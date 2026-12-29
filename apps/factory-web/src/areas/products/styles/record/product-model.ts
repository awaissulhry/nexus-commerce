import type { PictureView, StylePicturesView } from '@nexus/factory-domain/product/images/contracts'
import type { LeathersView, ProductView, RouteSummaryStep, StyleOrderLine, StyleUsed, StyleView } from '../api'
// owr-s5-f5a (rows 7 + 9; prod.js:80 = mat.js:60 `office|order|<id>|lines`): the ONE way to an order's Lines (a Draft / Sent order's too).
import { linesPageOf } from '../../../sales/orders/list/office-sheet/map' // owr-s2-fx17: a VIEW link to the order's Lines (never its Add a line window)
import { GATE_ITEMS, type GateItemCode } from '@nexus/factory-domain/product/release/gate'
import type { GateSummaryRow } from './overview/api'
import { findingWords, fixHref, type GateFacts, type Say } from '../release/model'
import type { GateView } from '../release/api'
import { departmentToneOf, type Department } from '../../../../lib/department/model'
import { pictureSrc, ordered } from './gallery/gallery-model'
import { isOneSize } from '@nexus/factory-domain/product/sheet/paper'
import type { StyleAbilities } from '../model'
import { sized } from '../../../../lib/size'

/**
 * owb-pd4 (steps 4.2–4.4; design § 5q, § 5r, prototype prod.js prodBand / prodBody / prodSizesTab) — the product page's own rules,
 * pure: the band's picture and "made for", the Product sheet's file name, which Overview sections a person gets, "How it is made" as
 * departments (never a minute), Where it is used, the riders' measurement sheets and How to measure. The views draw these; the tests
 * hold them.
 */

// ---- the band (step 4.2) --------------------------------------------------------------------------------------------------------

/** The design pictures: the main one first, then the next in the gallery's order (front and back); only pictures with an address. */
export function mainPicturesOf(view: StylePicturesView | null | undefined, count = 2): PictureView[] {
  if (!view) return []
  const all = ordered(view).filter((picture) => picture.look !== null)
  const main = all.find((picture) => picture.isMain) ?? all[0]
  if (!main) return []
  return [main, ...all.filter((picture) => picture.id !== main.id)].slice(0, count)
}

/** The band's picture: the main design picture's address, or null (the band then draws none). */
export const bandPictureOf = (view: StylePicturesView | null | undefined): string | null => {
  const main = mainPicturesOf(view, 1)[0]
  return main ? pictureSrc(main) : null
}

/**
 * owr-s4-14b (look C4 / SP-4; design prod.js:81 Product facts "Materials", :142 the sheet's "Material") → owr-s4-15b (look round 3 C4:
 * "Not chosen yet" on the Overview and the sheet while the Tech pack cover named "Seed cowhide 1.2 mm"): the product's main material in
 * words — the leathers read's `mainMaterial`, the server's ONE rule (factory-domain sheet/paper mainMaterialNamesOf: the leathers, else the
 * main line's material, else the leather lines), joined " · "; null: none known (the facts say "Not chosen yet", or "Fabric").
 */
export function materialWordsOf(leathers: Pick<LeathersView, 'mainMaterial'> | null | undefined): string | null {
  const names = (leathers?.mainMaterial ?? []).map((name) => name.trim()).filter((name) => name !== '')
  return names.length > 0 ? names.join(' · ') : null
}

/** "Made for ⟨customer⟩" / "Our range" — the band's and the facts' family words. */
export const madeForOf = (style: Pick<StyleView, 'brand'>): { key: string; params?: Record<string, string> } =>
  style.brand ? { key: 'family.madeFor', params: { customer: style.brand.name } } : { key: 'family.ourRange' }

/**
 * owr-s4-6 (C4; design prod.js:180): "Product sheet (PDF)" and Overview › Design "Download the sheet" download the API's PDF at once,
 * saved as "<Name>-product-sheet.pdf" — the same name the API gives it (ONE rule, the domain's). owr-s4-18 (A7): the sheet's print view
 * (`?sheet=1&print=1`) is gone — the design has no print view; the sheet is the PDF.
 */
export { sheetFileName } from '@nexus/factory-domain/product/sheet/paper'

// ---- the Overview (step 4.3) ----------------------------------------------------------------------------------------------------

/** The Overview's sections in the design's order (answer line first, "Variants and markets" closed at the bottom). */
export type OverviewSection = 'design' | 'facts' | 'sizes' | 'release' | 'prices' | 'made' | 'used' | 'variants'

/**
 * Which sections a person gets (design § 5q "Who"; owb-pd-lm2: the prototype's Overview): Agreed prices for every office reader — the
 * amount only with the price grain, else one line that prices are not in the role; How it is made for every office reader (department
 * names, never minutes); Where it is used with an orders read (orders.view or the designer's own orders); Variants and markets for every
 * reader (its own parts ask their rights).
 */
export function overviewSectionsFor(can: Pick<StyleAbilities, 'view'>, reads: { orders: boolean }): OverviewSection[] {
  if (!can.view) return []
  return ['design', 'facts', 'sizes', 'release', 'prices', 'made', ...(reads.orders ? (['used'] as const) : []), 'variants']
}

/** "How it is made": the route's steps as department chips, in order. A summary step carries no minutes (the API sends none). */
export function howItIsMadeOf(summary: readonly RouteSummaryStep[] | null | undefined): Department[] {
  return (summary ?? []).map((step) => ({ no: step.number, tone: departmentToneOf(step.tone), icon: step.icon, name: step.shortName, shortName: step.shortName, id: step.departmentId }))
}

/** The route summary as the product page reads it: absent (an API before pd1) or empty → null, "no route yet". */
export const routeSummaryOf = (style: Pick<ProductView, 'routeSummary'> | null): RouteSummaryStep[] | null => (style?.routeSummary && style.routeSummary.length > 0 ? style.routeSummary : null)

/**
 * owr-s5-f5a (PRODUCTS rows 7 + 9; design prod.js:80 = mat.js:60 `linkrow`): ONE order row for Overview › Where it is used and Materials ›
 * Open orders need — the order's picture, "number · subject" (owr-s4-f11 W6: none → its customer), its life word and pieces, a door to
 * the order's Lines (a Draft / Sent order: its page's Lines). `number` null: a draft has none yet. `href` null: the person may not open
 * orders (no door).
 */
export interface OrderRow {
  key: string
  kind: 'ORDER' | 'REQUEST'
  id: string
  number: string | null
  subject: string | null
  customer: string | null
  pieces: number
  life: StyleOrderLine['life']
  href: string | null
}

/** Where it is used shows the newest six (prod.js:80 `os.slice(0, 6)`); the read sends no more. */
export const USED_ROWS = 6
/** Open orders need shows four (mat.js:60 `open.orders.slice(0, 4)`). */
export const OPEN_ROWS = 4

/** Where it is used (prod.js:34 `prodOrders`, :80): the read's `used` orders as rows, newest first — every order but a cancelled or withdrawn one. */
export function usedRowsOf(used: StyleUsed | null | undefined, prefix: string, open: boolean): OrderRow[] {
  return (used?.orders ?? []).slice(0, USED_ROWS).map((order) => ({
    key: `${order.kind}:${order.id}`,
    kind: order.kind,
    id: order.id,
    number: order.number,
    subject: order.subject,
    customer: order.customer,
    pieces: order.pieces,
    life: order.life,
    href: open ? linesPageOf(prefix, order) : null,
  }))
}

/** Open orders need (mat.js:59-60): the open orders the card counts, one row each (their lines summed), newest first, the first four. */
export function openOrderRowsOf(lines: readonly StyleOrderLine[], prefix: string, open: boolean, limit = OPEN_ROWS): OrderRow[] {
  const byOrder = new Map<string, OrderRow>()
  for (const line of lines) {
    const row = byOrder.get(line.orderId)
    if (row) row.pieces += line.quantity
    else
      byOrder.set(line.orderId, {
        key: `ORDER:${line.orderId}`,
        kind: 'ORDER',
        id: line.orderId,
        number: line.orderNumber,
        subject: line.subject ?? null,
        customer: line.customer?.name ?? null,
        pieces: line.quantity,
        life: line.life,
        href: open ? linesPageOf(prefix, { kind: 'ORDER', id: line.orderId }) : null,
      })
  }
  return [...byOrder.values()].slice(0, limit)
}

// ---- the Sizes tab (step 4.4) ---------------------------------------------------------------------------------------------------

/** A rider's measurement sheet of a made-to-measure order line: here as a file, typed, or not here yet. */
export interface RiderRow {
  orderId: string
  orderNumber: string
  lineId: string
  customer: string | null
  state: 'FILE' | 'TYPED' | 'MISSING'
}
/** The riders' sheets: one row per open order line that is made to measure (the API marks only those), the missing ones first. */
export function ridersOf(lines: readonly StyleOrderLine[]): RiderRow[] {
  const rank = { MISSING: 0, TYPED: 1, FILE: 2 } as const
  return lines
    .filter((line): line is StyleOrderLine & { measurement: 'FILE' | 'TYPED' | 'MISSING' } => line.measurement !== null)
    .map((line) => ({ orderId: line.orderId, orderNumber: line.orderNumber, lineId: line.lineId, customer: line.customer?.name ?? null, state: line.measurement }))
    .sort((a, b) => rank[a.state] - rank[b.state] || a.orderNumber.localeCompare(b.orderNumber))
}

/** How to measure: one plain sentence per point (the point's how-to text in the page's language), in the spec's order. */
export interface HowToRow {
  code: string
  name: string
  text: string | null
}
export function howToOf(points: ReadonlyArray<{ code: string; name: string; nameI18n: Record<string, string> | null; howTo: string | null; seq: number; status: string }>, locale: 'it' | 'en'): HowToRow[] {
  return [...points]
    .filter((point) => point.status !== 'ARCHIVED')
    .sort((a, b) => a.seq - b.seq)
    .map((point) => ({ code: point.code, name: point.nameI18n?.[locale]?.trim() || point.name, text: point.howTo?.trim() || null }))
}

// ---- owr-s4-8 step 2 (G4, walk 64; design prototype prod.js, the patterns branch): the Patterns tab's face -------------------------

/** The department of Pattern by its number: given once, never changed, never reused (Department.number, G3; seeded 1 Pattern). */
export const PATTERN_DEPARTMENT = 1

/**
 * The Patterns answer line: the route does not go through Pattern (no pattern), made to measure (a new pattern for each order), or
 * "N pattern pieces for each size" from the revision's pieces — while they are read, or when the read failed, it says so.
 */
export type PatternsAnswer = { kind: 'none' } | { kind: 'mtm' } | { kind: 'pieces'; count: number } | { kind: 'reading' } | { kind: 'failed' }
export function patternsAnswerOf(
  style: Pick<StyleView, 'sizes' | 'mtmAllowed'>,
  route: readonly Pick<RouteSummaryStep, 'number'>[] | null | undefined,
  pieces: { status: 'idle' } | { status: 'loading' } | { status: 'ready'; value: { pieces: readonly unknown[] } } | { status: 'error'; problem: string },
): PatternsAnswer {
  if (!(route ?? []).some((step) => step.number === PATTERN_DEPARTMENT)) return { kind: 'none' }
  if (style.sizes.length === 0 && style.mtmAllowed) return { kind: 'mtm' }
  if (pieces.status === 'ready') return { kind: 'pieces', count: pieces.value.pieces.length }
  return pieces.status === 'error' ? { kind: 'failed' } : { kind: 'reading' }
}

/** The Pattern pieces chips (prototype "Front ×2"): every piece of the revision in its order, how many of it when more than one. */
export function pieceChipsOf(pieces: readonly { id: string; seq: number; name: string; quantity: number }[]): { id: string; name: string; count: number | null }[] {
  return [...pieces].sort((a, b) => a.seq - b.seq).map((piece) => ({ id: piece.id, name: piece.name, count: piece.quantity > 1 ? piece.quantity : null }))
}

/**
 * The Sizes section's answer: "S to XXL. The base size is L.", "Made to measure.", or none chosen yet (a key and its params). owr-s4-15b
 * (look round 3 C4: "ONE to ONE. The base size is ONE." while the list said "One size"; design prod.js:243 PROD_SIZES.part = ['One size']):
 * a one-size product says "One size." (factory-domain sheet/paper isOneSize, the list's and the PDF's rule).
 */
export function sizesAnswerOf(style: Pick<StyleView, 'sizes' | 'baseSize' | 'mtmAllowed'>): { key: string; params?: Record<string, string> } {
  if (style.sizes.length === 0) return style.mtmAllowed ? { key: 'sizes.answer.mtm' } : { key: 'sizes.answer.none' }
  if (style.sizes.length === 1 && isOneSize(style.sizes[0]!)) return { key: 'sizes.answer.oneSize' }
  const range = { from: sized(style.sizes[0]!), to: sized(style.sizes[style.sizes.length - 1]!) }
  if (!style.baseSize) return { key: style.mtmAllowed ? 'sizes.answer.rangeMtmNoBase' : 'sizes.answer.rangeNoBase', params: range }
  return { key: style.mtmAllowed ? 'sizes.answer.rangeMtm' : 'sizes.answer.range', params: { ...range, base: sized(style.baseSize) } }
}

// ---- owr-s4-14b (look C4; design prod.js:84 Before release) ----------------------------------------------------------------------

/** One row of Before release: the thing in words (a phrase of the studio's or the release step's catalogue) and where it is fixed. */
export interface BeforeReleaseRow {
  words: Say
  href: string | null
}

/**
 * Before release, one warning row per thing (design prod.js:84 `gaps.map((g) => <div class="reqrow">ic('alert') g</div>)`): each
 * blocker of the newest draft's gate, in the gate's item order, in words, with where its Fix goes. They are exactly the blockers the ONE
 * count (list-model thingsBeforeRelease) counts on the gate summary — the band, the list and this card say the same number.
 */
export function beforeReleaseRows(gate: GateView, facts: Pick<GateFacts, 'bom' | 'routing'>, at: { prefix: string; styleId: string }): BeforeReleaseRow[] {
  const all: GateFacts = { ...facts, gate }
  return [...gate.items]
    .sort((a, b) => GATE_ITEMS.indexOf(a.code) - GATE_ITEMS.indexOf(b.code))
    .flatMap((item) =>
      item.findings
        .filter((finding) => finding.severity === 'BLOCKER')
        .map((finding) => ({ words: findingWords(finding, all), href: fixHref(at.prefix, at.styleId, gate.revision.id, item) })),
    )
}

/**
 * owr-s4-20c (look round 4 SP-3 c: Sam read ONE bare row "Materials (BOM)" and "And 2 more things." while Otto read three worded rows; the
 * gate in detail is product.bom.view, which Sam does not hold; design prod.js:84 one warning row per thing for every reader of the card):
 * Before release for a reader without the BOM — one row per thing of the gate summary (`things`, the ONE count's things, product.styles.view),
 * in the BOM reader's own words where the thing names no BOM line, routing step or colourway; else the item's name (those words need the
 * BOM). No "Show me": its tab is not this reader's. No money in it (the summary has none).
 */
export type SummaryReqRow = { words: Say } | { item: GateItemCode }
export function summaryRowsOf(things: NonNullable<GateSummaryRow['things']>): SummaryReqRow[] {
  const none: GateFacts = { bom: null, routing: null, gate: { scope: { colourways: [] } } }
  return things.map((thing) =>
    thing.named ? { item: thing.item } : { words: findingWords({ code: thing.code, cell: { lineId: null, column: null, size: thing.size, colourwayId: null, alternateId: null, stepId: null, recordId: null, field: thing.field } }, none) },
  )
}
