/**
 * Purchase orders — the small rules behind the old pages' windows, apart from the drawing so that they can be tested:
 * the scorecard as the server sends it, the lines the AI wrote, and what became of one sent order.
 */
export interface ScorecardView {
  id: string
  name: string
  windowDays: number
  leadTime: { avg: number | null; median: number | null; max: number | null; samples: number }
  /** Per cent, 0–100. */
  onTimePercent: number | null
  defectPercent: number | null
  openOrders: number
  /** Each currency apart, never added together. */
  spend: Array<{ currencyCode: string; cents: number }>
}
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const part = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})

/** GET /suppliers/:id/scorecard → the drawer. What the answer does not hold is "not known", never a crash. */
export function scorecardView(answer: unknown): ScorecardView {
  const a = part(answer); const lead = part(a.leadTime); const spend = part(a.spend)
  const by = Array.isArray(spend.byCurrency) ? spend.byCurrency.map(part) : [{ currencyCode: spend.currencyCode, cents: spend.totalCents }]
  return {
    id: String(a.supplierId ?? ''), name: String(a.supplierName ?? 'Supplier'), windowDays: num(a.windowDays) ?? 365,
    leadTime: { avg: num(lead.observedAvgDays), median: num(lead.observedMedianDays), max: num(lead.observedMaxDays), samples: num(lead.sampleCount) ?? 0 },
    onTimePercent: num(part(a.onTime).percent), defectPercent: num(part(a.defectRate).percent), openOrders: num(a.openPOs) ?? 0,
    spend: by.map((s) => ({ currencyCode: String(s.currencyCode ?? 'EUR'), cents: num(s.cents) ?? 0 })),
  }
}

export interface AiLine { sku: string; quantityOrdered: string; unitCostCents: string; note: string; noteEditing: boolean }
/** The lines the AI wrote, as text for the fields. */
export function aiLines(items: unknown): AiLine[] {
  return (Array.isArray(items) ? items : []).map((raw) => {
    const it = part(raw)
    const cost = num(it.unitCostCents)
    const note = typeof it.note === 'string' ? it.note : ''
    return { sku: String(it.sku ?? '').trim(), quantityOrdered: String(it.quantityOrdered ?? ''), unitCostCents: cost && cost > 0 ? (cost / 100).toFixed(2) : '', note, noteEditing: !!note }
  })
}

export interface TransitionAnswer {
  poId: string; poNumber: string; fromStatus: string; toStatus: string
  supplierEmail?: { ackUrl?: string; emailDelivery?: { sent?: boolean; error?: string } }
}
/** One press on the row's button, as a line of the result window: also "not mailed", with its reason and the link. */
export function oneResult(transition: string, answer: TransitionAnswer) {
  const mail = answer.supplierEmail
  return {
    transition, total: 1, skipped: [] as Array<{ poId: string; reason: string }>, failed: [] as Array<{ poId: string; error: string }>,
    succeeded: [{
      poId: answer.poId, poNumber: answer.poNumber, fromStatus: answer.fromStatus, toStatus: answer.toStatus, ackUrl: mail?.ackUrl || undefined,
      mail: mail ? (mail.emailDelivery?.sent ? 'Mailed to the supplier' : mail.emailDelivery?.error ?? 'Not mailed') : undefined,
    }],
  }
}
