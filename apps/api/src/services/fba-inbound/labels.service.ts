/**
 * FBA v3 FB-16 — the label run of an FBA send (boards design/fba-v3/F55 Labels, F55 phone, F56 Ship & track). Spec:
 * docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-16. What prints, in which order and in which words is the
 * pure @nexus/shared/fba-labels; this file gathers the facts, asks Amazon for its labels and builds ONE merged PDF.
 *
 *   read   the rows of the run (item, box, box content, Heavy, pallet, bill of lading) from the plan, its shipments, the
 *          packed boxes and the market's box content mode; the last run kept. No Amazon call.
 *   build  one merged PDF in print order, kept as proof (FbaProofFile LABEL_PDF, FB-14's store; the same bytes twice →
 *          the kept row again):
 *            item labels — a SKU with a known FNSKU prints here with the FNSKU label designer's default template (the
 *              existing path, services/fnsku-label-pdf.service.ts); a new SKU (no FNSKU here) gets Amazon's labels by
 *              createMarketplaceItemLabels. That call is a POST: Amazon writes off (NEXUS_ENABLE_FBA_INBOUND_SEND ≠ 1) →
 *              HELD, nothing is sent, the run prints the rest.
 *            box labels — v0 getLabels per shipment once its boxes have Amazon's ids (UNIQUE, or BARCODE_2D when the
 *              market sends box content as 2D). A read.
 *            Heavy — a "Heavy package" label on the top and on one side of every box over 15 kg (drawn here).
 *            pallet labels + bill of lading — FB-18, only with the pallet path on (palletPcpConfirmed +
 *              NEXUS_ENABLE_FBA_PALLET_QUOTES): per pallet shipment, v0 getLabels PALLET (4 a pallet, the pallets the
 *              person entered) and v0 getBillOfLading — reads. Off → the rows say Coming later, nothing is asked.
 *          `boxIds` reprints those boxes only (their box label and Heavy labels; no item labels). `kinds` prints those
 *          rows only (FB-21): nothing of another kind is built or asked of Amazon.
 *   pdf    the link of the last run kept.
 *
 * Every Amazon call goes through the client (amazon-fba-inbound-v2.client.ts → channel gateway, or the fake Amazon);
 * label files come from Amazon's pre-signed links through the same client. Nothing here confirms or books anything,
 * moves stock, or writes an FBA quantity.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import type { Prisma } from '@prisma/client'
import {
  FBA_HEAVY_LABELS_PER_BOX, FBA_HEAVY_OVER_KG, FBA_HEAVY_WORDS, FBA_LABEL_KINDS, FBA_PALLET_LABELS_PER_PALLET, fbaItemLabelPlan, fbaLabelRows, fbaLabelTotals,
  isFbaPalletMode,
  type FbaHeavyBox, type FbaLabelContentMode, type FbaLabelFacts, type FbaLabelItemFacts, type FbaLabelKind, type FbaLabelShipmentFacts,
  type FbaLabelsBuildAnswer, type FbaLabelsPrinted, type FbaLabelsView,
} from '@nexus/shared/fba-labels'
import { fbaPalletCount } from '@nexus/shared/fba-booking'
import { isHeavyBox, plannedBoxesOf } from '@nexus/shared/fba-packing'
import type { FbaPackingSnapshot, FbaShipmentBox, FbaShipmentTransport } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'
import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'
import { logger } from '../../utils/logger.js'
import { auditLogService } from '../audit-log.service.js'
import { FbaProofError, addProof, type ProofStorage } from '../fba-automation/proof-files.service.js'
import type { FbaAutoActor } from '../fba-automation/common.js'
import { barcodeProblem, renderFnskuLabelPdf } from '../fnsku-label-pdf.service.js'
import { DEFAULT_CONFIG as DEFAULT_FNSKU_TEMPLATE, type TemplateConfig } from '../fnsku-template.service.js'
import { FBA_WRITES_ENV } from './contract.js'
import { palletGate } from './pallet-gate.js'
import { personNames } from './person-names.js'

/* ── errors ───────────────────────────────────────────────────────────────────────────────────── */

export type FbaLabelsErrorCode = 'NOT_FOUND' | 'REFUSED' | 'WRONG_STATE' | 'NOTHING_TO_PRINT' | 'NOT_BUILT' | 'AMAZON_REFUSED' | 'STORAGE_OFF'
const HTTP: Record<FbaLabelsErrorCode, number> = {
  NOT_FOUND: 404, REFUSED: 400, WRONG_STATE: 409, NOTHING_TO_PRINT: 409, NOT_BUILT: 404, AMAZON_REFUSED: 502, STORAGE_OFF: 503,
}
export class FbaLabelsError extends Error {
  constructor(readonly code: FbaLabelsErrorCode, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'FbaLabelsError'
  }
  get httpStatus(): number { return HTTP[this.code] }
}

/** The note every kept run starts with (the last one is the plan's "printed" state). */
export const FBA_LABELS_NOTE = 'fba-labels'
/** What the note of a partial run carries after its counts (FB-21): the boxes reprinted, or the only rows printed. */
const PARTIAL_NOTES = [' · reprint ', ' · only '] as const
/** A plan in these statuses prints nothing. */
const CLOSED: readonly string[] = ['CANCELLING', 'CANCELLED']
/** Amazon's box labels for a 100 × 150 mm thermal printer (F55: "Zebra ZD421 · 100 × 150 mm"). */
const BOX_PAGE: amazon.LabelPageType = 'PackageLabel_Thermal'
const MM = 72 / 25.4

/* ── facts ────────────────────────────────────────────────────────────────────────────────────── */

const PLAN_SELECT = {
  id: true, name: true, planId: true, status: true, channelConnectionId: true, marketplaceId: true, packing: true,
  lines: { select: { productId: true, msku: true, quantity: true, labelOwner: true, product: { select: { sku: true, name: true, fnsku: true } } } },
} satisfies Prisma.FbaInboundPlanV2Select
type PlanRow = Prisma.FbaInboundPlanV2GetPayload<{ select: typeof PLAN_SELECT }>

interface Gathered {
  plan: PlanRow
  facts: FbaLabelFacts
  /** Per productId: the product's name (the local label's title). */
  names: Map<string, string>
  marketCode: string | null
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])
const writesOn = () => amazon.inboundWritesEnabled()

async function planOf(planId: unknown): Promise<PlanRow> {
  if (typeof planId !== 'string' || !planId.trim()) throw new FbaLabelsError('REFUSED', 'Name the plan')
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: PLAN_SELECT })
  if (!plan) throw new FbaLabelsError('NOT_FOUND', `No FBA plan ${planId}`)
  return plan
}

/** The market's box content mode (FB-10); no row = API. */
async function contentModeOf(marketCode: string | null): Promise<FbaLabelContentMode> {
  if (!marketCode) return 'API'
  const row = await prisma.fbaMarketSetting.findFirst({ where: { marketplace: marketCode }, select: { boxContentMode: true } })
  return row?.boxContentMode === 'BARCODE_2D' ? 'BARCODE_2D' : 'API'
}

/** FB-18: the pallet gate as label facts (only read for a plan with a pallet shipment). */
async function palletFacts(marketplaceId: string | null, pallets: boolean): Promise<Pick<FbaLabelFacts, 'palletPath' | 'palletSwitches'>> {
  if (!pallets) return { palletPath: false }
  const gate = await palletGate(marketplaceId)
  return { palletPath: gate.ok, palletSwitches: { confirmed: gate.confirmed, quotesOn: gate.env } }
}

async function gather(planId: unknown): Promise<Gathered> {
  const plan = await planOf(planId)
  const marketCode = plan.marketplaceId ? MARKETPLACE_ID_TO_CODE[plan.marketplaceId] ?? null : null
  const shipments = await prisma.fBAShipment.findMany({
    where: { planRowId: plan.id },
    select: { shipmentId: true, boxes: true, transport: true, items: { select: { productId: true, fnsku: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const packed = await prisma.fbaPackedBox.findMany({ where: { planId: plan.id }, select: { boxNumber: true, weightKg: true, state: true }, orderBy: { boxNumber: 'asc' } })

  // The FNSKU known here: the product's, else the one Amazon gave on a shipment line of this plan.
  const shipmentFnsku = new Map<string, string>()
  for (const s of shipments) for (const item of s.items) if (item.fnsku && !shipmentFnsku.has(item.productId)) shipmentFnsku.set(item.productId, item.fnsku)
  const items: FbaLabelItemFacts[] = plan.lines.map((l) => ({
    productId: l.productId, sku: l.product.sku, msku: l.msku, units: l.quantity, labelOwner: l.labelOwner,
    fnsku: l.product.fnsku?.trim() || shipmentFnsku.get(l.productId) || null,
  }))

  // FB-18: the pallets a person entered belong to the plan's one pallet shipment (pallet quotes are asked for
  // one-shipment placements only); more pallet shipments → not known (the row says so).
  const palletShipments = shipments.filter((s) => isFbaPalletMode((s.transport as unknown as FbaShipmentTransport | null)?.shippingMode))
  const entered = fbaPalletCount((plan.packing as unknown as FbaPackingSnapshot | null)?.pallet)
  const shipmentFacts: FbaLabelShipmentFacts[] = shipments.map((s) => ({
    shipmentId: s.shipmentId,
    boxIds: list<FbaShipmentBox>(s.boxes).map((b) => b?.boxId).filter((id): id is string => typeof id === 'string' && id.length > 0),
    shippingMode: (s.transport as unknown as FbaShipmentTransport | null)?.shippingMode ?? null,
    pallets: palletShipments.length === 1 && palletShipments[0] === s && entered > 0 ? entered : null,
  }))

  // Heavy: Amazon's boxes (their weights are the ones sent), numbered across the plan; else the packed boxes; else the plan.
  let heavyBoxes: FbaHeavyBox[] = []
  const amazonBoxes = shipments.flatMap((s) => list<FbaShipmentBox>(s.boxes))
  if (amazonBoxes.length) {
    heavyBoxes = amazonBoxes.flatMap((b, i) => (isHeavyBox(b.weightKg) ? [{ ref: b.boxId || `Box ${i + 1}`, boxNumber: i + 1, weightKg: b.weightKg! }] : []))
  } else if (packed.length) {
    heavyBoxes = packed.flatMap((b) => {
      const kg = b.weightKg === null ? null : Number(b.weightKg)
      return isHeavyBox(kg) ? [{ ref: `Box ${b.boxNumber}`, boxNumber: b.boxNumber, weightKg: kg! }] : []
    })
  } else {
    const snapshot = plan.packing as unknown as FbaPackingSnapshot | null
    heavyBoxes = plannedBoxesOf(snapshot && Array.isArray(snapshot.groups) ? snapshot : null)
      .flatMap((b) => (isHeavyBox(b.weightKg) ? [{ ref: `Box ${b.boxNumber}`, boxNumber: b.boxNumber, weightKg: b.weightKg }] : []))
  }

  const facts: FbaLabelFacts = {
    atAmazon: !!(plan.planId && plan.channelConnectionId && plan.marketplaceId),
    writesOn: writesOn(),
    items,
    shipments: shipmentFacts,
    heavyBoxes,
    contentMode: await contentModeOf(marketCode),
    contentSent: packed.some((b) => b.state === 'SENT'),
    ...(await palletFacts(plan.marketplaceId, palletShipments.length > 0)),
  }
  return { plan, facts, names: new Map(plan.lines.map((l) => [l.productId, l.product.name])), marketCode }
}

/** The last run kept; `full` = the last one that printed everything ready (not a reprint, not only some rows). */
async function lastRun(planId: string, full: boolean) {
  return prisma.fbaProofFile.findFirst({
    where: {
      planId, kind: 'LABEL_PDF', deletedAt: null, note: { startsWith: FBA_LABELS_NOTE },
      ...(full ? { NOT: PARTIAL_NOTES.map((mark) => ({ note: { contains: mark } })) } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, url: true, createdAt: true, uploadedBy: true, note: true },
  })
}

const labelsIn = (note: string | null): number | null => { const n = /(\d+) labels?/.exec(note ?? '')?.[1]; return n ? Number(n) : null }
const isPartial = (note: string | null): boolean => PARTIAL_NOTES.some((mark) => (note ?? '').includes(mark))

/** A kept run as the answers carry it. */
const runOf = (row: { id: string; url: string | null; createdAt: Date | string; uploadedBy: string; note: string | null }, names: ReadonlyMap<string, string>, labels = 0): FbaLabelsPrinted => ({
  proofId: row.id, url: row.url, at: typeof row.createdAt === 'string' ? row.createdAt : row.createdAt.toISOString(), by: row.uploadedBy,
  labels: labelsIn(row.note) ?? labels, byName: names.get(row.uploadedBy) ?? null, partial: isPartial(row.note),
})

type Printed = Pick<FbaLabelsView, 'printed' | 'printedFull'>

/** The last run kept and the last full run, with who printed them by display name. */
async function lastPrinted(planId: string): Promise<Printed> {
  const last = await lastRun(planId, false)
  if (!last) return { printed: null, printedFull: null }
  const full = isPartial(last.note) ? await lastRun(planId, true) : last
  const names = await personNames(prisma, [last.uploadedBy, full?.uploadedBy])
  return { printed: runOf(last, names), printedFull: full ? runOf(full, names) : null }
}

function viewOf(g: Gathered, printed: Printed): FbaLabelsView {
  const rows = fbaLabelRows(g.facts)
  const totals = fbaLabelTotals(rows)
  const closed = CLOSED.includes(g.plan.status)
  const words = closed
    ? 'The plan is cancelled: nothing prints.'
    : !totals.canPrint
      ? 'Nothing to print yet.'
      : `Print everything once: ${totals.labels} label${totals.labels === 1 ? '' : 's'} in one PDF${totals.waiting ? ` (${totals.waiting} wait)` : ''}.`
  return {
    planId: g.plan.id, planStatus: g.plan.status, rows, items: fbaItemLabelPlan(g.facts.items), heavyBoxes: [...g.facts.heavyBoxes],
    totals: closed ? { ...totals, canPrint: false } : totals, writesOn: g.facts.writesOn, ...printed, words,
  }
}

/** The rows of a plan's label run and its last kept run. No Amazon call. */
export async function readLabels(planId: unknown): Promise<FbaLabelsView> {
  const g = await gather(planId)
  return viewOf(g, await lastPrinted(g.plan.id))
}

/** The link of the last run kept (404 NOT_BUILT before the first). */
export async function labelsPdfLink(planId: unknown): Promise<{ proofId: string; url: string }> {
  const plan = await planOf(planId)
  const printed = await lastRun(plan.id, false)
  if (!printed?.url) throw new FbaLabelsError('NOT_BUILT', 'No labels kept for this plan yet: print them first')
  return { proofId: printed.id, url: printed.url }
}

/* ── building ─────────────────────────────────────────────────────────────────────────────────── */

export interface FbaLabelsBuildBody {
  /** Reprint these boxes only (Amazon's box ids): their box label and Heavy labels, no item labels. */
  boxIds?: unknown
  /** FB-21 — print these rows only (`FBA_LABEL_KINDS`); absent = every row that is ready. */
  kinds?: unknown
}

/** The rows asked for; null = all. An empty list or an unknown kind is refused in words. */
function kindsOf(value: unknown): ReadonlySet<FbaLabelKind> | null {
  if (value === undefined) return null
  if (!Array.isArray(value) || value.length === 0) throw new FbaLabelsError('REFUSED', `kinds is a list of rows to print (${FBA_LABEL_KINDS.join(', ')})`)
  const unknown = value.filter((k) => !(FBA_LABEL_KINDS as readonly unknown[]).includes(k))
  if (unknown.length) throw new FbaLabelsError('REFUSED', `Unknown kind: ${unknown.map(String).join(', ').slice(0, 200)} (kinds: ${FBA_LABEL_KINDS.join(', ')})`)
  return new Set(value as FbaLabelKind[])
}

async function fnskuTemplate(): Promise<TemplateConfig> {
  const row = await prisma.fnskuLabelTemplate.findFirst({ where: { isDefault: true }, select: { config: true }, orderBy: { updatedAt: 'desc' } })
  const config = row?.config as unknown as Partial<TemplateConfig> | null
  return config && typeof config === 'object' && config.labelSize ? { ...DEFAULT_FNSKU_TEMPLATE, ...config } : DEFAULT_FNSKU_TEMPLATE
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)))

async function amazonFile(url: string, what: string): Promise<Uint8Array> {
  try {
    return await amazon.downloadInboundDocument(url)
  } catch (error) {
    throw new FbaLabelsError('AMAZON_REFUSED', `Amazon's ${what} file could not be fetched: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function amazonRefused(error: unknown, what: string): never {
  if (error instanceof amazon.AmazonInboundError) throw new FbaLabelsError('AMAZON_REFUSED', `Amazon gave no ${what}: ${error.message}`, { status: error.status, errors: error.errors })
  throw error
}

/** Two "Heavy package" labels (top, side) a box, 100 × 150 mm. */
async function heavyPdf(boxes: readonly FbaHeavyBox[], marketCode: string | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Heavy package labels')
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const local = marketCode ? FBA_HEAVY_WORDS[marketCode] : undefined
  const w = 100 * MM
  const h = 150 * MM
  for (const box of boxes) {
    for (const side of ['TOP', 'SIDE'].slice(0, FBA_HEAVY_LABELS_PER_BOX)) {
      const page = pdf.addPage([w, h])
      page.drawRectangle({ x: 8, y: 8, width: w - 16, height: h - 16, borderColor: rgb(0, 0, 0), borderWidth: 4 })
      page.drawText('HEAVY', { x: 22, y: h - 110, size: 64, font: bold })
      page.drawText('PACKAGE', { x: 22, y: h - 160, size: 40, font: bold })
      // Helvetica (WinAnsi) has no Ł / Ę: a word it cannot draw is left out, the English words stay.
      if (local && local !== 'HEAVY PACKAGE' && /^[\x20-\x7E]+$/.test(local)) page.drawText(local, { x: 22, y: h - 200, size: 22, font: bold })
      page.drawText(`Over ${FBA_HEAVY_OVER_KG} kg: ${box.weightKg.toFixed(1)} kg`, { x: 22, y: 120, size: 18, font })
      page.drawText(box.boxNumber !== null ? `Box ${box.boxNumber}` : box.ref.slice(0, 32), { x: 22, y: 90, size: 18, font: bold })
      if (box.boxNumber !== null && box.ref !== `Box ${box.boxNumber}`) page.drawText(box.ref.slice(0, 36), { x: 22, y: 66, size: 12, font })
      page.drawText(side === 'TOP' ? 'Stick on the top' : 'Stick on one side', { x: 22, y: 34, size: 11, font })
    }
  }
  return pdf.save()
}

async function merge(parts: ReadonlyArray<{ kind: FbaLabelKind; bytes: Uint8Array }>): Promise<{ bytes: Buffer; pages: Partial<Record<FbaLabelKind, number>>; total: number }> {
  const out = await PDFDocument.create()
  out.setTitle('FBA labels')
  const pages: Partial<Record<FbaLabelKind, number>> = {}
  for (const part of parts) {
    let doc: PDFDocument
    try {
      doc = await PDFDocument.load(part.bytes, { ignoreEncryption: true })
    } catch {
      throw new FbaLabelsError('AMAZON_REFUSED', `A ${part.kind === 'ITEM' ? 'item label' : part.kind === 'PALLET' ? 'pallet label' : part.kind === 'BOL' ? 'bill of lading' : 'box label'} file is not a PDF`)
    }
    const copied = await out.copyPages(doc, doc.getPageIndices())
    for (const page of copied) out.addPage(page)
    pages[part.kind] = (pages[part.kind] ?? 0) + copied.length
  }
  return { bytes: Buffer.from(await out.save()), pages, total: out.getPageCount() }
}

/**
 * Build the plan's label run: one merged PDF in print order (item, box, Heavy), kept as proof (LABEL_PDF). Refused for a
 * cancelled plan (409 WRONG_STATE) and when nothing prints (409 NOTHING_TO_PRINT). Amazon writes off → the new SKUs' item
 * labels are not asked for (HELD in the rows), the rest prints. Amazon refuses / a file cannot be fetched → 502, nothing kept.
 */
export async function buildLabels(
  planId: unknown, body: FbaLabelsBuildBody, who: FbaAutoActor,
  options: { now?: Date; storage?: ProofStorage } = {},
): Promise<FbaLabelsBuildAnswer> {
  const g = await gather(planId)
  const { plan, facts } = g
  if (CLOSED.includes(plan.status)) throw new FbaLabelsError('WRONG_STATE', `The plan is ${plan.status}: nothing prints`)
  if (body.boxIds !== undefined && (!Array.isArray(body.boxIds) || body.boxIds.some((b) => typeof b !== 'string' || !b.trim()))) {
    throw new FbaLabelsError('REFUSED', 'boxIds is a list of Amazon box ids')
  }
  const reprint = Array.isArray(body.boxIds) ? new Set((body.boxIds as string[]).map((b) => b.trim())) : null
  if (reprint) {
    const known = new Set(facts.shipments.flatMap((s) => s.boxIds))
    const unknown = [...reprint].filter((b) => !known.has(b))
    if (reprint.size === 0 || unknown.length) throw new FbaLabelsError('REFUSED', unknown.length ? `Not a box of this plan: ${unknown.join(', ')}` : 'Name the boxes to reprint')
  }

  const kinds = kindsOf(body.kinds)
  const wants = (kind: FbaLabelKind) => kinds === null || kinds.has(kind)

  const rows = fbaLabelRows(facts)
  // Every ready row named = a full run; a ready row left out = a partial one.
  const only = kinds && rows.some((r) => r.state === 'READY' && r.count > 0 && !kinds.has(r.kind)) ? FBA_LABEL_KINDS.filter((k) => kinds.has(k)) : null
  const parts: Array<{ kind: FbaLabelKind; bytes: Uint8Array }> = []
  let labels = 0
  let fromAmazon = 0
  const account = plan.channelConnectionId
  const marketplaceId = plan.marketplaceId

  // 1. Item labels (not on a reprint of boxes).
  if (!reprint && wants('ITEM')) {
    const items = fbaItemLabelPlan(facts.items).filter((i) => i.labels > 0)
    const local = items.filter((i) => i.source === 'LOCAL')
    const template = await fnskuTemplate()
    if (local.length) {
      const labelItems = local.flatMap((i) => Array.from({ length: i.labels }, () => ({ sku: i.sku, fnsku: i.fnsku, productName: g.names.get(i.productId) ?? i.sku })))
      const problem = barcodeProblem(labelItems, template)
      if (problem) throw new FbaLabelsError('REFUSED', `The item labels cannot print with the default FNSKU template: ${problem}`)
      parts.push({ kind: 'ITEM', bytes: await renderFnskuLabelPdf(labelItems, template, 'label') })
      labels += labelItems.length
    }
    const fresh = items.filter((i) => i.source === 'AMAZON')
    const freshOk = fresh.length > 0 && facts.atAmazon && facts.writesOn && account && marketplaceId
    if (freshOk) {
      if (fresh.some((i) => !i.msku)) throw new FbaLabelsError('WRONG_STATE', `No Amazon SKU yet for ${fresh.filter((i) => !i.msku).map((i) => i.sku).join(', ')}: send the plan first`)
      // The same size as the local labels, so both print on the same item-label printer (Amazon: 25..100 mm).
      const width = clamp(template.labelSize.widthMm, 25, 100)
      const height = clamp(template.labelSize.heightMm, 25, 100)
      for (let start = 0; start < fresh.length; start += amazon.ITEM_LABELS_MAX_SKUS) {
        const chunk = fresh.slice(start, start + amazon.ITEM_LABELS_MAX_SKUS)
        let answer: Awaited<ReturnType<typeof amazon.createMarketplaceItemLabels>>
        try {
          answer = await amazon.createMarketplaceItemLabels(account, {
            marketplaceId, labelType: 'THERMAL_PRINTING', width, height,
            mskuQuantities: chunk.map((i) => ({ msku: i.msku!, quantity: i.labels })),
          })
        } catch (error) {
          if (error instanceof amazon.InboundWritesOff) break // switched off meanwhile: HELD, the rest prints
          amazonRefused(error, 'item labels')
        }
        for (const doc of answer.documentDownloads) parts.push({ kind: 'ITEM', bytes: await amazonFile(doc.uri, 'item label') })
        const n = chunk.reduce((s, i) => s + i.labels, 0)
        labels += n
        fromAmazon += n
      }
    }
  }

  // 2. Box labels, per shipment with Amazon's box ids (a read).
  const boxLabelType = facts.contentMode === 'BARCODE_2D' ? 'BARCODE_2D' : 'UNIQUE'
  for (const shipment of wants('BOX') ? facts.shipments : []) {
    const boxIds = shipment.boxIds.filter((b) => !reprint || reprint.has(b))
    if (!boxIds.length) continue
    if (!account) throw new FbaLabelsError('WRONG_STATE', 'The plan names no Amazon account')
    let link: { downloadUrl: string }
    try {
      link = await amazon.getShipmentLabels(account, { shipmentConfirmationId: shipment.shipmentId, packageLabelsToPrint: boxIds, pageType: BOX_PAGE, labelType: boxLabelType })
    } catch (error) {
      amazonRefused(error, `box labels for ${shipment.shipmentId}`)
    }
    parts.push({ kind: 'BOX', bytes: await amazonFile(link.downloadUrl, 'box label') })
    labels += boxIds.length
  }

  // 3. Heavy labels (drawn here).
  const heavy = wants('HEAVY') ? facts.heavyBoxes.filter((b) => !reprint || reprint.has(b.ref)) : []
  if (heavy.length) {
    parts.push({ kind: 'HEAVY', bytes: await heavyPdf(heavy, g.marketCode) })
    labels += heavy.length * FBA_HEAVY_LABELS_PER_BOX
  }
  // 4. FB-18: pallet labels (v0 getLabels PALLET, 4 a pallet) and the bill of lading (v0 getBillOfLading), per pallet
  //    shipment — reads, only with the pallet path on (gate off → the rows say COMING_LATER, nothing asked). Not on a
  //    reprint of boxes.
  if (!reprint && facts.palletPath && facts.atAmazon && (wants('PALLET') || wants('BOL'))) {
    for (const shipment of facts.shipments.filter((s) => isFbaPalletMode(s.shippingMode))) {
      if (!account) throw new FbaLabelsError('WRONG_STATE', 'The plan names no Amazon account')
      if (wants('PALLET') && shipment.pallets && shipment.pallets > 0) {
        let link: { downloadUrl: string }
        try {
          link = await amazon.getShipmentLabels(account, { shipmentConfirmationId: shipment.shipmentId, packageLabelsToPrint: [], pageType: BOX_PAGE, labelType: 'PALLET', numberOfPallets: shipment.pallets })
        } catch (error) {
          amazonRefused(error, `pallet labels for ${shipment.shipmentId}`)
        }
        parts.push({ kind: 'PALLET', bytes: await amazonFile(link.downloadUrl, 'pallet label') })
        labels += shipment.pallets * FBA_PALLET_LABELS_PER_PALLET
      }
      if (!wants('BOL')) continue
      let bol: { downloadUrl: string }
      try {
        bol = await amazon.getBillOfLading(account, shipment.shipmentId)
      } catch (error) {
        amazonRefused(error, `bill of lading for ${shipment.shipmentId}`)
      }
      parts.push({ kind: 'BOL', bytes: await amazonFile(bol.downloadUrl, 'bill of lading') })
      labels += 1
    }
  }

  if (!parts.length) {
    if (kinds) throw new FbaLabelsError('NOTHING_TO_PRINT', `Nothing to print for the rows chosen. ${rows.filter((r) => kinds.has(r.kind)).map((r) => r.words).join(' ')}`)
    const why = rows.find((r) => r.kind === 'ITEM' && (r.state === 'HELD' || r.state === 'WAITING'))?.words
    throw new FbaLabelsError('NOTHING_TO_PRINT', why ? `Nothing to print yet. ${why}` : 'Nothing to print yet: the box labels come from Amazon after booking.')
  }

  const merged = await merge(parts)
  const note = `${FBA_LABELS_NOTE}: ${labels} labels · ${merged.total} pages${reprint ? ` · reprint ${[...reprint].join(', ')}` : ''}${only ? ` · only ${only.join(', ')}` : ''}`
  let kept: Awaited<ReturnType<typeof addProof>>
  try {
    kept = await addProof(plan.id, {
      kind: 'LABEL_PDF', note,
      file: { buffer: merged.bytes, filename: `fba-labels-${(plan.name ?? plan.id).replace(/[^\w.-]+/g, '-').slice(0, 80)}.pdf`, mime: 'application/pdf' },
    }, who, { now: options.now, storage: options.storage })
  } catch (error) {
    if (error instanceof FbaProofError && error.code === 'STORAGE_OFF') throw new FbaLabelsError('STORAGE_OFF', `${error.message}: the labels were made but not kept, print again once the store is set up`)
    throw error
  }

  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: plan.id, action: 'fba_labels_built',
    after: { proofId: kept.proof.id, labels, pages: merged.pages, totalPages: merged.total, duplicate: kept.duplicate },
    metadata: { by: who.actor, itemLabelsFromAmazon: fromAmazon, reprint: reprint ? [...reprint] : null, ...(kinds ? { kinds: [...kinds] } : {}), writesOn: facts.writesOn, writesEnv: FBA_WRITES_ENV },
  }).catch((error) => logger.warn('[fba-labels] audit row not written', { planId: plan.id, error: error instanceof Error ? error.message : String(error) }))

  const printed = runOf(kept.proof, await personNames(prisma, [kept.proof.uploadedBy]), labels)
  const printedFull = printed.partial ? (await lastPrinted(plan.id)).printedFull : printed
  return { ...viewOf(g, { printed, printedFull }), built: { pages: merged.pages, totalPages: merged.total, duplicate: kept.duplicate } }
}
