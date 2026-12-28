/**
 * ISR v2 RE-6 — Rules › Reorder settings, the pure logic (board R17). No React, no Next: the tests import it in Node.
 *
 * One reorder store per SKU = ReplenishmentRule (GET / PUT / bulk PUT …/replenishment/rules, RP-2). Lead time and the
 * MOQ live on the preferred supplier's catalog row (SupplierProduct, R's pick (a) on the R17 question): the form writes
 * them there (PATCH …/suppliers/:supplierId/products/:productId).
 *
 *   reorderRows        a suggestion row (worked-out numbers) + its stored rule (overrides, the 409 token)
 *   pointCell / qtyCell   override precedence: a number set by hand wins; empty = auto (worked out)
 *   safetyWords        "≈ 9 d · 16 u" (worked out, read only: "safety stock days" is gone, Owner N4)
 *   filterReorder      search · Supplier · Buy or make · Set by hand · Auto-PO · Active
 *   reorderForm / reorderErrors / rulePatch / supplierPatch   the one-SKU form; bulk = the same form, every field
 *                      "Leave as is" until touched (bulkRows)
 *   staleWords         the 409 banner's sentence
 */
import { plural } from '../_plan/planWords'
import type { FamilyHead, FamilyRead } from '../_lib/families'

// ── The reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What GET …/replenishment/rules stores for a product (RP-2). `updatedAt` is the 409 token. */
export interface StoredRule {
  id: string | null
  productId: string
  minStock: number | null
  reorderPoint: number | null
  reorderQuantity: number | null
  preferredSupplierId: string | null
  isManufactured: boolean
  isActive: boolean
  autoTriggerEnabled: boolean
  notes: string | null
  updatedAt: string | null
}

/** The suggestion fields this tab reads (GET /fulfillment/replenishment). */
export interface ReorderSource {
  productId: string
  sku: string
  name: string
  thumbnailUrl: string | null
  parentId?: string | null
  parentSku?: string | null
  parentName?: string | null
  parentThumbnailUrl?: string | null
  fulfillmentMethod: 'FBA' | 'FBM' | 'BOTH' | null
  preferredSupplierId: string | null
  supplierName?: string | null
  leadTimeDays: number
  moq?: number | null
  casePack?: number | null
  isManufactured: boolean
  reorderPoint: number
  reorderQuantity: number
  safetyStockUnits?: number | null
  velocity: number
  ruleActive?: boolean
  urgency: string
  needsReorder: boolean
}

export interface ReorderRow {
  productId: string
  sku: string
  name: string
  thumbnailUrl: string | null
  /** The product this SKU is a size of; null for a single. */
  parent: FamilyHead | null
  channels: string[]
  supplierId: string | null
  supplierName: string | null
  leadTimeDays: number
  moq: number | null
  casePack: number | null
  isManufactured: boolean
  /** Worked out by the suggestion (an override already applied). */
  reorderPoint: number
  reorderQuantity: number
  safetyUnits: number | null
  velocity: number
  isActive: boolean
  autoPo: boolean
  pointByHand: boolean
  qtyByHand: boolean
  /** The stored rule, or null when the SKU has none yet (defaults apply). */
  stored: StoredRule | null
}

export function reorderRows(sources: readonly ReorderSource[], stored: ReadonlyMap<string, StoredRule>): ReorderRow[] {
  return sources.map(s => {
    const r = stored.get(s.productId) ?? null
    return {
      productId: s.productId,
      sku: s.sku,
      name: s.name,
      thumbnailUrl: s.thumbnailUrl,
      parent: s.parentId ? { id: s.parentId, sku: s.parentSku ?? null, name: s.parentName ?? null, thumbnailUrl: s.parentThumbnailUrl ?? null } : null,
      channels: s.fulfillmentMethod === 'BOTH' ? ['FBA', 'FBM'] : s.fulfillmentMethod ? [s.fulfillmentMethod] : [],
      supplierId: r?.preferredSupplierId ?? s.preferredSupplierId,
      supplierName: s.supplierName ?? null,
      leadTimeDays: s.leadTimeDays,
      moq: s.moq ?? null,
      casePack: s.casePack ?? null,
      isManufactured: r?.isManufactured ?? s.isManufactured,
      reorderPoint: s.reorderPoint,
      reorderQuantity: s.reorderQuantity,
      safetyUnits: s.safetyStockUnits ?? null,
      velocity: s.velocity,
      isActive: r ? r.isActive : s.ruleActive !== false,
      autoPo: r ? r.autoTriggerEnabled : true,
      pointByHand: r?.reorderPoint != null,
      qtyByHand: r?.reorderQuantity != null,
      stored: r,
    }
  })
}

/** Sizes under their product (table rules R14). */
export const REORDER_FAMILY: FamilyRead<ReorderRow> = { idOf: r => r.productId, headOf: r => r.parent }

/** A family's number: the one every size has, else "12–40" (the sizes keep their own). */
export function spanWords(values: readonly number[]): string {
  const lo = Math.min(...values), hi = Math.max(...values)
  const n = (v: number) => v.toLocaleString('en-GB')
  return !values.length ? '—' : lo === hi ? n(lo) : `${n(lo)}–${n(hi)}`
}

/** A family's supplier: the one every size has, else "Several suppliers". */
export function familySupplier(rows: readonly ReorderRow[]): string {
  const names = new Set(rows.map(r => (supplierMissing(r) ? 'Not set' : r.isManufactured ? 'Made in house' : r.supplierName ?? '—')))
  return names.size === 1 ? [...names][0]! : 'Several suppliers'
}

// ── Cells ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A reorder point typed on the old Stock page, per warehouse (GET …/old-reorder-points). */
export interface OldPoint { productId: string; sku: string; name: string; places: Array<{ code: string; point: number }> }

/** "IT-MAIN: 12 · IT-2: 5" */
export const oldPointWords = (o: Pick<OldPoint, 'places'>): string => o.places.map(p => `${p.code}: ${p.point.toLocaleString('en-GB')}`).join(' · ')

/** Override precedence: the number set by hand wins over the worked-out one; the tag says which it is. */
export const pointCell = (r: ReorderRow) => ({ value: r.pointByHand ? r.stored!.reorderPoint! : r.reorderPoint, by: r.pointByHand ? 'by hand' as const : 'auto' as const })
export const qtyCell = (r: ReorderRow) => ({ value: r.qtyByHand ? r.stored!.reorderQuantity! : r.reorderQuantity, by: r.qtyByHand ? 'by hand' as const : 'auto' as const })

/** "≈ 9 d · 16 u"; no sales → "≈ — · 16 u"; unknown → "—". */
export function safetyWords(r: Pick<ReorderRow, 'safetyUnits' | 'velocity'>): string {
  if (r.safetyUnits == null) return '—'
  const u = Math.round(r.safetyUnits)
  const d = r.velocity > 0 ? `${Math.round(u / r.velocity)} d` : '—'
  return `≈ ${d} · ${u.toLocaleString('en-GB')} u`
}

/** The Supplier · lead · MOQ cell's second line: "52 d · MOQ 24 · case 24 · Buy" / "5 d · MOQ — · Make". */
export function supplierLine(r: ReorderRow): string {
  const parts = [`${r.leadTimeDays} d`, `MOQ ${r.moq != null && r.moq > 1 ? r.moq : '—'}`]
  if (r.casePack != null && r.casePack > 1) parts.push(`case ${r.casePack}`)
  parts.push(r.isManufactured ? 'Make' : 'Buy')
  return parts.join(' · ')
}

/** No supplier on a bought SKU: the cell warns "Not set". */
export const supplierMissing = (r: ReorderRow) => !r.isManufactured && !r.supplierId

// ── Filters ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type OnOff = 'on' | 'off'
export type BuyMake = 'buy' | 'make'
export type ByHand = 'point' | 'qty' | 'none'

export interface ReorderFilters {
  q: string
  /** Supplier ids; 'none' = no supplier set. */
  suppliers: string[]
  buyMake: BuyMake[]
  byHand: ByHand[]
  autoPo: OnOff[]
  active: OnOff[]
}

export const NO_REORDER_FILTERS: ReorderFilters = { q: '', suppliers: [], buyMake: [], byHand: [], autoPo: [], active: [] }

export const reorderFiltered = (f: ReorderFilters) =>
  !!(f.q.trim() || f.suppliers.length || f.buyMake.length || f.byHand.length || f.autoPo.length || f.active.length)

export function filterReorder(rows: readonly ReorderRow[], f: ReorderFilters): ReorderRow[] {
  const q = f.q.trim().toLowerCase()
  return rows.filter(r => {
    if (q && !`${r.sku} ${r.name}`.toLowerCase().includes(q)) return false
    if (f.suppliers.length && !f.suppliers.includes(r.supplierId ?? 'none')) return false
    if (f.buyMake.length && !f.buyMake.includes(r.isManufactured ? 'make' : 'buy')) return false
    if (f.byHand.length) {
      const hit = (f.byHand.includes('point') && r.pointByHand) || (f.byHand.includes('qty') && r.qtyByHand)
        || (f.byHand.includes('none') && !r.pointByHand && !r.qtyByHand)
      if (!hit) return false
    }
    if (f.autoPo.length && !f.autoPo.includes(r.autoPo ? 'on' : 'off')) return false
    if (f.active.length && !f.active.includes(r.isActive ? 'on' : 'off')) return false
    return true
  })
}

/** Views (R17 "Views: Default view"): presets of the filters. */
export const REORDER_VIEWS: ReadonlyArray<{ id: string; label: string; filters: ReorderFilters }> = [
  { id: 'default', label: 'Default view', filters: NO_REORDER_FILTERS },
  { id: 'by-hand', label: 'Set by hand', filters: { ...NO_REORDER_FILTERS, byHand: ['point', 'qty'] } },
  { id: 'not-replenished', label: 'Not replenished', filters: { ...NO_REORDER_FILTERS, active: ['off'] } },
]

// ── The form ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A tri-state for bulk: a switch left as it is. */
export type Tri = 'leave' | 'on' | 'off'

export interface ReorderForm {
  /** '' = no preferred supplier; LEAVE in bulk. */
  supplierId: string
  leadTime: string
  moq: string
  buyMake: BuyMake | 'leave'
  reorderPoint: string
  reorderQuantity: string
  active: Tri
  autoPo: Tri
}

export const LEAVE = '__leave__'

/** The one-SKU form: inputs hold only what is set by hand (empty = auto / the supplier's value). */
export function reorderForm(r: ReorderRow, sp?: { leadTimeDaysOverride: number | null; moq: number | null } | null): ReorderForm {
  return {
    supplierId: r.supplierId ?? '',
    leadTime: sp?.leadTimeDaysOverride != null ? String(sp.leadTimeDaysOverride) : '',
    moq: sp?.moq != null && sp.moq > 1 ? String(sp.moq) : '',
    buyMake: r.isManufactured ? 'make' : 'buy',
    reorderPoint: r.pointByHand ? String(r.stored!.reorderPoint) : '',
    reorderQuantity: r.qtyByHand ? String(r.stored!.reorderQuantity) : '',
    active: r.isActive ? 'on' : 'off',
    autoPo: r.autoPo ? 'on' : 'off',
  }
}

/** The bulk form: everything "Leave as is". */
export const bulkForm = (): ReorderForm => ({
  supplierId: LEAVE, leadTime: '', moq: '', buyMake: 'leave', reorderPoint: '', reorderQuantity: '', active: 'leave', autoPo: 'leave',
})

const WHOLE = /^\d+$/
const num = (v: string) => v.trim().replace(/[,\s]/g, '')

export type ReorderErrors = Partial<Record<'leadTime' | 'moq' | 'reorderPoint' | 'reorderQuantity', string>>

export function reorderErrors(f: ReorderForm): ReorderErrors {
  const e: ReorderErrors = {}
  const lt = num(f.leadTime)
  if (lt && (!WHOLE.test(lt) || Number(lt) > 365)) e.leadTime = 'Whole days from 0 to 365, or empty.'
  const moq = num(f.moq)
  if (moq && (!WHOLE.test(moq) || Number(moq) < 1)) e.moq = 'Whole units of 1 or more, or empty.'
  for (const k of ['reorderPoint', 'reorderQuantity'] as const) {
    const v = num(f[k])
    if (v && (!WHOLE.test(v) || Number(v) > 10_000_000)) e[k] = 'Whole units of 0 or more, or empty for auto.'
  }
  return e
}

type RulePatchBody = Partial<Pick<StoredRule, 'reorderPoint' | 'reorderQuantity' | 'preferredSupplierId' | 'isManufactured' | 'isActive' | 'autoTriggerEnabled'>>

/**
 * The ReplenishmentRule fields that change (PUT …/rules/:productId). One SKU: an empty number = auto (null). Bulk
 * (`bulk`): an empty number and "Leave as is" change nothing.
 */
export function rulePatch(r: ReorderRow, f: ReorderForm, bulk = false): RulePatchBody {
  const was = r.stored
  const out: RulePatchBody = {}
  const point = num(f.reorderPoint)
  const qty = num(f.reorderQuantity)
  if (!(bulk && !point)) { const v = point ? Number(point) : null; if (v !== (was?.reorderPoint ?? null)) out.reorderPoint = v }
  if (!(bulk && !qty)) { const v = qty ? Number(qty) : null; if (v !== (was?.reorderQuantity ?? null)) out.reorderQuantity = v }
  if (f.supplierId !== LEAVE) { const v = f.supplierId || null; if (v !== (was?.preferredSupplierId ?? r.supplierId ?? null)) out.preferredSupplierId = v }
  if (f.buyMake !== 'leave') { const v = f.buyMake === 'make'; if (v !== r.isManufactured) out.isManufactured = v }
  if (f.active !== 'leave') { const v = f.active === 'on'; if (v !== r.isActive) out.isActive = v }
  if (f.autoPo !== 'leave') { const v = f.autoPo === 'on'; if (v !== r.autoPo) out.autoTriggerEnabled = v }
  return out
}

/** The catalog-row fields that change (PATCH …/suppliers/:supplierId/products/:productId); empty lead time = the supplier's. */
export function supplierPatch(f: ReorderForm, sp: { leadTimeDaysOverride: number | null; moq: number | null } | null): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  const lt = num(f.leadTime)
  const ltv = lt ? Number(lt) : null
  if (ltv !== (sp?.leadTimeDaysOverride ?? null)) out.leadTimeDaysOverride = ltv
  const moq = num(f.moq)
  if (moq && Number(moq) !== (sp?.moq ?? null)) out.moq = Number(moq)
  return out
}

/** "Clear overrides": the reorder point and qty back to auto, the lead time back to the supplier's. */
export function clearOverrides(f: ReorderForm): ReorderForm {
  return { ...f, reorderPoint: '', reorderQuantity: '', leadTime: '' }
}

/** The bulk PUT body: one row per ticked SKU that changes, each with its own token. */
export function bulkRows(rows: readonly ReorderRow[], f: ReorderForm) {
  return rows
    .map(r => ({ productId: r.productId, expectedUpdatedAt: r.stored?.updatedAt ?? null, ...rulePatch(r, f, true) }))
    .filter(x => Object.keys(x).length > 2)
}

export interface BulkAnswer { saved?: Array<{ productId: string }>; notSaved?: Array<{ productId: string; code: string; error: string }> }

/** "12 SKUs saved." / "10 SKUs saved · 2 not saved: GALE-JKT-BLK-L changed first; …" */
export function bulkWords(a: BulkAnswer, skuOf: (id: string) => string): { tone: 'success' | 'warning'; text: string } {
  const saved = a.saved?.length ?? 0
  const bad = a.notSaved ?? []
  if (!bad.length) return { tone: 'success', text: `${plural(saved, 'SKU', 'SKUs')} saved.` }
  const why = bad.slice(0, 3).map(b => `${skuOf(b.productId)} ${b.code === 'STALE_RULE' ? 'changed first' : b.error}`).join('; ')
  return { tone: 'warning', text: `${plural(saved, 'SKU', 'SKUs')} saved · ${bad.length} not saved: ${why}${bad.length > 3 ? '; …' : ''}` }
}

/** The 409 banner: the server's own sentence (Addendum 1), naming the SKU. */
export function staleWords(sku: string, body: unknown): string {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : null
  const said = typeof e === 'string' && e.trim() ? e.trim() : 'Someone changed these reorder settings first.'
  return `${sku}: ${said} Your changes stay in the form.`
}

/** The stored rule after a 409 (details.current), to carry the new token. */
export function currentOf(body: unknown): StoredRule | null {
  const c = body && typeof body === 'object' ? (body as { current?: unknown }).current : null
  return c && typeof c === 'object' && typeof (c as StoredRule).productId === 'string' ? (c as StoredRule) : null
}

export function reorderCsvRows(rows: readonly ReorderRow[]): Array<Array<string | number>> {
  return [
    ['SKU', 'Product', 'Supplier', 'Lead time (d)', 'MOQ', 'Buy or make', 'Reorder point', 'Point set', 'Reorder qty', 'Qty set', 'Safety', 'Auto-PO', 'Active'],
    ...rows.map(r => {
      const p = pointCell(r)
      const q = qtyCell(r)
      return [r.sku, r.name, r.supplierName ?? '', r.leadTimeDays, r.moq ?? '', r.isManufactured ? 'make' : 'buy', p.value, p.by, q.value, q.by, safetyWords(r), r.autoPo ? 'on' : 'off', r.isActive ? 'on' : 'off']
    }),
  ]
}
