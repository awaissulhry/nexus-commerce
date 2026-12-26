/** Small pieces of the Products pages: the stage, the stock, the sizes, the next step. */
import { Banknote, Eraser, Rocket, Shield, TrendingUp, type LucideIcon } from 'lucide-react'
import type { AdsProductFacts, AdsStage } from '@nexus/shared/ads-products'
import { dayWords } from '../../campaigns/_manager/format'
import { sizesShown, STAGE } from './model'
import '../products.css'

export const STAGE_ICON: Readonly<Record<AdsStage, LucideIcon>> = { LAUNCH: Rocket, GROW: TrendingUp, PROFIT: Banknote, DEFEND: Shield, CLEAR_STOCK: Eraser }
export function StageTag({ stage, words, small }: { stage: AdsStage | null; words?: string; small?: boolean }) {
  const Icon = stage && STAGE_ICON[stage]
  return <span className="ads-p-stage" data-stage={stage ?? 'NONE'} data-small={small || undefined}>{Icon && <Icon size={small ? 12 : 13} aria-hidden />}{stage ? STAGE[stage].name : words ?? 'No stage yet'}</span>
}
const DAY = 86_400_000
/** How long the stock lasts, and when the next pieces come. A red piece: days without any. */
export function StockBar({ s, now = Date.now() }: { s: AdsProductFacts['stock']; now?: number }) {
  if (!s) return <span className="ads-muted">Not known</span>
  const d = s.units <= 0 ? 0 : s.days, come = s.next ? Math.max(0, Math.round((Date.parse(`${s.next.day}T00:00:00Z`) - now) / DAY)) : null, max = Math.max(60, d ?? 0, come ?? 0), gap = d !== null && come !== null && come > d ? come - d : 0, w = (n: number) => `${Math.min(100, (n / max) * 100)}%`
  return (
    <span className="ads-p-stock"><span className="l"><b data-tone={s.units <= 0 ? 'bad' : d !== null && d < 14 ? 'warn' : undefined}>{s.units <= 0 ? 'Sold out' : d === null ? 'Not known' : d > 365 ? 'Over a year' : `${d} ${d === 1 ? 'day' : 'days'}`}</b>{(d !== null || come !== null) && <span className="bar" aria-hidden>{d !== null && d > 0 && <i className="have" data-low={d < 14 || undefined} style={{ width: w(d) }} />}{gap > 0 && <i className="gap" style={{ left: w(d!), width: w(gap) }} />}{come !== null && <i className="truck" style={{ left: w(come) }} />}</span>}</span>
      <em>{s.next ? `Next: ${dayWords(s.next.day)}, ${s.next.units.toLocaleString('en-GB')}` : 'No delivery planned'}</em></span>
  )
}
/** One letter for each size. What is gone is crossed out, and the words say how many buyers find theirs. */
export function SizeMini({ f }: { f: AdsProductFacts | null }) {
  const x = f && sizesShown(f)
  if (!x) return <span className="ads-muted">{f?.stock ? 'One size' : 'Not known'}</span>
  return <span className="ads-p-mini" title={`${x.colour.name || 'Sizes'}: ${x.colour.sizes.map((s) => `${s.name} ${s.units}`).join(', ')}`}>{x.sizes.length > 1 && <span className="r" aria-hidden>{x.sizes.map((s) => <i key={s.name} data-l={s.state}>{s.name}</i>)}</span>}<span className="w" data-bad={x.bad || undefined}>{x.words}</span></span>
}
