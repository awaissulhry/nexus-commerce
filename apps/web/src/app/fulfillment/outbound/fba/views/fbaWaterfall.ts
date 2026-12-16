/**
 * FBA automation — THE "Why N units" waterfall (fix batch V, F7; boards F01 / F04 draw one form): a proposal's line
 * (Proposals, the run's stored numbers) and the SKU window (SKUs, today's numbers) both build their steps here, so the two
 * read the same: Speed × target days, − At Amazon now, − On the way, − In open plans and drafts, = Need, the pack step,
 * = Ours (and = You after an edit). Draw it with the DS `Waterfall` and `good={NEED_WATERFALL_GOOD}`. Tones as the boards
 * draw them: Speed and = Need blue (`info`), = Ours / = You green (`good`), the steps neutral. Pure.
 */
import type { WaterfallStep } from '@/design-system/charts/waterfall'

export type NeedWaterfallStep = WaterfallStep

/** Neither way is good: the bars are counts, not gains or losses (one look on both screens). */
export const NEED_WATERFALL_GOOD = 'none' as const

const ROUND_WORDS: Record<string, string> = { UP: 'round up', DOWN: 'round down', NEAREST: 'round to nearest' }
const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
/** −n, never −0 (a −0 step reads "+ -0"). */
const minus = (n: number) => (n ? -n : 0)
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export interface NeedWaterfallInput {
  /** Amazon units a day. */
  speed: number
  /** L + SD + C of the settings the numbers used (the rule's, see `fbaRuleSettings`). */
  targetDays: number
  available: number
  inTransit: number
  /** In open plans and drafts. */
  plans: number
  need: number
  /** Ours (the send); null or 0 = nothing to send (the waterfall ends at Need). */
  ours: number | null
  /** "4 × 24 + 6 loose"; '' when unknown. */
  pack: string
  rounding: string
  limitedBy: 'WAREHOUSE' | 'CASES' | null
  /** The From warehouse's code, for the cap row. */
  fromCode: string | null
  /** A person's edited quantity (Proposals' Edit quantities). */
  edited?: number | null
  /**
   * The cap row of a line that sends nothing because own stock holds it back (X12 / X13: "Capped by own stock · IT-MAIN 0
   * free"): the waterfall then goes on past Need to "= Ours" 0 instead of ending at Need.
   */
  capLabel?: string | null
  /**
   * FW-25 (F40, the SKU window): the forecast head — Amazon demand a day and the FBA share. The waterfall then starts
   * "Forecast X a day × T d", takes "− FBM share N %" and totals "= FBA demand" before the stock steps.
   */
  forecast?: { daily: number; fbaShare: number } | null
}

/** The steps; null when there is no speed (no Amazon sales: no cover, no need). */
export function needWaterfall(i: NeedWaterfallInput): NeedWaterfallStep[] | null {
  if (!(i.speed > 0)) return null
  const gross = Math.ceil(Math.round(i.speed * i.targetDays * 1e6) / 1e6)
  const f = i.forecast && i.forecast.fbaShare < 1 && i.forecast.daily > 0 ? i.forecast : null
  const demand = f ? Math.max(gross, Math.ceil(Math.round(f.daily * i.targetDays * 1e6) / 1e6)) : gross
  const head: NeedWaterfallStep[] = f
    ? [
        { id: 'forecast', kind: 'start', label: `Forecast ${n1(f.daily)} a day × ${n0(i.targetDays)} d`, amount: demand, tone: 'info' },
        { id: 'fbm', kind: 'step', label: `− FBM share ${Math.round((1 - f.fbaShare) * 100)} %`, amount: minus(demand - gross) },
        { id: 'speed', kind: 'total', label: '= FBA demand', amount: gross, tone: 'info' },
      ]
    : [{ id: 'speed', kind: 'start', label: `Speed ${n1(i.speed)} a day × ${n0(i.targetDays)} d`, amount: gross, tone: 'info' }]
  const steps: NeedWaterfallStep[] = [
    ...head,
    { id: 'fba', kind: 'step', label: '− At Amazon now', amount: minus(i.available) },
    { id: 'transit', kind: 'step', label: '− On the way to Amazon', amount: minus(i.inTransit) },
    { id: 'plans', kind: 'step', label: '− In open plans and drafts', amount: minus(i.plans) },
  ]
  const running = gross - i.available - i.inTransit - i.plans
  if (i.need !== running) steps.push({ id: 'floor', kind: 'step', label: 'Never below 0', amount: i.need - running })
  steps.push({ id: 'need', kind: 'total', label: '= Need', amount: i.need, tone: 'info' })
  const ours = i.ours ?? 0
  if (ours > 0) {
    if (ours !== i.need) {
      steps.push({
        id: 'pack', kind: 'step', amount: ours - i.need,
        label: i.limitedBy === 'WAREHOUSE' ? `− Capped by ${i.fromCode ? `${i.fromCode} free stock` : 'the warehouse'}`
          : i.limitedBy === 'CASES' ? '− Whole cases only'
            : ours < i.need ? '− Capped: most units a SKU may send'
              : `Packed${i.pack ? ` ${i.pack}` : ''}, ${ROUND_WORDS[i.rounding] ?? 'rounded'}`,
      })
    }
    steps.push({ id: 'ours', kind: 'total', label: i.pack ? `= Ours · ${i.pack}` : '= Ours', amount: ours, tone: 'good' })
  } else if (i.capLabel && i.need > 0) {
    steps.push({ id: 'pack', kind: 'step', label: i.capLabel, amount: -i.need })
    steps.push({ id: 'ours', kind: 'total', label: '= Ours', amount: 0, tone: 'good' })
  }
  if (i.edited != null && i.edited !== ours) {
    steps.push({ id: 'you', kind: 'step', label: 'You · edited', amount: i.edited - ours })
    steps.push({ id: 'youTotal', kind: 'total', label: '= You', amount: i.edited, tone: 'good' })
  }
  return steps
}
