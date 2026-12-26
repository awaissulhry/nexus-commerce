/** What the pages of one product share: a card with its state of reading, the sizes by colour, the picture of one piece. */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import type { AdsProductColour, AdsProductFacts, AdsProductPieceAt } from '@nexus/shared/ads-products'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Button, Tooltip } from '@/design-system/primitives'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink } from '../../_frame'
import { NotRead, ReadingLines } from '../../_parts/states'
import { plural } from '../../_today/values'
import { money } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { stepWords } from '../_list/model'
import { Card } from '../../_parts/Card'
import { goneWords, LINE, partIn, pieceSteps, servedIn, whyNotLeft } from './one'
import { NEEDS_MARGINS } from '../../_shared/whole'
import '../one.css'

/** Reading, not read, or the thing itself. A read that fails later keeps what it showed. */
export function Got<T>({ read, what, rows = 5, children }: { read: Read<T>; what: string; rows?: number; children: (data: T) => ReactNode }) {
  return read.data ? <>{children(read.data)}</> : read.error ? <NotRead what={what.replace(/^./, (c) => c.toUpperCase())} onRetry={() => void read.again()}>{read.error}</NotRead> : <ReadingLines rows={rows} label={what} />
}
export const More = ({ href, children }: { href: string; children: ReactNode }) => <AdsLink className="ads-link ads-p-more" href={href}>{children} <ArrowRight size={13} aria-hidden /></AdsLink>

/** Per colour one strip: the bar is the normal part of the sales, the number is the stock. */
export function SizeRun({ colours, compact, action }: { colours: readonly AdsProductColour[]; compact?: boolean; action?: (c: AdsProductColour, served: number | null) => ReactNode }) {
  return (
    <div className="ads-p-run" data-compact={compact || undefined} data-act={!!action || undefined}>{colours.map((c) => {
      const served = servedIn(c), part = partIn(c), max = Math.max(1, ...c.sizes.map((s) => s.units)), top = Math.max(0.1, ...c.sizes.map((s) => s.sharePct ?? 0)), bad = served !== null && served < LINE
      return (
        <div className="row" key={c.name}>
          <div className="nm"><b title={c.name}>{c.name || 'All sizes'}</b><em>{part === null ? 'Nothing sold in 12 months' : `${part}% of the sales`}</em></div>
          <div className="cells" style={{ '--n': c.sizes.length } as CSSProperties}>{c.sizes.map((s) => (
            <Tooltip key={s.name} portal label={`${c.name ? `${c.name}, ` : ''}${s.name}: ${plural(s.units, 'piece')}.${s.sharePct === null ? '' : ` ${Math.round(s.sharePct)} of 100 buyers want this one.`}`}>
              <span className="cell" data-l={s.units <= 0 ? 'gone' : s.units < max * 0.14 ? 'low' : 'ok'} tabIndex={0}><span className="bar" aria-hidden><i style={{ height: `${Math.max(6, ((s.sharePct ?? 0) / top) * 100)}%` }} /></span><b>{s.name}</b><em>{s.units > 0 ? s.units.toLocaleString('en-GB') : 'gone'}</em></span>
            </Tooltip>))}</div>
          <div className="sv" data-bad={bad || undefined}>{served === null ? <b><small>Not known</small></b> : <b>{served} <small>of 100</small></b>}<em>{goneWords(c)}</em></div>
          {action && <div className="ac">{action(c, served)}</div>}
        </div>
      )
    })}</div>
  )
}

export function Piece({ at }: { at: AdsProductPieceAt }) {
  // Who may not see margins gets the price and the tax: every buyer knows them. The rest is hidden, which is not the same as not known.
  const hidden = !usePermission(FIELDS.financialsMarginsView) && at.piece.leftCents === null, why = hidden ? null : whyNotLeft(at.piece), steps = pieceSteps(at).filter((s) => !hidden || s.amount !== null)
  return <>{hidden && <p className="ads-sub">{NEEDS_MARGINS}: the cost, the fees and what is left of a piece.</p>}{steps.length > 0 && <Waterfall label="What is left of one piece" format={(v) => money(Math.round(v * 100), at.currency)} steps={steps} />}{why && <p className="ads-check warn"><span><b>What is left is not known.</b> {why}</span></p>}</>
}

/** What a person should do next, the most urgent first. */
export function DoNow({ id, facts, only, onCost }: { id: string; facts: AdsProductFacts | null; only?: readonly string[]; onCost: () => void }) {
  const [all, setAll] = useState(false), steps = (facts?.steps ?? []).filter((s) => !only || only.includes(s.kind)), shown = all ? steps : steps.slice(0, 3)
  if (only && !steps.length) return null
  return (
    <Card title={steps.length ? 'Next for this product' : 'Nothing to do'} sub={!facts ? 'Not known: its stage and stock could not be read.' : steps.length ? 'Nexus asks, you decide.' : 'All is fine. Nexus looks again every night.'}>
      {steps.length > 0 && <ul className="ads-p-do">{shown.map((s) => { const w = stepWords(s, id); return <li key={s.kind} data-tone={s.kind === 'sold_out' || s.kind === 'cost' ? 'danger' : s.kind === 'stage' || s.kind === 'no_ads' ? 'info' : 'warning'}><span className="t"><b>{w.title}</b><em>{w.why}</em></span>{w.cost ? <Button size="sm" variant="tonal" onClick={onCost}>{w.button}…</Button> : <Button size="sm" variant="tonal" asChild><AdsLink href={w.href!} aria-label={`${w.button}: ${w.title}`}>{w.button}</AdsLink></Button>}</li> })}</ul>}
      {steps.length > 3 && <div><Button size="sm" onClick={() => setAll((v) => !v)}>{all ? 'Show less' : `Show ${steps.length - 3} more`}</Button></div>}
    </Card>
  )
}
