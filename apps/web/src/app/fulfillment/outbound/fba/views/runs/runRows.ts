/**
 * FBA home › Run log as one table (look/TABLE-RULES.md, F11 and F12) — PURE, tested in Node. A run time is a log row. Under
 * it, in the same columns: each send with its SKU lines, then the SKUs the run held back (capped, under the minimum,
 * already in a draft, skipped), which belong to no send. A SKU's Why is a full-width row right under it.
 */
import type { Tone } from '@/design-system/primitives'
import { perSkuWords, ruleOutcomes, watchOnly, type RunRowView, type SendRowView } from './runBoard'
import { bandView, decisionWords, type RunBatch, type RunDetail, type RunRow, type SkuLine } from './runLogModel'

export interface RunLine { kind: 'run'; id: string; batch: RunBatch; v: RunRowView; why: string; units: number | null }
export interface SendLineRow { kind: 'send'; id: string; v: SendRowView }
/** The heading over the SKUs that are in no send. */
export interface RestRow { kind: 'rest'; id: string; skus: number }
export interface SkuRow {
  kind: 'sku'; id: string; sku: string; name: string | null; imageUrl: string | null
  /** What the send carries, or would have; null = not stored. */
  units: number | null
  status: string; tone: Tone; why: string
  /** The stored snapshot: its Why opens. null = nothing stored for this line. */
  snapshot: SkuLine | null
}
export interface WhyRow { kind: 'why'; id: string; line: SkuLine; detail: RunDetail }
/** The decisions could not be read: said under the run, over its sends. */
export interface WarnRow { kind: 'warn'; id: string; words: string }
export type RunTableRow = RunLine | SendLineRow | RestRow | SkuRow | WhyRow | WarnRow

/** A run's units: what its rules decided to send; null = nothing counted. */
export const runUnits = (b: RunBatch): number | null => (b.runs.some((r) => r.counts) ? b.counts.units : null)

export const isPanel = (r: RunTableRow): r is WhyRow | WarnRow => r.kind === 'why' || r.kind === 'warn'

/** What a run says of itself: a rule that did not run, then the SKU counts. */
export function runWhy(b: RunBatch): string {
  const outcomes = ruleOutcomes(b.runs)
  const counted = b.runs.some((r) => r.counts)
  return [...outcomes, ...(counted || !outcomes.length ? [perSkuWords(counted ? b.counts : null, watchOnly(b))] : [])].join(' · ')
}

/** The decisions that held a SKU back; "not due" needs no line. */
const HELD_BACK = new Set(['CAPPED', 'BELOW_MIN', 'IN_DRAFT', 'SKIP'])

/** Something stands under the run: a send, or a SKU it held back. */
export const hasLines = (b: RunBatch): boolean =>
  b.runs.some((r) => r.proposals.length > 0) || b.counts.capped + b.counts.belowMin + b.counts.inDraft + b.counts.skipped > 0

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The chevron's words: "2 sends"; a run without a send: "held-back SKUs". */
export function linesWords(b: RunBatch): string {
  const sends = b.runs.reduce((n, r) => n + r.proposals.length, 0)
  return sends ? plural(sends, 'send') : 'held-back SKUs'
}

function coverWords(s: SkuLine | null): string | null {
  if (!s) return null
  return [s.cover != null ? `Cover ${Math.round(s.cover)} d` : null, s.need != null ? `needs ${s.need}` : null].filter(Boolean).join(' · ') || null
}

/** Which send a SKU is in: the same run, warehouse and product. */
const placeOf = (runId: string, fromId: string | null, productId: string) => `${runId}|${fromId ?? ''}|${productId}`

export function underRun(b: RunBatch, details: readonly RunDetail[], o: { sends: readonly SendRowView[]; whyId: string | null; unread: string | null }): RunTableRow[] {
  const detailOf = new Map(details.map((d) => [d.run.id, d]))
  const proposals = new Map(details.flatMap((d) => d.run.proposals.map((p) => [p.id, { p, run: d.run as RunRow }] as const)))
  const inSend = new Set<string>()
  const out: RunTableRow[] = o.unread ? [{ kind: 'warn', id: `${b.id}~warn`, words: o.unread }] : []
  const add = (row: SkuRow, runId: string) => {
    out.push(row)
    const detail = detailOf.get(runId)
    if (row.snapshot && row.snapshot.id === o.whyId && detail) out.push({ kind: 'why', id: `${row.id}~why`, line: row.snapshot, detail })
  }
  for (const v of o.sends) {
    // Decisions not read: what was decided is not known, so nothing is claimed.
    out.push({ kind: 'send', id: `${b.id}~${v.id}`, v: o.unread ? { ...v, decision: '—', tone: 'neutral', why: '', chips: [], heldWords: null, notChecked: null, moneyHeld: o.unread, money: '—', void: { kind: 'text', words: '—', held: o.unread } } : v })
    const at = proposals.get(v.id)
    for (const l of at?.p.lines ?? []) {
      inSend.add(placeOf(at!.run.id, at!.p.fromLocationId, l.productId))
      const band = l.snapshot?.band ? bandView(l.snapshot.band) : null
      add({
        kind: 'sku', id: `${b.id}~${v.id}~${l.productId}`, sku: l.sku, name: l.name, imageUrl: l.imageUrl, units: l.units, snapshot: l.snapshot,
        status: l.skipped ? 'Taken out' : band?.words ?? '—', tone: l.skipped ? 'neutral' : band?.tone ?? 'neutral',
        why: [l.skipped ? l.skipReason : null, coverWords(l.snapshot), l.snapshot?.reason].filter(Boolean).join(' · ') || 'Nothing stored: the line came from an earlier proposal',
      }, at!.run.id)
    }
  }
  const rest = details.flatMap((d) => d.skus.filter((s) => HELD_BACK.has(s.decision) && !inSend.has(placeOf(d.run.id, s.fromLocationId, s.productId))))
  if (rest.length) out.push({ kind: 'rest', id: `${b.id}~rest`, skus: rest.length })
  for (const s of rest) {
    add({
      kind: 'sku', id: `${b.id}~rest~${s.id}`, sku: s.sku, name: s.name, imageUrl: s.imageUrl, units: s.ours, snapshot: s,
      status: decisionWords(s.decision), tone: s.decision === 'CAPPED' ? 'warning' : 'neutral',
      why: [s.reason, coverWords(s)].filter(Boolean).join(' · '),
    }, s.runId)
  }
  return out
}
