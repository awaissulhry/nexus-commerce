/**
 * ISR v2 RE-6 — Rules › Auto-PO, the pure logic (boards R15, R15P). No React, no Next: the tests import it in Node.
 *
 *   switchWords(status)        the honest switch: what the server says, never a control (RULINGS O8)
 *   supplierEdit / editErrors / autoPoPatch   the suppliers table: one PATCH per changed supplier, with its updatedAt
 *   dueBySupplier              SKUs due per supplier (Critical or High, bought in, needs a reorder)
 *   dryRunTiles / dryRunLines / lastWords     the dry run answer (POST …/auto-po/run {dryRun:true})
 *   runRow                     one AutoPoRunLog row
 *
 * Auto-PO needs both: the supplier's opt-in here and the SKU's "Auto-PO for this SKU" in Reorder settings. The
 * business switch (NEXUS_ENABLE_AUTO_PO_CRON) is set only on the server; nothing here writes it.
 */
import { typedWhole } from '@/lib/typed-money'
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { waitsForOrder, type Dismissed } from '../_lib/dismissed'
import { euros, plural, whenWords } from '../_plan/planWords'

// ── The reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AutoPoStatus {
  lastRun?: AutoPoRun | null
  defaultQtyCeiling?: number
  defaultCostCeilingCents?: number
  triggerUrgencies?: string[]
  env?: {
    flag: string
    cronOn: boolean | null
    scheduler?: { value: string | null; on: boolean | null }
    apiProcess?: { value: string | null; on: boolean }
    note?: string
  }
  ceilings?: { defaultQtyPerPo: number; defaultQtyFlag: string; defaultCostCentsEurPerPo: number; defaultCostFlag: string }
  cron?: { scheduled?: boolean | null; lastRunAt?: string | null }
}

export interface AutoPoRun {
  id: string
  startedAt: string
  finishedAt: string | null
  triggeredBy: string
  dryRun: boolean
  eligibleCount: number
  posCreated: number
  totalUnitsCreated: number
  /** No key here and below: this person may not see what things cost us. */
  totalCostCentsCreated?: number
  declinedNoOptIn: number
  declinedQtyCeiling: number
  declinedCostCeiling?: number
  declinedPerProductOptOut: number
  errorCount: number
  createdPoIds?: string[]
}

export interface AutoPoSupplier {
  id: string
  name: string
  isActive?: boolean
  autoTriggerEnabled: boolean
  autoTriggerMaxQtyPerPo: number | null
  autoTriggerMaxCostCentsPerPo?: number | null
  autoTriggerEventPrep: boolean
  updatedAt: string
}

export type SkipReason =
  | 'PER_PRODUCT_OPT_OUT' | 'SHARED_STOCK' | 'DRAFT_PO_EXISTS' | 'NO_SUPPLIER_OPT_IN'
  | 'QTY_CEILING_EXCEEDED' | 'COST_CEILING_EXCEEDED' | 'FX_RATE_MISSING' | 'PO_CREATE_FAILED'

export interface DryRunLine {
  recommendationId: string
  productId: string
  sku: string
  quantity: number
  unitCostCents?: number | null
  currency: string | null
  decision: 'ORDER' | 'SKIP'
  skipReason: SkipReason | null
}

export interface DryRunSupplier {
  supplierId: string
  supplierName: string | null
  optedIn: boolean
  decision: 'WOULD_CREATE' | 'CREATED' | 'DECLINED' | 'NOTHING_TO_ORDER' | 'FAILED'
  declineReason: SkipReason | null
  po: { lines: number; totalQty: number; totalCostCentsEur?: number } | null
  lines: DryRunLine[]
}

export interface DryRunAnswer {
  runLogId: string
  dryRun: boolean
  eligibleCount: number
  posCreated: number
  declinedNoOptIn: number
  declinedQtyCeiling: number
  declinedCostCeiling?: number
  declinedPerProductOptOut: number
  errorCount: number
  suppliers: DryRunSupplier[]
}

export const dryRunFrom = (b: unknown): DryRunAnswer | null =>
  b && typeof b === 'object' && Array.isArray((b as DryRunAnswer).suppliers) ? (b as DryRunAnswer) : null

// ── The switch ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The head of the card: never a working switch. Unknown (scheduler silent) is said, not guessed. */
export function switchWords(s: AutoPoStatus | null): { title: string; state: string; on: boolean; scheduled: string } {
  const on = s?.env?.cronOn
  const flag = s?.env?.flag ?? 'NEXUS_ENABLE_AUTO_PO_CRON'
  const value = s?.env?.scheduler?.value
  if (on === true) return { title: 'Auto-PO is ON in production', state: 'On · set in the scheduler', on: true, scheduled: `On on the server (${flag}${value != null ? `=${value}` : ' unset'})` }
  if (on === false) return { title: 'Auto-PO is OFF in production', state: 'Off · set in the scheduler', on: false, scheduled: `Off on the server (${flag}=${value ?? '0'})` }
  return { title: 'Auto-PO: the scheduler has not reported', state: 'Unknown · set in the scheduler', on: false, scheduled: `Not known: the scheduler has not said what ${flag} is` }
}

// ── The suppliers table ──────────────────────────────────────────────────────────────────────────────────────────────

export interface SupplierEdit { enabled: boolean; qty: string; euros: string; eventPrep: boolean }

export const supplierEdit = (s: AutoPoSupplier): SupplierEdit => ({
  enabled: s.autoTriggerEnabled,
  qty: s.autoTriggerMaxQtyPerPo != null ? String(s.autoTriggerMaxQtyPerPo) : '',
  euros: s.autoTriggerMaxCostCentsPerPo != null ? String(Math.round(s.autoTriggerMaxCostCentsPerPo / 100)) : '',
  eventPrep: s.autoTriggerEventPrep,
})

/** Whole units or whole euros: "15.000", "15,000" and "15 000 €" are 15000. "12,5" is refused: it was 125 euros. */
const whole = (v: string) => typedWhole(v.replace(/€/g, ''))

/** What is wrong with one row's ceilings. Empty = the business default ceiling. */
export function editErrors(e: SupplierEdit): { qty?: string; euros?: string } {
  const out: { qty?: string; euros?: string } = {}
  if (whole(e.qty) === undefined) out.qty = 'Whole units, or empty for the default.'
  if (whole(e.euros) === undefined) out.euros = 'Whole euros, or empty for the default.'
  return out
}

/** The PATCH body for one supplier (only what changed + expectedUpdatedAt), or null when nothing changed. */
export function autoPoPatch(s: AutoPoSupplier, e: SupplierEdit): Record<string, unknown> | null {
  const body: Record<string, unknown> = {}
  if (e.enabled !== s.autoTriggerEnabled) body.autoTriggerEnabled = e.enabled
  if (e.eventPrep !== s.autoTriggerEventPrep) body.autoTriggerEventPrep = e.eventPrep
  // A text that is no whole number is `undefined` here: the row counts as changed, and `editErrors` holds the save.
  const qty = whole(e.qty)
  if (qty !== s.autoTriggerMaxQtyPerPo) body.autoTriggerMaxQtyPerPo = qty
  const euro = whole(e.euros)
  const cents = typeof euro === 'number' ? euro * 100 : euro
  // A limit that the server keeps back is not an empty one: it was sent as "no limit of its own" with every save (27 December 2026).
  if (!isHidden(s.autoTriggerMaxCostCentsPerPo) && cents !== s.autoTriggerMaxCostCentsPerPo) body.autoTriggerMaxCostCentsPerPo = cents
  if (!Object.keys(body).length) return null
  return { ...body, expectedUpdatedAt: s.updatedAt }
}

/** A phone card's line: "3 SKUs due · most 500 u · €15,000 a PO" / "6 SKUs due · business ceilings". */
export function ceilingWords(s: AutoPoSupplier, due: number | null): string {
  const d = due == null ? null : plural(due, 'SKU due', 'SKUs due')
  const limitHidden = isHidden(s.autoTriggerMaxCostCentsPerPo)
  const own = s.autoTriggerMaxQtyPerPo != null || s.autoTriggerMaxCostCentsPerPo != null || limitHidden
  const c = own
    ? `most ${s.autoTriggerMaxQtyPerPo != null ? `${s.autoTriggerMaxQtyPerPo.toLocaleString('en-GB')} u` : 'default u'} · ${limitHidden ? 'euro limit hidden' : s.autoTriggerMaxCostCentsPerPo != null ? euros(s.autoTriggerMaxCostCentsPerPo) : 'default €'} a PO`
    : 'business ceilings'
  return d ? `${d} · ${c}` : c
}

/** The suggestion fields auto-PO looks at. */
export interface DueRow { preferredSupplierId: string | null; urgency: string; needsReorder: boolean; isManufactured: boolean; dismissed?: Dismissed | null }

/** SKUs due per supplier: needs a reorder, urgency in the auto-PO set (Critical, High), bought in (made SKUs never). */
export function dueBySupplier(rows: readonly DueRow[], urgencies: readonly string[] = ['CRITICAL', 'HIGH']): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows) {
    if (!r.preferredSupplierId || !waitsForOrder(r) || r.isManufactured || !urgencies.includes(r.urgency)) continue
    out.set(r.preferredSupplierId, (out.get(r.preferredSupplierId) ?? 0) + 1)
  }
  return out
}

// ── The dry run ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const SKIP_WORDS: Record<SkipReason, string> = {
  PER_PRODUCT_OPT_OUT: 'SKU opted out',
  SHARED_STOCK: 'Shared stock',
  DRAFT_PO_EXISTS: 'Has a draft',
  NO_SUPPLIER_OPT_IN: 'No opt-in',
  QTY_CEILING_EXCEEDED: 'Over the units cap',
  COST_CEILING_EXCEEDED: 'Over the € cap',
  FX_RATE_MISSING: 'No exchange rate',
  PO_CREATE_FAILED: 'Failed',
}

/** The two numbers together; "2 or more" when the second one is hidden. */
const atLeast = (known: number, more: number | undefined) => (more === undefined ? `${known} or more` : String(known + more))

export interface DryRunTile { label: string; value: string; sub: string }

export function dryRunTiles(d: DryRunAnswer): DryRunTile[] {
  const would = d.suppliers.filter(s => s.decision === 'WOULD_CREATE' || s.decision === 'CREATED')
  const units = would.reduce((n, s) => n + (s.po?.totalQty ?? 0), 0)
  const cents = would.some(s => s.po && isHidden(s.po.totalCostCentsEur)) ? undefined : would.reduce((n, s) => n + (s.po?.totalCostCentsEur ?? 0), 0)
  // Every line that is not on a PO, with its reason (its own, else its supplier's).
  const notDrafted: Array<SkipReason | null> = d.suppliers.flatMap(s => {
    const ok = s.decision === 'WOULD_CREATE' || s.decision === 'CREATED'
    return s.lines.filter(l => !(ok && l.decision === 'ORDER')).map(l => l.skipReason ?? s.declineReason)
  })
  const count = (r: SkipReason) => notDrafted.filter(x => x === r).length
  const parts = [
    count('NO_SUPPLIER_OPT_IN') && `${count('NO_SUPPLIER_OPT_IN')} no opt-in`,
    count('DRAFT_PO_EXISTS') && `${count('DRAFT_PO_EXISTS')} draft`,
    count('PER_PRODUCT_OPT_OUT') && `${count('PER_PRODUCT_OPT_OUT')} SKU off`,
  ].filter(Boolean) as string[]
  return [
    { label: 'SKUs due', value: String(d.eligibleCount), sub: 'Order urgency Critical or High, bought in' },
    { label: d.dryRun ? 'Would draft' : 'Drafted', value: plural(would.length, 'PO', 'POs'), sub: `${units.toLocaleString('en-GB')} u · ${cents === undefined ? 'cost hidden' : euros(cents)}` },
    { label: 'Not drafted', value: String(notDrafted.length), sub: parts.join(' · ') || '—' },
    { label: 'Over a cap', value: atLeast(d.declinedQtyCeiling, d.declinedCostCeiling), sub: `qty ${d.declinedQtyCeiling} · cost ${d.declinedCostCeiling ?? 'hidden'} · errors ${d.errorCount}` },
  ]
}

export interface DryRunRow {
  key: string
  supplier: string
  supplierSub: string | null
  productId: string
  sku: string
  quantity: number
  /** In the line's own currency; € when EUR. */
  value: string
  result: string
  tone: 'success' | 'warning' | 'neutral' | 'danger'
}

const money = (cents: number | null, currency: string | null) => {
  if (cents == null) return '—'
  if (!currency || currency.toUpperCase() === 'EUR') return euros(cents)
  return `${currency.toUpperCase()} ${Math.round(cents / 100).toLocaleString('en-GB')}`
}

/** One row per line, ordered: would draft first, then the rest by supplier. */
export function dryRunLines(d: DryRunAnswer): DryRunRow[] {
  const rows: DryRunRow[] = []
  for (const s of d.suppliers) {
    const would = s.decision === 'WOULD_CREATE' || s.decision === 'CREATED'
    s.lines.forEach((l, i) => {
      const reason = l.skipReason ?? (would ? null : s.declineReason)
      const ok = l.decision === 'ORDER' && would
      rows.push({
        key: `${s.supplierId}:${l.recommendationId}`,
        supplier: s.supplierName ?? 'No supplier',
        supplierSub: i === 0 && would && s.po ? `would be PO · ${plural(s.po.lines, 'line', 'lines')}` : null,
        productId: l.productId,
        sku: l.sku,
        quantity: l.quantity,
        value: isHidden(l.unitCostCents) ? HIDDEN_WORD : money(l.unitCostCents != null ? l.unitCostCents * l.quantity : null, l.currency),
        result: ok ? (d.dryRun ? 'Would draft' : 'Drafted') : reason ? SKIP_WORDS[reason] : 'Nothing to order',
        tone: ok ? 'success' : reason === 'PO_CREATE_FAILED' ? 'danger' : reason ? 'warning' : 'neutral',
      })
    })
  }
  return rows.sort((a, b) => Number(b.tone === 'success') - Number(a.tone === 'success'))
}

/** The suppliers table's "Last" column from a dry run of this session. */
export function lastWords(d: DryRunAnswer | null, supplierId: string): string {
  const s = d?.suppliers.find(x => x.supplierId === supplierId)
  if (!d || !s) return '—'
  const word = d.dryRun ? 'Dry run' : 'Run'
  if ((s.decision === 'WOULD_CREATE' || s.decision === 'CREATED') && s.po) return `${word}: ${d.dryRun ? 'would draft' : 'drafted'} 1 PO · ${s.po.totalQty.toLocaleString('en-GB')} u`
  if (s.decision === 'NOTHING_TO_ORDER' || !s.lines.length) return `${word}: nothing due`
  return `${word}: ${s.declineReason ? SKIP_WORDS[s.declineReason].toLowerCase() : 'not drafted'}`
}

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function runRow(r: AutoPoRun, now: Date = new Date()) {
  const w = whenWords(r.startedAt, now)
  const known = r.declinedNoOptIn + r.declinedQtyCeiling + r.declinedPerProductOptOut
  return {
    started: w.charAt(0).toUpperCase() + w.slice(1),
    by: r.triggeredBy === 'cron' ? 'Scheduler' : 'A person',
    kind: r.dryRun ? 'Dry run' : 'Real',
    due: r.eligibleCount,
    made: r.posCreated,
    units: r.totalUnitsCreated ? r.totalUnitsCreated.toLocaleString('en-GB') : '—',
    cost: isHidden(r.totalCostCentsCreated) ? HIDDEN_WORD : r.totalCostCentsCreated ? euros(r.totalCostCentsCreated) : '—',
    notDrafted: r.declinedNoOptIn && r.declinedCostCeiling === 0 && r.declinedNoOptIn === known ? `${known} no opt-in` : atLeast(known, r.declinedCostCeiling),
    errors: r.errorCount,
  }
}
