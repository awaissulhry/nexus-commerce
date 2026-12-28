'use client'

/** The campaigns of a shared money: what each has now, and what it would get. */
import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { euro } from '../../_parts/money/format'
import '../manager.css'

export interface PartLine { id: string; name: string; sub: ReactNode; now: number; next: number | null; note?: string; currency: string | null }
export function PartsList({ parts }: { parts: readonly PartLine[] }) {
  const max = Math.max(1, ...parts.map((p) => Math.max(p.now, p.next ?? 0)))
  return <ul className="ads-m-parts">{parts.map((p) => <li key={p.id}><span className="ads-two-line"><b>{p.name}</b><em>{p.sub}</em></span><span className="pair" role="img" aria-label={`Now ${euro(p.now, p.currency)}${p.next == null ? '' : `, then ${euro(p.next, p.currency)}`}`}><i style={{ width: `${(p.now / max) * 100}%` }} />{p.next != null && <i className="to" style={{ width: `${(p.next / max) * 100}%` }} />}</span><span className="v">{euro(p.now, p.currency)}{p.next != null && <> <ArrowRight size={11} aria-label="to" style={{ display: 'inline' }} /> <b>{euro(p.next, p.currency)}</b></>}{p.note && <em>{p.note}</em>}</span></li>)}</ul>
}
const HUE = ['var(--nds-viz-cat-1)', 'var(--nds-viz-cat-3)', 'var(--nds-viz-cat-4)', 'var(--nds-viz-cat-5)', 'var(--nds-viz-cat-6)', 'var(--nds-viz-cat-2)']
export const Shares = ({ values, label }: { values: readonly number[]; label: string }) => <span className="ads-m-shares" role="img" aria-label={label}>{values.map((x, i) => <i key={i} style={{ flex: Math.max(0.001, x), '--c': HUE[i % HUE.length] } as never} />)}</span>
export const TwoColours = ({ now, then }: { now: ReactNode; then: ReactNode }) => <div className="ads-row ads-sub"><span className="ads-lv" style={{ '--lv': 'var(--nds-viz-track)' } as never}><i />{now}</span><span className="ads-lv" style={{ '--lv': 'var(--nds-viz-cat-1)' } as never}><i />{then}</span></div>
