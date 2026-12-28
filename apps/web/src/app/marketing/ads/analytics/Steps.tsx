/** The way of a buyer: seen, clicked, in the cart, bought. Our part at each step, how much of the whole that is, and where we lose. */
import type { AdsStepCount } from '@nexus/shared/ads-insight'
import { Sparkline } from '@/design-system/components'
import '../_insight/insight.css'
import { big, partOf, partWords, STEP_NAMES } from './marketWords'

const FILL = ['seq-2', 'seq-3', 'seq-4', 'seq-5'], EVEN = 0.003
/** `steps`: the counts of the week. `trend`: our part in each of the twelve weeks, for each step. */
export function Steps({ steps, trend, byPlace }: { steps: readonly AdsStepCount[]; trend?: ReadonlyArray<ReadonlyArray<number | null>>; byPlace?: number | null }) {
  const parts = steps.map(partOf), most = Math.max(...parts.map((p) => p ?? 0), 0.001) * 1.15
  const words = (i: number): { bad: boolean; text: string } => {
    const now = parts[i], before = parts[i - 1]
    if (now == null) return { bad: false, text: steps[i]!.all ? 'Our number is not known' : 'Nobody did this in the week' }
    if (!i) return { bad: false, text: byPlace != null ? `of all views. Counted by place: ${partWords(byPlace)}` : 'of all views' }
    if (before == null) return { bad: false, text: '' }
    const d = (now - before) * 100
    return Math.abs(d) < EVEN * 100 ? { bad: false, text: 'You hold your part' } : d < 0 ? { bad: true, text: `You lose ${Math.abs(d).toFixed(1)} points here` } : { bad: false, text: `You win ${d.toFixed(1)} points here` }
  }
  return (
    <div className="ads-i-steps">{STEP_NAMES.map((name, i) => { const s = steps[i]!, w = words(i); return (
      <div className="st" key={name}><span className="nm">{name}</span><span className="big">{partWords(parts[i])}</span>
        <span className="bar" aria-hidden><i style={{ width: `${((parts[i] ?? 0) / most) * 100}%`, background: `var(--nds-viz-${FILL[i]})` }} /></span>
        <span className="of">{s.ours === null ? `of ${big(s.all)}` : `${big(s.ours)} of ${big(s.all)}`}</span>
        <span className="lose" data-bad={w.bad || undefined}>{w.text}</span>
        {trend && <Sparkline fluid shape="line" height={26} values={trend[i]!.map((v) => (v === null ? null : v * 100))} label={`${name}, 12 weeks`} format={(n) => `${n.toFixed(1)}%`} emptyLabel="Too few weeks" />}
      </div>) })}</div>
  )
}
