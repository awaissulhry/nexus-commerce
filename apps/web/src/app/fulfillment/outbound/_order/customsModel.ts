/**
 * Outbound v2 (U3, ov2/order-customs-activity) — the Customs tab's words, pure (board O09Customs). Node tests import it;
 * CustomsTab.tsx only draws what it returns.
 *
 *   customsView(pre, ctx)   one parcel's block from GET /fulfillment/shipments/:id/customs-preflight: the banner (inside
 *                           the EU · an HS code missing · none), the card's subtitle, Print customs form held or not, the
 *                           lines (title, photo and variant from the order read), their HS code and origin tags, the
 *                           declared value
 *   weightWords(check)      the Weight check card: its tag and the three facts
 *
 * Where the parcel leaves from: the API decides "inside the EU" from the destination alone and assumes Italy as the
 * warehouse (fulfillment.routes.ts customs-preflight, "v0 assumes Riccione"); the order read does not carry the
 * warehouse's country. So the route says "IT to …" — the same assumption the API's own decision rests on — until the
 * read carries the warehouse country (then `from` is it).
 */
import { moneyWords } from '../../_lib/money'
import type { Tone } from './orderModalModel'
import { kgWords, type OrderLineItem } from './parcelsModel'
import { crossLinkHref } from '../../_area/links'

export interface PreflightLine {
  sku: string
  productSku: string | null
  productId: string | null
  quantity: number
  unitPrice: number
  totalValue: number
  hsCode: string | null
  originCountry: string | null
}

export interface PreflightIssue { sku: string; severity: 'error' | 'warning'; code: string; message: string }

export interface WeightCheck {
  expectedGrams: number | null
  declaredGrams: number | null
  missingWeightMaster: boolean
  variancePct: number | null
  severity: 'ok' | 'warning' | 'error' | 'pending'
}

/** GET /fulfillment/shipments/:id/customs-preflight. */
export interface CustomsPreflight {
  shipmentId: string
  destinationCountry: string | null
  isInternational: boolean
  isIntraEU: boolean
  currency: string
  totalValue: number
  lines: PreflightLine[]
  issues: PreflightIssue[]
  weightCheck: WeightCheck
  ready: boolean
}

/** The API's own assumption for where a parcel leaves from (see the header). */
export const ASSUMED_FROM = 'IT'

export const PRINT_HELD_BLOCKED = 'Set the missing HS code on the product first'
export const PRINT_HELD_EU = 'No customs form needed inside the EU'

export type CustomsItem = OrderLineItem & { productId?: string | null }

export interface CustomsBanner {
  tone: 'info' | 'warning' | 'danger'
  title: string
  desc: string
  /** The product of the first line without an HS code (the banner's "Opens Product in Nexus"). */
  productHref?: string | null
}

export interface CustomsLineView {
  key: string
  title: string
  sku: string
  variant: string | null
  image: string | null
  qty: string
  unit: string
  total: string
  hs: { tone: Tone; word: string }
  origin: { tone: Tone; word: string }
}

export interface CustomsView {
  /** Inside the EU: no form; the tab says so and draws no lines (Layout B, board O09Customs domestic). */
  inside: boolean
  /** "IT to DE". */
  route: string
  banner: CustomsBanner | null
  sub: string
  printHeld: string | null
  lines: CustomsLineView[]
  value: string
  weight: WeightView
}

const productHref = (id: string) => crossLinkHref('product', id)

/** One parcel's Customs block. `n` / `of` name the parcel when the order has several ("Parcel 2 of 2 · …"). */
export function customsView(pre: CustomsPreflight, ctx: { items: readonly CustomsItem[]; from?: string | null; n?: number; of?: number }): CustomsView {
  const from = ctx.from || ASSUMED_FROM
  const dest = pre.destinationCountry || 'a country not on the address'
  const route = `${from} to ${dest}`
  const intl = pre.isInternational
  const cur = pre.currency || 'EUR'

  const missingHs = pre.issues.filter((i) => i.code === 'HS_CODE_MISSING' && i.severity === 'error')
  const missingSkus = [...new Set(missingHs.map((i) => i.sku))]
  const firstMissing = missingSkus.length ? pre.lines.find((l) => l.sku === missingSkus[0]) : undefined
  const blocked = intl && missingSkus.length > 0
  // Weight and English words: the label asks for them too; the form can be printed, with a line to write on.
  const others = intl ? pre.issues.filter((i) => i.severity === 'error' && i.code !== 'HS_CODE_MISSING') : []
  const firstOther = others.length ? pre.lines.find((l) => l.sku === others[0].sku) : undefined

  const banner: CustomsBanner | null = pre.isIntraEU
    ? { tone: 'info', title: 'No customs form needed', desc: `${route}: inside the EU. The lines below are shown for reference.` }
    : blocked
      ? {
        tone: 'danger',
        title: `${missingSkus.length} ${missingSkus.length === 1 ? 'line has' : 'lines have'} no HS code`,
        desc: `${missingSkus.join(', ')}: the carrier refuses a parcel outside the EU without it. Set it on the product, then print the form.`,
        productHref: firstMissing?.productId ? productHref(firstMissing.productId) : null,
      }
      : others.length ? {
        tone: 'warning',
        title: 'Customs asks for more before a label can be bought',
        desc: `${others.map((i) => i.message).join('. ')}.`,
        productHref: firstOther?.productId ? productHref(firstOther.productId) : null,
      } : null

  const parcel = ctx.of && ctx.of > 1 ? `Parcel ${ctx.n} of ${ctx.of} · ` : ''
  const sub = `${parcel}${route}${intl ? ', outside the EU' : ''} · values in ${cur}, the order's currency`

  const item = (l: PreflightLine) => ctx.items.find((it) => it.sku === l.sku) ?? (l.productId ? ctx.items.find((it) => it.productId === l.productId) : undefined)
  const lines = pre.lines.map((l, i): CustomsLineView => {
    const it = item(l)
    return {
      key: `${l.sku}:${i}`,
      title: it?.title || it?.product?.name || l.sku,
      sku: l.sku,
      variant: it?.variant ?? null,
      image: it?.thumbnailUrl ?? it?.product?.imageUrl ?? null,
      qty: String(l.quantity),
      unit: moneyWords(l.unitPrice, cur),
      total: moneyWords(l.totalValue, cur),
      hs: l.hsCode ? { tone: 'neutral', word: l.hsCode } : intl ? { tone: 'danger', word: 'Missing' } : { tone: 'neutral', word: 'Not set' },
      origin: l.originCountry ? { tone: 'neutral', word: l.originCountry } : intl ? { tone: 'warning', word: 'Missing' } : { tone: 'neutral', word: 'Not set' },
    }
  })

  return {
    inside: !!pre.isIntraEU,
    route,
    banner,
    sub,
    printHeld: pre.isIntraEU ? PRINT_HELD_EU : blocked ? PRINT_HELD_BLOCKED : null,
    lines,
    value: moneyWords(pre.totalValue, cur),
    weight: weightWords(pre.weightCheck),
  }
}

export interface WeightView {
  tag: { tone: Tone; word: string }
  expected: string
  declared: string
  diff: string
  /** The one line under the lines (board O09Customs): "From product weights 1.9 kg · weighed at pack 2.0 kg · 5 %, within 10 %". */
  line: string
}

/** "1.95 kg", "2.0 kg": one decimal at least, two at most — the Parcels tab's form, so two weights side by side read alike. */
export { kgWords }

const WEIGHT_TAG: Record<WeightCheck['severity'], { tone: Tone; word: string }> = {
  ok: { tone: 'success', word: 'OK' },
  warning: { tone: 'warning', word: 'Check the weight' },
  error: { tone: 'danger', word: 'Wrong items?' },
  pending: { tone: 'neutral', word: 'Not weighed yet' },
}

/** The product weights add up to 0 (none is set): a parcel weighed at pack has nothing to be compared with. */
export const NO_PRODUCT_WEIGHTS = 'No product weights to compare'

export function weightWords(w: WeightCheck): WeightView {
  const noExpected = w.expectedGrams === 0
  return {
    tag: w.missingWeightMaster ? { tone: 'neutral', word: 'A product has no weight' }
      : noExpected && w.declaredGrams != null ? { tone: 'neutral', word: NO_PRODUCT_WEIGHTS }
        : WEIGHT_TAG[w.severity] ?? WEIGHT_TAG.pending,
    expected: w.expectedGrams != null && !noExpected ? kgWords(w.expectedGrams) : 'Not known',
    declared: w.declaredGrams != null ? kgWords(w.declaredGrams) : 'Not weighed yet',
    diff: w.variancePct != null ? `${w.variancePct.toLocaleString('en-GB', { maximumFractionDigits: 1 })} %` : '—',
    line: [
      `From product weights ${w.expectedGrams != null && !noExpected ? kgWords(w.expectedGrams) : 'not known'}`,
      `weighed at pack ${w.declaredGrams != null ? kgWords(w.declaredGrams) : 'not yet'}`,
      ...(w.variancePct != null ? [`${w.variancePct.toLocaleString('en-GB', { maximumFractionDigits: 1 })} % apart, up to 10 % is fine`] : []),
    ].join(' · '),
  }
}
