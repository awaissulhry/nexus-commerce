/**
 * FBA v3 FB-16 — the label run of an FBA send (boards design/fba-v3/F55 Labels, F55 phone, F56 Ship & track). Pure: the
 * API (services/fba-inbound/labels.service.ts) gathers the facts, this file says what prints, in which order, on which
 * paper, and in which words.
 *
 * One print run a plan, in this order (F55 "print everything once"):
 *   ITEM         FNSKU item labels — a SKU the seller labels (labelOwner SELLER): from its known FNSKU on this server
 *                (the FNSKU label designer's default template), else made by Amazon (createMarketplaceItemLabels: the gap
 *                "typed by hand for new SKUs" is closed). labelOwner AMAZON = Amazon labels it (no label here); NONE =
 *                the maker's barcode (brand owner, no item label).
 *   BOX          box labels from Amazon (v0 getLabels) once the boxes have Amazon's ids (after booking); the 2D barcode
 *                kind when the market sends box content as BARCODE_2D.
 *   BOX_CONTENT  nothing to print by default: box content goes by API (free); 2D barcode is the fallback (on the box
 *                labels); counted by hand at Amazon is never the default (an exception a person accepted, FB-13/FB-15).
 *   HEAVY        a "Heavy package" label on top and on one side of every box over 15 kg.
 *   PALLET, BOL  pallet labels (4 a pallet) and the bill of lading of a pallet (LTL) shipment, from Amazon — FB-18: only
 *                with the pallet path on (`palletPath`: palletPcpConfirmed + NEXUS_ENABLE_FBA_PALLET_QUOTES); off, a pallet
 *                plan answers COMING_LATER as before.
 */
import { FBA_BOX_RULES } from './fba-cartons.js'
import { fbaPalletsOffWords, type FbaPalletSwitches } from './fba-booking.js'

/** The rows of the run, in print order. */
export const FBA_LABEL_KINDS = ['ITEM', 'BOX', 'BOX_CONTENT', 'HEAVY', 'PALLET', 'BOL'] as const
export type FbaLabelKind = (typeof FBA_LABEL_KINDS)[number]

/**
 * READY        prints in the next run.
 * WAITING      not yet: the plan is not at Amazon, or Amazon has not given the boxes' ids (they come with booking).
 * HELD         Amazon writes are off on this server: Amazon's item labels for new SKUs are not asked for (nothing sent).
 * NONE         nothing of this kind in this plan.
 * COMING_LATER pallet labels + bill of lading while a pallet switch is off ("Pallets are off for this market: …").
 * EXCEPTION    box content counted by hand at Amazon (a person accepted it).
 */
export const FBA_LABEL_STATES = ['READY', 'WAITING', 'HELD', 'NONE', 'COMING_LATER', 'EXCEPTION'] as const
export type FbaLabelState = (typeof FBA_LABEL_STATES)[number]

/** The paper each kind prints on; the web maps it to the station printers of Outbound (Pack › Print, O15b). */
export type FbaLabelPaper = 'ITEM_LABEL' | 'LABEL_100x150' | 'A4'
export const FBA_LABEL_PAPER: Readonly<Record<FbaLabelKind, FbaLabelPaper | null>> = Object.freeze({
  ITEM: 'ITEM_LABEL', BOX: 'LABEL_100x150', BOX_CONTENT: null, HEAVY: 'LABEL_100x150', PALLET: 'LABEL_100x150', BOL: 'A4',
})

/** A Heavy label on the top and on one side of the box (F55 "Boxes 5 and 6 · top and side"). */
export const FBA_HEAVY_LABELS_PER_BOX = 2
export const FBA_HEAVY_OVER_KG = FBA_BOX_RULES.heavyOverKg

/** "Heavy package" in the destination market's language, under the English words. */
export const FBA_HEAVY_WORDS: Readonly<Record<string, string>> = Object.freeze({
  IT: 'COLLO PESANTE', DE: 'SCHWERES PAKET', FR: 'COLIS LOURD', ES: 'PAQUETE PESADO', NL: 'ZWAAR PAKKET', PL: 'CIĘŻKA PACZKA',
  SE: 'TUNGT PAKET', BE: 'ZWAAR PAKKET', UK: 'HEAVY PACKAGE', IE: 'HEAVY PACKAGE',
})


/** Amazon's freight modes that travel on pallets. */
export const isFbaPalletMode = (shippingMode: string | null | undefined): boolean =>
  typeof shippingMode === 'string' && /^FREIGHT_(LTL|FTL_PALLET)$/.test(shippingMode)

/* ── item labels ─────────────────────────────────────────────────────────────────────────────── */

/**
 * LOCAL        printed here from the SKU's known FNSKU (the FNSKU label designer's default template).
 * AMAZON       a new SKU (no FNSKU known here): Amazon makes the labels (createMarketplaceItemLabels).
 * BY_AMAZON    labelOwner AMAZON: Amazon labels the units at the fulfilment centre (fee) — nothing printed.
 * MAKER        labelOwner NONE: the maker's barcode (brand owner) — nothing printed.
 */
export type FbaItemLabelSource = 'LOCAL' | 'AMAZON' | 'BY_AMAZON' | 'MAKER'

export interface FbaLabelItemFacts {
  productId: string
  sku: string
  /** The Amazon SKU sent; null = not read yet (a draft). */
  msku: string | null
  units: number
  /** SELLER | AMAZON | NONE; null = not read yet (counts as SELLER). */
  labelOwner: string | null
  /** The FNSKU known on this server (Product.fnsku, or Amazon's shipment item); null = a new SKU. */
  fnsku: string | null
}
export interface FbaLabelItemPlan extends FbaLabelItemFacts {
  source: FbaItemLabelSource
  /** Labels this SKU prints (0 for BY_AMAZON / MAKER). */
  labels: number
}

export function fbaItemLabelSource(item: Pick<FbaLabelItemFacts, 'labelOwner' | 'fnsku'>): FbaItemLabelSource {
  if (item.labelOwner === 'AMAZON') return 'BY_AMAZON'
  if (item.labelOwner === 'NONE') return 'MAKER'
  return item.fnsku && item.fnsku.trim() ? 'LOCAL' : 'AMAZON'
}

export function fbaItemLabelPlan(items: readonly FbaLabelItemFacts[]): FbaLabelItemPlan[] {
  return items.map((item) => {
    const source = fbaItemLabelSource(item)
    return { ...item, source, labels: source === 'LOCAL' || source === 'AMAZON' ? Math.max(0, item.units) : 0 }
  })
}

/* ── the run ─────────────────────────────────────────────────────────────────────────────────── */

export type FbaLabelContentMode = 'API' | 'BARCODE_2D' | 'MANUAL'

export interface FbaLabelShipmentFacts {
  /** Amazon's FBA15… id. */
  shipmentId: string
  /** Amazon's box ids (FBA15…U000001), in order; [] = not given yet (they come with booking). */
  boxIds: string[]
  /** Amazon's shipping mode once the transport is chosen (GROUND_SMALL_PARCEL, FREIGHT_LTL, …); null = not chosen. */
  shippingMode: string | null
  /** FB-18: the pallets of this (pallet) shipment as the person entered them; null / absent = not known. */
  pallets?: number | null
}
export interface FbaHeavyBox {
  /** The box as printed: Amazon's box id when it has one, else "Box 5". */
  ref: string
  boxNumber: number | null
  weightKg: number
}
export interface FbaLabelFacts {
  /** The plan is at Amazon (Amazon plan id, account and marketplace known): Amazon's labels can be asked for. */
  atAmazon: boolean
  /** NEXUS_ENABLE_FBA_INBOUND_SEND=1: createMarketplaceItemLabels (a POST) may be sent. */
  writesOn: boolean
  items: readonly FbaLabelItemFacts[]
  shipments: readonly FbaLabelShipmentFacts[]
  heavyBoxes: readonly FbaHeavyBox[]
  contentMode: FbaLabelContentMode
  /** setPackingInformation went with box content (FB-15 boxes SENT). */
  contentSent: boolean
  /** FB-18: the pallet path is on for this plan (the market's pallet path confirmed AND NEXUS_ENABLE_FBA_PALLET_QUOTES=1).
   *  Off / absent → pallet rows say COMING_LATER. */
  palletPath?: boolean
  /** FB-18: which pallet switch is off, for the held rows' words; absent = both counted off. */
  palletSwitches?: FbaPalletSwitches
}

export interface FbaLabelRow {
  kind: FbaLabelKind
  /** Labels (or sheets) the next run prints. */
  count: number
  /** Labels that do not print yet (held or waiting). */
  waiting: number
  /** "For": what the labels are for. */
  forWords: string
  paper: FbaLabelPaper | null
  state: FbaLabelState
  words: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function itemRow(facts: FbaLabelFacts, plan: readonly FbaLabelItemPlan[]): FbaLabelRow {
  const local = plan.filter((i) => i.source === 'LOCAL')
  const fresh = plan.filter((i) => i.source === 'AMAZON')
  const freshOk = fresh.length > 0 && facts.atAmazon && facts.writesOn
  const sum = (list: readonly FbaLabelItemPlan[]) => list.reduce((n, i) => n + i.labels, 0)
  const count = sum(local) + (freshOk ? sum(fresh) : 0)
  const waiting = freshOk ? 0 : sum(fresh)
  const printing = [...local, ...(freshOk ? fresh : [])]
  const others = plan.filter((i) => i.source === 'BY_AMAZON' || i.source === 'MAKER')
  const parts: string[] = []
  if (printing.length) parts.push(plural(printing.length, 'SKU'))
  for (const i of freshOk ? fresh : []) parts.push(`incl. ${i.labels} for ${i.sku} (new: made by Amazon)`)
  if (others.length) parts.push(`${others.map((i) => i.sku).join(', ')}: ${others.every((i) => i.source === 'MAKER') ? 'maker barcode, no item label' : 'no item label here'}`)
  const forWords = parts.join(' · ') || 'No SKU'
  if (plan.every((i) => i.source === 'BY_AMAZON' || i.source === 'MAKER')) {
    return { kind: 'ITEM', count: 0, waiting: 0, forWords, paper: FBA_LABEL_PAPER.ITEM, state: 'NONE', words: 'No item labels to print: Amazon labels these units, or they carry the maker\'s barcode.' }
  }
  const freshWords = fresh.map((i) => i.sku).join(', ')
  if (!freshOk && fresh.length) {
    const why = !facts.atAmazon
      ? `${freshWords} ${fresh.length === 1 ? 'is' : 'are'} new here (no FNSKU): Amazon makes ${fresh.length === 1 ? 'its' : 'their'} labels once the plan is at Amazon.`
      : `Amazon writes are off on this server: the labels Amazon makes for ${freshWords} were not asked for (nothing sent).`
    const state: FbaLabelState = !facts.atAmazon ? 'WAITING' : 'HELD'
    if (count === 0) return { kind: 'ITEM', count, waiting, forWords, paper: FBA_LABEL_PAPER.ITEM, state, words: why }
    return { kind: 'ITEM', count, waiting, forWords, paper: FBA_LABEL_PAPER.ITEM, state: 'READY', words: `${plural(count, 'label')} print now. ${why}` }
  }
  return { kind: 'ITEM', count, waiting, forWords, paper: FBA_LABEL_PAPER.ITEM, state: 'READY', words: `${plural(count, 'item label')} for ${plural(printing.length, 'SKU')}.` }
}

function boxRow(facts: FbaLabelFacts): FbaLabelRow {
  const given = facts.shipments.filter((s) => s.boxIds.length > 0)
  const count = given.reduce((n, s) => n + s.boxIds.length, 0)
  const forWords = given.map((s) => `${s.shipmentId} · ${plural(s.boxIds.length, 'box', 'boxes')}`).join(' · ') || 'No box from Amazon yet'
  const kind = facts.contentMode === 'BARCODE_2D' ? ' with the 2D barcode' : ''
  if (facts.shipments.length === 0 || given.length === 0) {
    return { kind: 'BOX', count: 0, waiting: 0, forWords, paper: FBA_LABEL_PAPER.BOX, state: 'WAITING', words: 'Box labels come from Amazon after booking: the boxes get Amazon\'s ids then.' }
  }
  const missing = facts.shipments.filter((s) => s.boxIds.length === 0).map((s) => s.shipmentId)
  if (missing.length) {
    return { kind: 'BOX', count, waiting: 0, forWords, paper: FBA_LABEL_PAPER.BOX, state: 'READY', words: `${plural(count, 'box label')}${kind} print now; ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no box ids from Amazon yet.` }
  }
  return { kind: 'BOX', count, waiting: 0, forWords, paper: FBA_LABEL_PAPER.BOX, state: 'READY', words: `${plural(count, 'box label')}${kind}, one on each box.` }
}

function contentRow(facts: FbaLabelFacts, boxes: number): FbaLabelRow {
  const base = { kind: 'BOX_CONTENT' as const, count: 0, waiting: 0, forWords: boxes ? plural(boxes, 'box', 'boxes') : 'The boxes', paper: FBA_LABEL_PAPER.BOX_CONTENT }
  if (facts.contentMode === 'MANUAL') return { ...base, state: 'EXCEPTION', words: 'Counted by hand at Amazon (a fee a unit): an exception a person accepted. Nothing to print.' }
  if (facts.contentMode === 'BARCODE_2D') return { ...base, state: 'READY', words: '2D barcode (free): it is on the box labels.' }
  if (facts.contentSent) return { ...base, state: 'READY', words: 'Sent by API: Amazon has the box content for this plan. Nothing to print (2D barcode only if Amazon refuses).' }
  return { ...base, state: 'WAITING', words: 'Goes by API with the weighed boxes (free). Nothing to print (2D barcode only if Amazon refuses).' }
}

function heavyRow(facts: FbaLabelFacts): FbaLabelRow {
  const count = facts.heavyBoxes.length * FBA_HEAVY_LABELS_PER_BOX
  if (count === 0) return { kind: 'HEAVY', count: 0, waiting: 0, forWords: `No box over ${FBA_HEAVY_OVER_KG} kg`, paper: FBA_LABEL_PAPER.HEAVY, state: 'NONE', words: `No box is over ${FBA_HEAVY_OVER_KG} kg.` }
  const refs = facts.heavyBoxes.map((b) => (b.boxNumber !== null ? String(b.boxNumber) : b.ref))
  const forWords = `${facts.heavyBoxes.length === 1 ? 'Box' : 'Boxes'} ${refs.length > 1 ? `${refs.slice(0, -1).join(', ')} and ${refs[refs.length - 1]}` : refs[0]} · top and side`
  return { kind: 'HEAVY', count, waiting: 0, forWords, paper: FBA_LABEL_PAPER.HEAVY, state: 'READY', words: `Over ${FBA_HEAVY_OVER_KG} kg: a Heavy label on the top and on one side of each.` }
}

/** Amazon's pallet labels: 4 a pallet, one on each side (F55). */
export const FBA_PALLET_LABELS_PER_PALLET = 4

function palletRows(facts: FbaLabelFacts): FbaLabelRow[] {
  const pallets = facts.shipments.some((s) => isFbaPalletMode(s.shippingMode))
  if (pallets && facts.palletPath && facts.atAmazon) {
    // FB-18: Amazon's pallet labels (v0 getLabels PALLET) and bill of lading (v0 getBillOfLading), per pallet shipment.
    const shipments = facts.shipments.filter((s) => isFbaPalletMode(s.shippingMode))
    const known = shipments.filter((s) => typeof s.pallets === 'number' && s.pallets > 0)
    const count = known.reduce((n, s) => n + s.pallets! * FBA_PALLET_LABELS_PER_PALLET, 0)
    const palletsN = known.reduce((n, s) => n + s.pallets!, 0)
    const unknown = shipments.filter((s) => !known.includes(s)).map((s) => s.shipmentId)
    const palletRow: FbaLabelRow = count > 0
      ? {
        kind: 'PALLET', count, waiting: 0, forWords: `${FBA_PALLET_LABELS_PER_PALLET} a pallet, one each side · ${plural(palletsN, 'pallet')}`, paper: FBA_LABEL_PAPER.PALLET, state: 'READY',
        words: `${plural(count, 'pallet label')} from Amazon${unknown.length ? `; ${unknown.join(', ')}: the pallets are not known, enter them in the plan window` : ''}.`,
      }
      : { kind: 'PALLET', count: 0, waiting: 0, forWords: 'Pallet shipment', paper: FBA_LABEL_PAPER.PALLET, state: 'WAITING', words: 'The pallets of this send are not known: enter them in the plan window.' }
    return [
      palletRow,
      {
        kind: 'BOL', count: shipments.length, waiting: 0, forWords: 'One per pallet shipment · from Amazon', paper: FBA_LABEL_PAPER.BOL, state: 'READY',
        words: `${plural(shipments.length, 'bill of lading', 'bills of lading')} from Amazon, for the carrier.`,
      },
    ]
  }
  const state: FbaLabelState = pallets ? 'COMING_LATER' : 'NONE'
  const words = pallets
    ? `${fbaPalletsOffWords(facts.palletSwitches ?? { confirmed: false, quotesOn: false }) || 'Pallet labels and the bill of lading wait for the plan at Amazon'}: not printed here.`
    : 'No pallets in this plan.'
  const forWords = pallets ? 'Pallet shipment' : 'No pallets in this plan'
  return [
    { kind: 'PALLET', count: 0, waiting: 0, forWords, paper: FBA_LABEL_PAPER.PALLET, state, words },
    { kind: 'BOL', count: 0, waiting: 0, forWords, paper: FBA_LABEL_PAPER.BOL, state, words },
  ]
}

/** The rows of the run, in print order. */
export function fbaLabelRows(facts: FbaLabelFacts): FbaLabelRow[] {
  const plan = fbaItemLabelPlan(facts.items)
  const boxes = facts.shipments.reduce((n, s) => n + s.boxIds.length, 0)
  return [itemRow(facts, plan), boxRow(facts), contentRow(facts, boxes), heavyRow(facts), ...palletRows(facts)]
}

/** Labels the next run prints, and whether there is anything to print at all. */
export function fbaLabelTotals(rows: readonly FbaLabelRow[]): { labels: number; waiting: number; canPrint: boolean } {
  const labels = rows.reduce((n, r) => n + (r.state === 'READY' ? r.count : 0), 0)
  return { labels, waiting: rows.reduce((n, r) => n + r.waiting, 0), canPrint: labels > 0 }
}

/* ── the API's answers ───────────────────────────────────────────────────────────────────────── */

/** One run kept (FbaProofFile LABEL_PDF). */
export interface FbaLabelsPrinted {
  proofId: string
  url: string | null
  at: string
  by: string
  labels: number
  // FB-21 — the API always sends the two below; optional so other builders (web fixtures) need not.
  /** The display name of who printed it; null = no name in Nexus (never an e-mail or a login). */
  byName?: string | null
  /** Only some rows (`kinds`) or some boxes (`boxIds`) were printed, not everything that was ready. */
  partial?: boolean
}

/** GET /api/fba/inbound/plans/:planId/labels. */
export interface FbaLabelsView {
  planId: string
  planStatus: string
  rows: FbaLabelRow[]
  items: FbaLabelItemPlan[]
  heavyBoxes: FbaHeavyBox[]
  totals: { labels: number; waiting: number; canPrint: boolean }
  /** NEXUS_ENABLE_FBA_INBOUND_SEND=1 on this server (Amazon's item labels for new SKUs need it). */
  writesOn: boolean
  /** The last run kept, full or partial. */
  printed: FbaLabelsPrinted | null
  /** FB-21 — the last FULL run kept (everything that was ready then); null = only partial prints, or none. */
  printedFull?: FbaLabelsPrinted | null
  words: string
}

/** POST /api/fba/inbound/plans/:planId/labels — the run built: one merged PDF, kept as proof. */
export interface FbaLabelsBuildAnswer extends FbaLabelsView {
  built: {
    /** Pages of the merged PDF, per kind, in print order. */
    pages: Partial<Record<FbaLabelKind, number>>
    totalPages: number
    /** The kept file was already there (the same bytes): no second copy. */
    duplicate: boolean
  }
}
