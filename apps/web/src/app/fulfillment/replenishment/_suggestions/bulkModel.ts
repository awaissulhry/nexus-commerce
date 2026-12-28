/**
 * ISR v2 RE-2 — the bulk "Draft POs…" dialog's pure logic (board R03). No React: the tests import it in Node.
 *
 *   draftGroups(rows, fills)   the ticked SKUs grouped by supplier, labelled by NAME (live showed the id's last 8
 *                              characters): one group per supplier, one "Work orders · made in-house" group, and the SKUs
 *                              that cannot be drafted ("Not drafted": no supplier) listed, not lost. A line whose drafts
 *                              cover the need is left out; one on a draft that is too small raises that draft's line.
 *   stepQty / moqRaise         quantities step by the case pack; an MOQ raise is named with its cost, "Order N anyway"
 *   draftRequest               ONE POST …/bulk-draft-po body for every group (one transaction on the server, RP-1a)
 *   resultRows                 the answer: each PO with its lines, units and value; work orders; what the server skipped
 *   dismissReason              the dismiss dialog's reason list + words → the route's free-text reason
 */
import {
  costHidden, euros, joinDraftOf, orderAsk, orderStepOf, rowValueCents, supplierDrafts, supplierWords,
  type ContainerFill, type OpenPoRef, type OrderRaise, type SuggestionRow,
} from './suggestionsModel'

export interface DraftLine {
  row: SuggestionRow
  /** The quantity sent (starts at `ask`). */
  qty: number
  /** What one press orders: the suggestion less what the drafts hold; for a raise, the line's new number. */
  ask: number
  /** The supplier's open draft whose line is set from → `qty` (never lower); null: a new line. */
  raise: OrderRaise | null
  /** Ticked: it goes on the PO. */
  on: boolean
  /** Why it cannot go: "already on PO-2661". */
  leftOut: string | null
}

export interface DraftGroup {
  /** `supplier:<id>`, `make`, `none`. */
  key: string
  kind: 'supplier' | 'make' | 'none'
  supplierId: string | null
  /** The supplier's NAME (never an id tail). */
  name: string
  currency: string
  fxRate: number | null
  leadTimeDays: number | null
  /** The supplier's open draft (the new lines would join it; no second PO). */
  openDraft: OpenPoRef | null
  /** Skip this supplier (the person chose so). */
  skipped: boolean
  lines: DraftLine[]
  fill: ContainerFill | null
  /** "Why you changed a quantity" (kept on the PO for the audit: overrideNotes). */
  note: string
}

const nameOf = (r: SuggestionRow) => supplierWords(r)

/** How a line starts: its quantity, the draft it raises, and why it is left out. */
export function lineStart(r: SuggestionRow): Pick<DraftLine, 'qty' | 'ask' | 'raise' | 'leftOut'> {
  const step = orderStepOf(r)
  if (step.kind === 'open') return { qty: r.reorderQuantity, ask: r.reorderQuantity, raise: null, leftOut: `already on ${step.draft.poNumber}` }
  return { qty: step.ask, ask: step.ask, raise: step.kind === 'raise' ? step.raise : null, leftOut: null }
}

/** The line changes something: units above 0, and a raise only above what its draft holds (it never lowers a draft). */
export const orders = (l: Pick<DraftLine, 'qty' | 'raise' | 'leftOut'>): boolean => !l.leftOut && l.qty > (l.raise?.from ?? 0)

/** Group the ticked SKUs: suppliers by name (A–Z), then work orders, then the ones that cannot be drafted. */
export function draftGroups(rows: readonly SuggestionRow[], fills: readonly ContainerFill[] = []): DraftGroup[] {
  const bySupplier = new Map<string, DraftGroup>()
  const make: DraftGroup = { key: 'make', kind: 'make', supplierId: null, name: 'Work orders · made in-house', currency: 'EUR', fxRate: null, leadTimeDays: null, openDraft: null, skipped: false, lines: [], fill: null, note: '' }
  const none: DraftGroup = { key: 'none', kind: 'none', supplierId: null, name: 'Not drafted', currency: 'EUR', fxRate: null, leadTimeDays: null, openDraft: null, skipped: false, lines: [], fill: null, note: '' }
  for (const r of rows) {
    const start = lineStart(r)
    if (r.isManufactured) { make.lines.push({ row: r, ...start, on: orders(start) }); continue }
    if (!r.preferredSupplierId) { none.lines.push({ row: r, qty: orderAsk(r), ask: orderAsk(r), raise: null, on: false, leftOut: 'No supplier' }); continue }
    const key = `supplier:${r.preferredSupplierId}`
    let g = bySupplier.get(key)
    if (!g) {
      g = {
        key, kind: 'supplier', supplierId: r.preferredSupplierId, name: nameOf(r),
        currency: (r.unitCostCurrency ?? 'EUR').toUpperCase(), fxRate: r.fxRateUsed ?? null, leadTimeDays: r.leadTimeDays,
        openDraft: null, skipped: false, lines: [], fill: fills.find(f => f.supplierId === r.preferredSupplierId) ?? null, note: '',
      }
      bySupplier.set(key, g)
    }
    g.openDraft ??= joinDraftOf(r, r.preferredSupplierId)
    g.lines.push({ row: r, ...start, on: orders(start) })
  }
  const suppliers = [...bySupplier.values()].sort((a, b) => a.name.localeCompare(b.name))
  return [...suppliers, ...(make.lines.length ? [make] : []), ...(none.lines.length ? [none] : [])]
}

/** Under "Draft PO-… is already open": what happens to it. */
export function openDraftWords(g: Pick<DraftGroup, 'openDraft' | 'lines' | 'supplierId'>): string {
  const po = g.openDraft?.poNumber
  const several = !!g.supplierId && supplierDrafts(g.lines.map(l => l.row), g.supplierId).length > 1
  const parts: string[] = []
  if (g.lines.some(l => l.on && !l.raise && orders(l))) parts.push(`New lines join ${several ? 'the supplier\'s newest' : 'that'} draft (no second PO).`)
  const raised = g.lines.flatMap(l => (l.on && l.raise && orders(l) ? [{ sku: l.row.sku, qty: l.qty, ...l.raise }] : []))
  if (raised.length > 3) parts.push(`${raised.length} lines that are on a draft go up to the number here.`)
  else for (const l of raised) parts.push(`${l.sku} goes from ${l.from} to ${l.qty} on ${l.poNumber === po ? 'it' : l.poNumber}.`)
  const on = g.lines.filter(l => l.leftOut === `already on ${po}`).map(l => l.row.sku)
  if (on.length) parts.push(`${on.join(', ')} ${on.length === 1 ? 'is' : 'are'} already on it and left out here.`)
  return parts.join(' ')
}

/** One step of the quantity: the case pack (1 when none). */
export const stepOf = (r: SuggestionRow): number => (r.casePack && r.casePack > 1 ? r.casePack : 1)

/** A typed quantity rounded UP to whole case packs (never below one pack). */
export function stepQty(r: SuggestionRow, qty: number): number {
  const step = stepOf(r)
  if (!Number.isFinite(qty) || qty <= 0) return step
  return Math.ceil(qty / step) * step
}

/**
 * The MOQ raised the suggestion: from what to what, the extra units and their cost. Null when it did not, and when drafts
 * already hold a part (the press then orders the rest, not the suggestion).
 */
export function moqRaise(r: SuggestionRow): { from: number; to: number; extra: number; extraCents: number | null } | null {
  const moq = r.moq ?? 0
  if (!moq || r.isManufactured || orderAsk(r) !== r.reorderQuantity) return null
  const shortfall = Math.max(0, Math.ceil(r.reorderPoint - r.effectiveStock))
  const before = stepQty(r, Math.max(shortfall, r.eoqUnits ?? 0))
  if (before >= r.reorderQuantity || r.reorderQuantity < moq || before <= (r.orderGap?.raise?.from ?? 0)) return null
  const extra = r.reorderQuantity - before
  const perUnit = rowValueCents(r, 1)
  return { from: before, to: r.reorderQuantity, extra, extraCents: perUnit == null ? null : perUnit * extra }
}

/** "MOQ raised 47 → 100 (+53 units, +€1,643)." */
export function moqRaiseWords(m: NonNullable<ReturnType<typeof moqRaise>>): string {
  return `MOQ raised ${m.from} → ${m.to} (+${m.extra} units${m.extraCents == null ? '' : `, +${euros(m.extraCents)}`}).`
}

const sending = (g: DraftGroup) => (g.kind === 'none' || g.skipped ? [] : g.lines.filter(l => l.on && orders(l)))

/** `pos`: the drafts that get new lines. `raises`: lines set higher on a draft that exists. */
export interface DraftTotals { pos: number; raises: number; workOrders: number; skus: number; leftOut: number; cents: number; noCost: number }

export function draftTotals(groups: readonly DraftGroup[]): DraftTotals {
  let pos = 0, raises = 0, workOrders = 0, skus = 0, leftOut = 0, cents = 0, noCost = 0
  for (const g of groups) {
    const lines = sending(g)
    leftOut += g.lines.length - lines.length
    skus += lines.length
    raises += lines.filter(l => l.raise).length
    if (g.kind === 'supplier' && lines.some(l => !l.raise)) pos++
    if (g.kind === 'make') workOrders += lines.length
    for (const l of lines) { const v = rowValueCents(l.row, l.qty); if (costHidden(l.row)) cents = NaN; else if (v == null) noCost++; else cents += v }
  }
  return { pos, raises, workOrders, skus, leftOut, cents, noCost }
}

export function groupValueCents(g: DraftGroup): number {
  return sending(g).reduce((s, l) => s + (costHidden(l.row) ? NaN : rowValueCents(l.row, l.qty) ?? 0), 0)
}

const linesOf = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`

/** "Create 3 draft POs + 1 work order + raise 2 lines"; By supplier says "Draft 3 POs + …". */
export function createLabel(t: Pick<DraftTotals, 'pos' | 'raises' | 'workOrders'>, verb: 'Create' | 'Draft' = 'Create'): string {
  const parts: string[] = []
  if (t.pos) parts.push(`${t.pos}${verb === 'Create' ? ' draft' : ''} ${t.pos === 1 ? 'PO' : 'POs'}`)
  if (t.workOrders) parts.push(`${t.workOrders} work ${t.workOrders === 1 ? 'order' : 'orders'}`)
  if (!parts.length) return t.raises ? `Raise ${linesOf(t.raises)}` : `Nothing to ${verb.toLowerCase()}`
  return `${verb} ${parts.join(' + ')}${t.raises ? ` + raise ${linesOf(t.raises)}` : ''}`
}

/** "3 POs · 1 work order · 6 SKUs · 2 left out · €15,817". */
export function totalsWords(t: DraftTotals): string {
  const parts = t.pos || !t.raises ? [`${t.pos} ${t.pos === 1 ? 'PO' : 'POs'}`] : []
  if (t.raises) parts.push(`${linesOf(t.raises)} raised`)
  if (t.workOrders) parts.push(`${t.workOrders} work ${t.workOrders === 1 ? 'order' : 'orders'}`)
  parts.push(`${t.skus} ${t.skus === 1 ? 'SKU' : 'SKUs'}`)
  if (t.leftOut) parts.push(`${t.leftOut} left out`)
  // A sum that this person may not see is NaN all along: `euros` says "Hidden".
  parts.push((Number.isNaN(t.cents) ? 'cost hidden' : euros(t.cents)) + (t.noCost ? ` + ${t.noCost} without a cost` : ''))
  return parts.join(' · ')
}

export interface DraftItem {
  productId: string
  quantity: number
  supplierId: string | null
  recommendationId: string | null
  quantityOverride: number | null
  overrideNotes: string | null
  /** Set this SKU's line on that draft to `quantity`; absent: a new line. */
  raisePoId?: string
}

/** The ONE request (POST …/bulk-draft-po): every sending line; a changed quantity carries the override and its why. */
export function draftRequest(groups: readonly DraftGroup[]): { items: DraftItem[] } {
  const items: DraftItem[] = []
  for (const g of groups) {
    for (const l of sending(g)) {
      const changed = l.qty !== l.ask
      items.push({
        productId: l.row.productId,
        quantity: l.qty,
        supplierId: g.supplierId,
        recommendationId: l.row.recommendationId ?? null,
        quantityOverride: changed ? l.qty : null,
        overrideNotes: changed && g.note.trim() ? g.note.trim() : null,
        ...(l.raise ? { raisePoId: l.raise.poId } : {}),
      })
    }
  }
  return { items }
}

/** The fill line under a supplier: "LCL · 4.1 of 28 CBM (15 %) · 612 of 9,000 kg · freight ≈ €1,180 · top-up …". */
export function fillWords(f: ContainerFill): string {
  const cap = (total: number, pct: number | null) => (pct && pct > 0 ? Math.round((total / (pct / 100)) * 10) / 10 : null)
  const cbmCap = cap(f.totalCbm, f.fillPercentByCbm)
  const kgCap = cap(f.totalKg, f.fillPercentByWeight)
  const parts = [f.mode]
  parts.push(`${Math.round(f.totalCbm * 10) / 10}${cbmCap ? ` of ${cbmCap.toLocaleString('en-GB')}` : ''} CBM${f.fillPercentByCbm != null ? ` (${Math.round(f.fillPercentByCbm)} %)` : ''}`)
  parts.push(`${Math.round(f.totalKg).toLocaleString('en-GB')}${kgCap ? ` of ${Math.round(kgCap).toLocaleString('en-GB')}` : ''} kg`)
  if (f.freightCostCents != null) parts.push(`freight ≈ ${euros(f.freightCostCents)}`)
  const top = f.topUpSuggestions ?? []
  if (top.length) parts.push(`top-up: ${top.slice(0, 2).map(t => `+${t.addUnits} ${t.sku}`).join(', ')}${top.length > 2 ? ` +${top.length - 2} more` : ''} (90-day cap)`)
  return parts.join(' · ')
}

// ── The answer ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DraftAnswer {
  createdPos: Array<{ id: string; poNumber: string; supplierId: string | null; supplierName: string | null; supplierEmail: string | null; itemCount: number; totalUnits: number; addedToExisting: boolean }>
  /** Lines set higher on a draft that was already open. */
  raised?: Array<{ productId: string; purchaseOrderId: string; poNumber: string; supplierId: string | null; supplierName: string | null; from: number; to: number }>
  createdWorkOrders: Array<{ id: string; productId: string; quantity: number }>
  itemsAccepted: number
  skipped: Array<{ productId: string; reason: 'PRODUCT_NOT_FOUND' | 'QUANTITY_REQUIRED' | 'ALREADY_ON_DRAFT' | 'DRAFT_CHANGED'; purchaseOrderId?: string; poNumber?: string }>
}

export function draftAnswerFrom(body: unknown): DraftAnswer | null {
  const b = body as DraftAnswer | null
  return b && Array.isArray(b.createdPos) && Array.isArray(b.createdWorkOrders) && Array.isArray(b.skipped) ? b : null
}

const SKIP_WORDS: Record<DraftAnswer['skipped'][number]['reason'], string> = {
  PRODUCT_NOT_FOUND: 'the product is gone',
  QUANTITY_REQUIRED: 'no quantity',
  ALREADY_ON_DRAFT: 'already on',
  DRAFT_CHANGED: 'not raised, the draft changed meanwhile:',
}

export interface ResultRow {
  kind: 'po' | 'wo'; id: string; ref: string; forWhom: string; detail: string; valueCents: number | null; email: string | null; added: boolean
  /** Only lines that were on it already went up: no e-mail from here (it would list these lines, not the whole PO). */
  raisedOnly: boolean
}

type PoLine = Pick<DraftLine, 'row' | 'qty'>

/** What this press put on that PO: the new lines the server took, then the lines it raised there, at the server's number. */
export function poLines(answer: DraftAnswer, groups: readonly DraftGroup[], poId: string): PoLine[] {
  const po = answer.createdPos.find(p => p.id === poId)
  const skipped = new Set(answer.skipped.map(s => s.productId))
  const g = po && groups.find(x => x.kind === 'supplier' && x.supplierId === po.supplierId)
  const added = g ? sending(g).filter(l => !l.raise && !skipped.has(l.row.productId)) : []
  const raised = (answer.raised ?? []).filter(r => r.purchaseOrderId === poId).flatMap(r => {
    const row = groups.flatMap(x => x.lines).find(l => l.row.productId === r.productId)?.row
    return row ? [{ row, qty: r.to }] : []
  })
  return [...added, ...raised]
}

/** "1 draft PO made · 2 lines raised". */
export function madeWords(a: DraftAnswer): string {
  const made: string[] = []
  const pos = a.createdPos.length, wos = a.createdWorkOrders.length, raised = a.raised?.length ?? 0
  if (pos) made.push(`${pos} draft ${pos === 1 ? 'PO' : 'POs'}`)
  if (wos) made.push(`${wos} work ${wos === 1 ? 'order' : 'orders'}`)
  return [made.length ? `${made.join(' and ')} made` : null, raised ? `${linesOf(raised)} raised` : null].filter(Boolean).join(' · ') || 'Nothing new was made'
}

/** The result list (R03 step 3): each PO with its supplier, lines and units, the drafts raised, then each work order. */
export function resultRows(answer: DraftAnswer, groups: readonly DraftGroup[]): ResultRow[] {
  const rows: ResultRow[] = []
  const lines = groups.flatMap(g => g.lines)
  const raisedOn = (poId: string) => (answer.raised ?? []).filter(r => r.purchaseOrderId === poId)
  const raisedWords = (list: NonNullable<DraftAnswer['raised']>) =>
    `raised: ${list.map(r => `${lines.find(l => l.row.productId === r.productId)?.row.sku ?? r.productId} ${r.from} → ${r.to}`).join(', ')}`
  /** Each PO's own value: the lines this press put on it. */
  const valueOf = (poId: string) => poLines(answer, groups, poId).reduce((n, l) => n + (costHidden(l.row) ? NaN : rowValueCents(l.row, l.qty) ?? 0), 0)
  for (const po of answer.createdPos) {
    const up = raisedOn(po.id)
    const g = groups.find(x => x.supplierId === po.supplierId)
    rows.push({
      kind: 'po', id: po.id, ref: po.poNumber, forWhom: po.supplierName ?? g?.name ?? 'Supplier',
      detail: `${po.itemCount} ${po.itemCount === 1 ? 'line' : 'lines'} · ${po.totalUnits} units${po.addedToExisting ? ' · added to the open draft' : ''}${up.length ? ` · ${raisedWords(up)}` : ''}`,
      valueCents: g ? valueOf(po.id) : null,
      email: po.supplierEmail, added: po.addedToExisting, raisedOnly: false,
    })
  }
  for (const poId of new Set((answer.raised ?? []).map(r => r.purchaseOrderId))) {
    if (answer.createdPos.some(po => po.id === poId)) continue
    const up = raisedOn(poId)
    rows.push({
      kind: 'po', id: poId, ref: up[0].poNumber, forWhom: up[0].supplierName ?? groups.find(g => g.supplierId === up[0].supplierId)?.name ?? 'Supplier',
      detail: raisedWords(up), valueCents: valueOf(poId), email: null, added: true, raisedOnly: true,
    })
  }
  const make = groups.find(g => g.kind === 'make')
  for (const wo of answer.createdWorkOrders) {
    const line = make?.lines.find(l => l.row.productId === wo.productId)
    rows.push({
      kind: 'wo', id: wo.id, ref: `WO-${wo.id.slice(-4).toUpperCase()}`, forWhom: 'Our workshop',
      detail: `${line?.row.sku ?? wo.productId} · ${wo.quantity} units`,
      valueCents: line ? (costHidden(line.row) ? NaN : rowValueCents(line.row, wo.quantity)) : null, email: null, added: false, raisedOnly: false,
    })
  }
  return rows
}

/** "GALE-JKT-BLK-L: already on PO-2661" — what the server left out, by SKU. */
export function skippedWords(answer: DraftAnswer, rows: readonly SuggestionRow[]): string[] {
  return answer.skipped.map(s => {
    const sku = rows.find(r => r.productId === s.productId)?.sku ?? s.productId
    return `${sku}: ${SKIP_WORDS[s.reason]}${s.poNumber ? ` ${s.poNumber}` : ''}`
  })
}

/**
 * The mail to the supplier: subject and body with the PO lines (sent by the person's own mail app; Nexus sends nothing).
 * No link to the factory PDF: it needs a Nexus sign-in, and a mail app cannot be handed a file. The person attaches it.
 */
export function supplierMail(poNumber: string, supplierName: string, lines: readonly PoLine[]): { subject: string; body: string } {
  const body = [
    `Hello ${supplierName},`,
    '',
    `Please find our purchase order ${poNumber}:`,
    ...lines.map(l => `- ${l.row.sku} · ${l.row.name}: ${l.qty} units`),
    '',
    'Please confirm the quantities and the delivery date.',
  ].join('\n')
  return { subject: `Purchase order ${poNumber}`, body }
}

/** The mail of one PO of the answer: only the lines that are on that PO (a supplier can have two open drafts). */
export const poMail = (answer: DraftAnswer, groups: readonly DraftGroup[], m: Pick<ResultRow, 'id' | 'ref' | 'forWhom'>): { subject: string; body: string } =>
  supplierMail(m.ref, m.forWhom, poLines(answer, groups, m.id))

export function mailtoHref(email: string | null, mail: { subject: string; body: string }): string {
  return `mailto:${email ?? ''}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`
}

// ── Dismiss ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Words for the free-text reason the dismiss route already takes (R03). */
export const DISMISS_REASONS = [
  'Discontinued or ending', 'Seasonal: not now', 'Enough stock elsewhere', 'Supplier cannot deliver', 'Forecast is wrong', 'Other',
] as const

export function dismissReason(choice: string, words: string): string | null {
  const w = words.trim()
  if (!choice) return w || null
  return w ? `${choice}: ${w}` : choice
}

/** "2 dismissed for 14 days · Seasonal: not now" (+ "· 1 already gone"). */
export function dismissedWords(done: number, gone: number, failed: number, choice: string): string {
  const parts = [`${done} dismissed for 14 days`]
  if (choice) parts.push(choice)
  if (gone) parts.push(`${gone} already gone`)
  if (failed) parts.push(`${failed} not dismissed`)
  return parts.join(' · ')
}
